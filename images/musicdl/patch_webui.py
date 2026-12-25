"""Patch the upstream "Soundtrack" web UI (app.py) at image build time.

Only what search needs to work: the web UI calls musicdl's internal _search
with keyword arguments the PyPI release does not know (progress_id), so every
search failed silently. Call it through _call, which drops those arguments,
and log search errors instead of swallowing them.

The replacement checks that the upstream text is still there, so a change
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

open(PATH, "w", encoding="utf-8").write(src)
print("patch_webui: search fix applied")
