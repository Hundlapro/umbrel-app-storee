"""Build-time check of the patched web UI.

Nothing here needs the internet: clients that fail to build are skipped by
design, and a source that hangs must not hang the image build.
"""
import sys
import threading

sys.path.insert(0, "/app")
import app  # noqa: E402
from musicdl import musicdl as musicdl_module  # noqa: E402
from musicdl.modules import MusicClientBuilder  # noqa: E402

# The names the ClientManager relies on must exist on that module.
assert hasattr(musicdl_module, "BuildMusicClient"), "musicdl.BuildMusicClient missing"
assert hasattr(musicdl_module, "LoggerHandle"), "musicdl.LoggerHandle missing"

unknown = [s for s in app.SUPPORTED_SOURCES if s not in MusicClientBuilder.REGISTERED_MODULES]
assert not unknown, f"sources unknown to musicdl: {unknown}"
assert len(app.SOURCE_ORDER) >= 50, app.SOURCE_ORDER

result = {}


def fetch():
    resp = app.app.test_client().get("/api/sources")
    result["status"] = resp.status_code
    result["ids"] = [s["id"] for s in resp.get_json()]


# /api/sources waits for the client prebuild; guard it with a deadline.
t = threading.Thread(target=fetch, daemon=True)
t.start()
t.join(180)
assert not t.is_alive(), "building the source clients did not finish within 180s"
assert result.get("status") == 200, result
ids = result["ids"]
assert ids, "no source built"
assert set(ids) <= set(app.SOURCE_ORDER), ids


def search(keyword):
    return keyword


# The fix: an argument the installed musicdl does not know is dropped.
assert app._call(search, keyword="a", progress_id=0) == "a"

print(f"web ui ok, {len(ids)}/{len(app.SOURCE_ORDER)} sources ready")
print(f"failed to build: {sorted(app.MANAGER.failures())}")
print("known upstream but not listed: "
      f"{[s for s in MusicClientBuilder.REGISTERED_MODULES if s not in app.SOURCE_ORDER]}")