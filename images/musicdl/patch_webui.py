"""Patch the upstream "Soundtrack" web UI (app.py) at image build time.

1. Offer more musicdl sources than the four Chinese ones upstream lists.
   Left out on purpose: sources that need a paid account or that strip
   copy protection (Spotify, Deezer, TIDAL, Qobuz, Apple Music), sources
   that need the N_m3u8DL-RE binary for downloads (MOOV), and the
   third-party mirror sites. SoundCloud is offered with its DRM decryption
   switched off (extras.py).
2. Build one musicdl client per source, lazily, so a source that fails to
   start only breaks itself instead of the whole search.
3. Download tracks whose URL is not a plain http link (YouTube streams,
   HLS playlists) through ffmpeg or musicdl's own downloader.
4. Fix searching with the PyPI release (see 2b) and log search errors.
5. Hook in extras.py: lyrics, tags in downloads and HLS playback.

Every replacement checks that the upstream text is still there, so a change
upstream fails the build instead of producing a silently broken image.
"""
import sys

PATH = sys.argv[1]
src = open(PATH, encoding="utf-8").read()


def replace(old, new):
    global src
    if src.count(old) != 1:
        sys.exit(f"patch_webui: expected exactly one match for:\n{old[:200]}")
    src = src.replace(old, new)


# (class name, label shown in the UI, folder/short name)
SOURCES = [
    ("MiguMusicClient", "Migu", "Migu"),
    ("NeteaseMusicClient", "NetEase Cloud Music", "Netease"),
    ("KuwoMusicClient", "Kuwo", "Kuwo"),
    ("QQMusicClient", "QQ Music", "QQ"),
    ("YouTubeMusicClient", "YouTube Music", "YouTube"),
    ("SoundCloudMusicClient", "SoundCloud", "SoundCloud"),
    ("JamendoMusicClient", "Jamendo", "Jamendo"),
    ("FMAMusicClient", "Free Music Archive", "FMA"),
    ("BilibiliMusicClient", "Bilibili", "Bilibili"),
    ("KugouMusicClient", "Kugou", "Kugou"),
    ("JooxMusicClient", "JOOX", "JOOX"),
    ("JioSaavnMusicClient", "JioSaavn", "JioSaavn"),
    ("QianqianMusicClient", "Qianqian", "Qianqian"),
    ("FiveSingMusicClient", "5sing", "5sing"),
    ("StreetVoiceMusicClient", "StreetVoice", "StreetVoice"),
    ("BodianMusicClient", "Bodian", "Bodian"),
    ("SodaMusicClient", "Soda Music", "Soda"),
    ("SunoMusicClient", "Suno", "Suno"),
    ("OpenGameArtMusicClient", "OpenGameArt", "OpenGameArt"),
]

# 1. source list
start = src.index("SUPPORTED_SOURCES = {")
end = src.index("\n", src.index("SOURCE_ORDER = ["))
if not src[start:end].rstrip().endswith("'QQMusicClient']"):
    sys.exit("patch_webui: SUPPORTED_SOURCES / SOURCE_ORDER block changed upstream")
lines = ["SUPPORTED_SOURCES = {"]
for cls, label, short in SOURCES:
    default = "True" if cls == "MiguMusicClient" else "False"
    lines.append(f"    {cls!r}: {{'label': {label!r}, 'short': {short!r}, 'default': {default}}},")
lines.append("}")
lines.append("SOURCE_ORDER = list(SUPPORTED_SOURCES)")
src = src[:start] + "\n".join(lines) + src[end:]

# 2. one client per source
replace(
    """    def _build(self):
        cfg = {s: {'search_size_per_source': SEARCH_SIZE_PER_SOURCE, 'disable_print': True}
               for s in SUPPORTED_SOURCES}
        return musicdl.MusicClient(music_sources=list(SUPPORTED_SOURCES.keys()),
                                   init_music_clients_cfg=cfg)

    def client(self, source):
        with self._lock:
            if self._mc is None:
                self._mc = self._build()
        return self._mc.music_clients[source]""",
    """    def client(self, source):
        # One MusicClient per source: a source that fails to start raises
        # here, inside that source's search thread, and nowhere else.
        with self._lock:
            if self._mc is None:
                self._mc = {}
            if source not in self._mc:
                cfg = {source: {'search_size_per_source': SEARCH_SIZE_PER_SOURCE, 'disable_print': True}}
                self._mc[source] = musicdl.MusicClient(
                    music_sources=[source], init_music_clients_cfg=cfg).music_clients[source]
            return self._mc[source]""",
)

# 2b. The web UI calls musicdl's internal _search/_download with keyword
#     arguments newer than the PyPI release (e.g. progress_id), so every
#     search failed silently. Call them through _call, which drops keyword
#     arguments the installed musicdl does not accept.
replace(
    """        client._search(keyword=keyword, search_url=url, request_overrides={},
                        song_infos=bucket, progress=progress, progress_id=0)
    except Exception:
        pass""",
    """        _call(client._search, keyword=keyword, search_url=url, request_overrides={},
              song_infos=bucket, progress=progress, progress_id=0)
    except Exception as err:
        print(f'search error ({type(client).__name__}): {err!r}', flush=True)


def _call(fn, **kwargs):
    '''Call fn, dropping keyword arguments it does not accept.'''
    for _ in range(len(kwargs) + 1):
        try:
            return fn(**kwargs)
        except TypeError as err:
            m = re.search(r"unexpected keyword argument '(\\w+)'", str(err))
            if not m or m.group(1) not in kwargs:
                raise
            kwargs.pop(m.group(1))
    return fn(**kwargs)""",
)

# 3. native download for non-http URLs
replace(
    """    if not isinstance(url, str) or not url.startswith('http'):
        _set_dl(download_id, status='error', message='该曲目没有可用的下载地址')
        return

    source = entry['source']""",
    """    hls = 'm3u8' in str(url).lower() or str(getattr(song, 'file_size', '')).upper() == 'HLS'
    if not isinstance(url, str) or not url.startswith('http') or hls:
        _native_download(download_id, entry)
        return

    source = entry['source']""",
)
replace(
    """                total = int(getattr(song, 'file_size_bytes', 0) or 0)""",
    """                total = int(getattr(song, 'file_size_bytes', 0) or 0) if str(getattr(song, 'file_size_bytes', 0) or 0).isdigit() else 0""",
)
replace(
    """def _set_dl(download_id, **fields):""",
    """def _native_download(download_id, entry):
    '''Let musicdl download tracks that have no plain http URL.'''
    import copy
    try:
        song = copy.deepcopy(entry['song_info'])
        source = entry['source']
        sub = os.path.join(DOWNLOAD_DIR, SUPPORTED_SOURCES.get(source, {}).get('short', source))
        os.makedirs(sub, exist_ok=True)
        ffmpeg = extras.needs_ffmpeg(entry)
        ext = extras.audio_ext(song) if ffmpeg else (str(song.ext) or 'mp3').lstrip('.')
        fname = f"{_safe_name(str(song.song_name))} - {_safe_name(str(song.singers))}.{ext}"
        song.work_dir, song._save_path = sub, os.path.join(sub, fname)
        _set_dl(download_id, status='downloading', total=0, downloaded=0, name=fname, path=song._save_path)
        if ffmpeg:
            path = song._save_path
            extras.fetch_hls(entry, path)
        else:
            done = []
            _call(MANAGER.client(source)._download, song_info=song, request_overrides={}, downloaded_song_infos=done,
                  progress=_NullProgress(), song_progress_id=0, auto_supplement_song=False)
            if not done or not os.path.exists(done[0].save_path):
                raise RuntimeError('musicdl could not download this track')
            path = done[0].save_path
        extras.tag(entry, path)
        size = os.path.getsize(path)
        _set_dl(download_id, status='done', downloaded=size, total=size, speed=0,
                name=os.path.basename(path), path=path)
    except Exception as err:
        _set_dl(download_id, status='error', message=str(err))


def _set_dl(download_id, **fields):""",
)

# 5. extras.py: SoundCloud without DRM, lyrics, tags, HLS playback
replace(
    """from musicdl import musicdl
""",
    """from musicdl import musicdl

import extras

extras.restrict_soundcloud()
""",
)
replace(
    """    return jsonify({'lyric': getattr(entry['song_info'], 'lyric', '') or ''})""",
    """    return jsonify({'lyric': extras.lyrics(entry)})""",
)
replace(
    """        return 'no audio url', 404
""",
    """        return 'no audio url', 404
    if extras.needs_ffmpeg(entry):
        return extras.hls_response(token, entry)
    cached = extras.cached_response(token, entry)
    if cached:
        return cached
""",
)
# Some servers state no length. The player then shows 0:00 and cannot seek.
replace(
    """    for h in ('Content-Length', 'Content-Range'):
        if h in up.headers:
            resp_headers[h] = up.headers[h]
""",
    """    for h in ('Content-Length', 'Content-Range'):
        if h in up.headers:
            resp_headers[h] = up.headers[h]

    if up.status_code == 200 and 'Content-Length' not in up.headers:
        return extras.buffered_response(token, entry, up)
""",
)
replace(
    """            os.replace(tmp, path)
""",
    """            os.replace(tmp, path)
            extras.tag(entry, path)
""",
)

open(PATH, "w", encoding="utf-8").write(src)
print(f"patch_webui: {len(SOURCES)} sources")
