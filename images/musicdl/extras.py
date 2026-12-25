"""Additions to the "Soundtrack" web UI, imported by the patched app.py.

- SoundCloud without DRM: musicdl can decrypt Widevine-protected SoundCloud
  streams with a device key that ships in its package. That is switched off
  here and 30-second previews are dropped, so only tracks that SoundCloud
  serves unprotected show up.
- HLS playlists (SoundCloud, YouTube Music) are saved to a file with ffmpeg,
  so they can be played and downloaded.
- Tracks whose server states no length are fetched whole before playing, so
  the player shows their length and can seek.
- Lyrics and tags: the track is looked up in Apple's public iTunes search,
  synced lyrics for the matching song come from api.zarz.moe, and downloads get
  title, artist, album, date, genre, track number, cover and lyrics written
  into the file, plus a .lrc next to it.
"""
import os
import re
import subprocess
import tempfile
import threading
import unicodedata
from contextlib import suppress
from types import SimpleNamespace

import mutagen
import requests
from flask import send_file

from musicdl.modules.utils import LyricSearchClient, SongInfo, SongInfoUtils

ITUNES_SEARCH = 'https://itunes.apple.com/search'
ZARZ_LYRICS = 'https://api.zarz.moe/apple-music/lyrics'
USER_AGENT = 'musicdl-soundtrack/1.0'
TIMED_LINE = re.compile(r'^\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]', re.MULTILINE)

HLS_SOURCES = {'SoundCloudMusicClient', 'YouTubeMusicClient'}
MIME = {'mp3': 'audio/mpeg', 'm4a': 'audio/mp4', 'opus': 'audio/ogg', 'ogg': 'audio/ogg',
        'flac': 'audio/flac', 'wav': 'audio/wav'}
CACHE_DIR = os.path.join(tempfile.gettempdir(), 'soundtrack-hls')
CACHE_FILES = 20

# Bracketed additions that do not say which recording it is ...
NOISE = re.compile(r'official|video|audio|lyric|visuali[sz]er|remaster|free download|out now|'
                   r'premiere|release\b|prod\.|feat\b|ft\.|\bhd\b|\bhq\b|\b4k\b|\bmv\b', re.IGNORECASE)
# ... unless they also name a different one.
VERSION = re.compile(r'mix\b|live|acoustic|instrumental|edit\b|version|cover|karaoke|sped|slowed|demo',
                     re.IGNORECASE)
BRACKETS = re.compile(r'[(\[{（【][^)\]}）】]*[)\]}）】]')

_locks = {}
_locks_guard = threading.Lock()


def _lock_for(key):
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


# ---------------------------------------------------------------------------
# SoundCloud
# ---------------------------------------------------------------------------
def restrict_soundcloud():
    '''No DRM decryption and no previews from SoundCloud.'''
    from musicdl.modules.sources.soundcloud import SoundCloudMusicClient
    from musicdl.modules.utils.soundcloudutils import SoundCloudMusicClientUtils

    # An AttributeError here fails the image build if musicdl renames these.
    for name in ('getwidevinekeys', 'extractpssh'):
        getattr(SoundCloudMusicClientUtils, name)
        setattr(SoundCloudMusicClientUtils, name, staticmethod(lambda *args, **kwargs: None))
    parse = SoundCloudMusicClient._parsewithofficialapiv1

    def parse_full_tracks_only(self, *args, **kwargs):
        song = parse(self, *args, **kwargs)
        if ((song.raw_data or {}).get('stream') or {}).get('snipped'):
            return SongInfo(source=self.source)
        return song

    SoundCloudMusicClient._parsewithofficialapiv1 = parse_full_tracks_only


# ---------------------------------------------------------------------------
# HLS playlists
# ---------------------------------------------------------------------------
def needs_ffmpeg(entry):
    song = entry['song_info']
    url = getattr(song, 'download_url', None)
    return (entry['source'] in HLS_SOURCES and isinstance(url, str) and url.startswith('http')
            and ('m3u8' in url.lower() or str(getattr(song, 'file_size', '')).upper() == 'HLS'))


def audio_ext(song):
    ext = str(getattr(song, 'ext', '') or '').lower().lstrip('.')
    return ext if ext in MIME else 'm4a'


def fetch_hls(entry, path):
    '''Save an unencrypted HLS stream to path.'''
    agent = next((v for k, v in (entry.get('headers') or {}).items() if k.lower() == 'user-agent'), USER_AGENT)
    part = f'{path}.part{os.path.splitext(path)[1]}'
    command = ['ffmpeg', '-nostdin', '-loglevel', 'error', '-y',
               # Network inputs only, whatever the playlist lists.
               '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-user_agent', agent,
               '-i', entry['song_info'].download_url, '-vn', '-c', 'copy', part]
    try:
        done = subprocess.run(command, capture_output=True, timeout=600)
        if done.returncode != 0 or not os.path.exists(part):
            raise RuntimeError(done.stderr.decode(errors='replace').strip()[-300:] or 'ffmpeg failed')
        os.replace(part, path)
    finally:
        if os.path.exists(part):
            os.remove(part)


def hls_response(token, entry):
    '''Play an HLS track: fetch it once, then serve the file, seekable.'''
    ext = audio_ext(entry['song_info'])
    path = os.path.join(CACHE_DIR, f'{token}.{ext}')
    with _lock_for(token):
        if not os.path.exists(path):
            os.makedirs(CACHE_DIR, exist_ok=True)
            try:
                fetch_hls(entry, path)
            except Exception as err:
                print(f'hls error ({entry["source"]}): {err}', flush=True)
                return 'upstream error', 502
            _trim_cache()
    return send_file(path, mimetype=MIME[ext], conditional=True)


# ---------------------------------------------------------------------------
# servers that state no length
# ---------------------------------------------------------------------------
def _buffer_file(token, entry):
    ext = str(entry['song_info'].ext or 'mp3').lstrip('.').lower()
    mimetype = {**MIME, 'aac': 'audio/aac', 'ape': 'audio/x-ape'}.get(ext, 'application/octet-stream')
    return os.path.join(CACHE_DIR, f'{token}.{ext}'), mimetype


def cached_response(token, entry):
    '''The buffered file of a track, seekable, or None if there is none.'''
    path, mimetype = _buffer_file(token, entry)
    return send_file(path, mimetype=mimetype, conditional=True) if os.path.exists(path) else None


def buffered_response(token, entry, upstream):
    '''Without a length the player cannot seek: take the whole track first.'''
    path, mimetype = _buffer_file(token, entry)
    part = f'{path}.part'
    with upstream, _lock_for(token):
        if not os.path.exists(path):
            os.makedirs(CACHE_DIR, exist_ok=True)
            try:
                with open(part, 'wb') as out:
                    for chunk in upstream.iter_content(chunk_size=64 * 1024):
                        out.write(chunk)
                os.replace(part, path)
            except Exception as err:
                print(f'stream error ({entry["source"]}): {err!r}', flush=True)
                return 'upstream error', 502
            finally:
                with suppress(FileNotFoundError):
                    os.remove(part)
            _trim_cache()
    return send_file(path, mimetype=mimetype, conditional=True)


def _trim_cache():
    with suppress(OSError):
        files = [os.path.join(CACHE_DIR, name) for name in os.listdir(CACHE_DIR) if '.part' not in name]
        for old in sorted(files, key=os.path.getmtime)[:-CACHE_FILES]:
            os.remove(old)


# ---------------------------------------------------------------------------
# lyrics and release data
# ---------------------------------------------------------------------------
def _text(value):
    value = str('' if value is None else value).strip()
    return '' if value in {'NULL', 'null', 'None', 'none'} else value


def _clean(text):
    '''A title or artist name as a person would type it into a search.'''
    def bracket(match):
        inside = match.group()
        return ' ' if NOISE.search(inside) and not VERSION.search(inside) else inside

    text = BRACKETS.sub(bracket, _text(text))
    text = re.sub(r'\s+(?:feat|ft)\.\s.*$', '', text, flags=re.IGNORECASE)
    text = re.sub(r'\s+[-–—]\s+(?:topic|[^-–—]*remaster[^-–—]*)$', '', text, flags=re.IGNORECASE)
    text = re.sub(r'\s+[–—]\s+', ' - ', text)
    return ' '.join(text.split())


def _key(text):
    folded = unicodedata.normalize('NFKD', _clean(text).casefold())
    return ''.join(c for c in folded if c.isalnum())


def _candidates(song):
    '''(artist, title) readings of a track; uploads are often "Artist - Title".'''
    artist, title = _clean(song.singers), _clean(song.song_name)
    head, dash, tail = title.partition(' - ')
    pairs = ([(head, tail)] if dash else []) + [(artist, title)]
    return [(a, t) for a, t in pairs if _key(a) and _key(t)]


def _matches(result, artist, title, duration):
    '''Same title, artist and length: no match is better than a wrong one.'''
    if _key(result.get('trackName')) != _key(title):
        return False
    theirs, ours = _key(result.get('artistName')), _key(artist)
    if theirs != ours and not (min(len(theirs), len(ours)) >= 4 and (theirs in ours or ours in theirs)):
        return False
    length = (result.get('trackTimeMillis') or 0) / 1000
    return not (duration and length) or abs(length - duration) <= 8


def find_release(song):
    '''The iTunes entry for this track, or None.'''
    try:
        duration = float(getattr(song, 'duration_s', 0) or 0)
    except (TypeError, ValueError):
        duration = 0
    for artist, title in _candidates(song):
        response = requests.get(ITUNES_SEARCH, headers={'User-Agent': USER_AGENT}, timeout=10,
                                params={'term': f'{artist} {title}', 'media': 'music', 'entity': 'song', 'limit': 15})
        response.raise_for_status()
        hits = [r for r in response.json().get('results', []) if _matches(r, artist, title, duration)]
        if hits:
            if not duration:
                return hits[0]
            return min(hits, key=lambda r: abs((r.get('trackTimeMillis') or 0) / 1000 - duration))
    return None


def synced_lyrics(apple_id):
    '''Line-synced LRC for an Apple Music song id, or "".'''
    response = requests.get(ZARZ_LYRICS, params={'id': apple_id, 'format': 'lrc'},
                            headers={'User-Agent': USER_AGENT}, timeout=20)
    if response.status_code == 404:
        return ''
    response.raise_for_status()
    text = response.content.decode('utf-8', errors='replace').strip()
    return text if TIMED_LINE.search(text) else ''


def details(entry):
    '''Lyrics and release data of a registered track, looked up once.'''
    with _lock_for(id(entry)):
        if 'details' in entry:
            return entry['details']
        song = entry['song_info']
        # SoundCloud links its 100 px artwork; the same image exists at 500 px.
        cover = _text(song.cover_url).replace('-large.jpg', '-t500x500.jpg')
        found = {'title': _text(song.song_name), 'artist': _text(song.singers), 'album': _text(song.album),
                 'cover_url': cover, 'date': '', 'genre': '', 'track': '', 'disc': '', 'lyrics': ''}
        complete, release = True, None
        try:
            release = find_release(song)
            if release:
                found.update(
                    title=release.get('trackName') or found['title'],
                    artist=release.get('artistName') or found['artist'],
                    album=release.get('collectionName') or found['album'],
                    cover_url=str(release.get('artworkUrl100') or '').replace('100x100bb', '600x600bb')
                    or found['cover_url'],
                    date=str(release.get('releaseDate') or '')[:10],
                    genre=release.get('primaryGenreName') or '',
                    track=release.get('trackNumber') or '',
                    disc=release.get('discNumber') or '')
                found['lyrics'] = synced_lyrics(release['trackId'])
        except Exception as err:
            complete = False  # try again next time
            print(f'lookup error ({entry["source"]}): {err!r}', flush=True)
        # Otherwise keep what musicdl found, or ask LRCLIB again with clean names.
        found['lyrics'] = found['lyrics'] or _text(song.lyric)
        if not found['lyrics'] and release:
            found['lyrics'] = _text(LyricSearchClient.search(track_name=found['title'],
                                                             artist_name=found['artist'])[1])
        if complete:
            entry['details'] = found
        return found


def lyrics(entry):
    return details(entry)['lyrics']


def tag(entry, path):
    '''Write tags, cover and lyrics into a finished download. Never fails it.'''
    try:
        found = details(entry)
        # Fills in what the file lacks; tags it already has are kept.
        SongInfoUtils.savelyricsthenwritetagstoaudio(SimpleNamespace(
            save_path=path, song_name=found['title'], singers=found['artist'], album=found['album'],
            cover_url=found['cover_url'], lyric=found['lyrics']))
        audio = mutagen.File(path, easy=True)
        if audio is None:
            return
        if audio.tags is None:
            audio.add_tags()
        for key, value in (('date', found['date']), ('genre', found['genre']),
                           ('tracknumber', found['track']), ('discnumber', found['disc'])):
            if value and not audio.get(key):
                audio[key] = str(value)
        audio.save()
    except Exception as err:
        print(f'tag error ({entry["source"]}): {err!r}', flush=True)
