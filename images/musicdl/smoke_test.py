"""Build-time check of the patched web UI (no internet needed)."""
import functools
import http.server
import json
import os
import subprocess
import sys
import threading
from types import SimpleNamespace

sys.path.insert(0, "/app")
import app  # noqa: E402
import extras  # noqa: E402
import mutagen  # noqa: E402
import requests  # noqa: E402
from musicdl.modules import MusicClientBuilder  # noqa: E402
from musicdl.modules.sources.soundcloud import SoundCloudMusicClient  # noqa: E402
from musicdl.modules.utils import LyricSearchClient, SongInfo  # noqa: E402
from musicdl.modules.utils.soundcloudutils import SoundCloudMusicClientUtils  # noqa: E402

unknown = [s for s in app.SUPPORTED_SOURCES if s not in MusicClientBuilder.REGISTERED_MODULES]
assert not unknown, f"sources unknown to musicdl: {unknown}"
assert app.SOURCE_ORDER == list(app.SUPPORTED_SOURCES)
assert hasattr(app, "_native_download")
assert "SoundCloudMusicClient" in app.SUPPORTED_SOURCES

client = app.app.test_client()
resp = client.get("/api/sources")
assert resp.status_code == 200, resp.status_code
ids = [s["id"] for s in resp.get_json()]
assert ids == app.SOURCE_ORDER, ids
print(f"web ui ok, {len(ids)} sources")

# SoundCloud: protected and preview streams give nothing, plain HLS works.
assert SoundCloudMusicClientUtils.getwidevinekeys("pssh", "token") is None
LyricSearchClient.search = staticmethod(lambda *args, **kwargs: ({}, "NULL"))


def reply(payload):
    response = requests.Response()
    response.status_code, response._content = 200, json.dumps(payload).encode()
    return response


def soundcloud(protocol, snipped=False):
    source = SoundCloudMusicClient(disable_print=True, work_dir="/tmp/soundcloud")
    SoundCloudMusicClient.CLIENT_ID = "x" * 32
    source.get = lambda url, **kwargs: reply({"url": "https://example.invalid/a.m3u8", "licenseAuthToken": "t"})
    transcoding = {"url": "https://example.invalid/t", "snipped": snipped, "preset": "aac_160k",
                   "format": {"protocol": protocol, "mime_type": "audio/mp4"}}
    track = {"id": 1, "title": "T", "duration": 1000, "user": {"username": "A"},
             "media": {"transcodings": [transcoding]}}
    try:
        return source._parsewithofficialapiv1(search_result=track).with_valid_download_url
    except KeyError:  # musicdl raises this when a track has no usable stream at all
        return False


assert soundcloud("hls")
assert not soundcloud("hls", snipped=True)
assert not soundcloud("ctr-encrypted-hls")
assert not soundcloud("cbc-encrypted-hls")
print("soundcloud ok: unprotected full tracks only")

# Matching a track to its release.
upload = SimpleNamespace(singers="Queen Official", song_name="Queen - Bohemian Rhapsody (Official Video)")
assert ("Queen", "Bohemian Rhapsody") in extras._candidates(upload)
assert extras._clean("On & On (feat. Daniel Levi) [NCS Release]") == "On & On"
release = {"trackName": "Bohemian Rhapsody - Remastered 2011", "artistName": "Queen", "trackTimeMillis": 354000}
assert extras._matches(release, "Queen", "Bohemian Rhapsody", 355)
assert not extras._matches(release, "Queen", "Bohemian Rhapsody", 200)
assert not extras._matches(release, "Muse", "Bohemian Rhapsody", 355)
assert not extras._matches(dict(release, trackName="Bohemian Rhapsody (Live)"), "Queen", "Bohemian Rhapsody", 355)
assert not extras._matches(release, "Queen", "Bohemian Rhapsody (Official Remix)", 355)

# Tags, HLS playback and both download paths, against a local web server.
media = "/tmp/media"
os.makedirs(f"{media}/hls", exist_ok=True)
silence = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "lavfi",
           "-i", "anullsrc=r=44100:cl=stereo", "-t", "2"]
found = {"title": "Title", "artist": "Artist", "album": "Album", "cover_url": "", "date": "1975-10-31",
         "genre": "Rock", "track": 11, "disc": 1, "lyrics": "[00:00.50]line"}
for ext in ("mp3", "flac", "m4a"):
    path = f"{media}/silence-{ext}.{ext}"
    subprocess.run(silence + [path], check=True)
    extras.tag({"source": "test", "song_info": SimpleNamespace(), "details": found}, path)
    tags = mutagen.File(path, easy=True)
    for key, value in (("title", "Title"), ("artist", "Artist"), ("album", "Album"), ("genre", "Rock")):
        assert tags[key] == [value], (ext, key, tags.get(key))
    assert os.path.exists(f"{media}/silence-{ext}.lrc"), ext
print("tags ok")

subprocess.run(silence + [f"{media}/plain.mp3"], check=True)  # no tags yet
subprocess.run(silence + ["-c:a", "aac", "-f", "hls", "-hls_time", "1", "-hls_list_size", "0",
                          f"{media}/hls/list.m3u8"], check=True)
server = http.server.ThreadingHTTPServer(
    ("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=media))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_address[1]}"
app.DOWNLOAD_DIR = "/tmp/downloads"  # keep test files out of the image


def register(token, url, ext, **fields):
    song = SongInfo(source="SoundCloudMusicClient", song_name="Title", singers="Artist", ext=ext,
                    download_url=url, download_url_status={"ok": True}, **fields)
    app.REGISTRY._tracks[token] = {"song_info": song, "source": song.source, "headers": {},
                                   "cookies": {}, "details": found}


register("hls", f"{base}/hls/list.m3u8", "m4a", file_size="HLS")
register("plain", f"{base}/plain.mp3", "mp3")

resp = client.get("/api/stream/hls", headers={"Range": "bytes=0-99"})
assert resp.status_code == 206 and len(resp.data) == 100, (resp.status_code, len(resp.data))
assert client.get("/api/lyric/hls").get_json() == {"lyric": "[00:00.50]line"}


class NoLength(http.server.BaseHTTPRequestHandler):
    """A server that states no length and ignores Range."""

    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        with open(f"{media}/plain.mp3", "rb") as audio:
            self.wfile.write(audio.read())


unsized = http.server.ThreadingHTTPServer(("127.0.0.1", 0), NoLength)
threading.Thread(target=unsized.serve_forever, daemon=True).start()
register("unsized", f"http://127.0.0.1:{unsized.server_address[1]}/a.mp3", "mp3")
size = os.path.getsize(f"{media}/plain.mp3")
for attempt in ("fetched", "cached"):
    resp = client.get("/api/stream/unsized", headers={"Range": "bytes=0-99"})
    assert resp.status_code == 206 and len(resp.data) == 100, (attempt, resp.status_code, len(resp.data))
    assert resp.headers["Content-Range"] == f"bytes 0-99/{size}", (attempt, resp.headers["Content-Range"])
    if attempt == "fetched":
        unsized.shutdown()
        unsized.server_close()
for token in ("hls", "plain"):
    app.run_download(token, token)
    record = app._get_dl(token)
    assert record["status"] == "done", record
    assert mutagen.File(record["path"], easy=True)["album"] == ["Album"], record
server.shutdown()
print("playback and downloads ok")
