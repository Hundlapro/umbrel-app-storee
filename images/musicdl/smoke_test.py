"""Build-time check of the patched web UI (no internet needed)."""
import sys

sys.path.insert(0, "/app")
import app  # noqa: E402
from musicdl.modules import MusicClientBuilder  # noqa: E402

unknown = [s for s in app.SUPPORTED_SOURCES if s not in MusicClientBuilder.REGISTERED_MODULES]
assert not unknown, f"sources unknown to musicdl: {unknown}"

resp = app.app.test_client().get("/api/sources")
assert resp.status_code == 200, resp.status_code
ids = [s["id"] for s in resp.get_json()]
assert ids and ids == app.SOURCE_ORDER, ids


def search(keyword):
    return keyword


# The fix: an argument the installed musicdl does not know is dropped.
assert app._call(search, keyword="a", progress_id=0) == "a"
print(f"web ui ok, {len(ids)} sources")
