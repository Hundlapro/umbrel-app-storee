"""Patch the upstream "Soundtrack" web UI (app.py) at image build time.

Two changes: the search fix and an English translation of the UI.

The search fix: the web UI calls musicdl's internal _search
with keyword arguments the PyPI release does not know (progress_id), so every
search failed silently. Call it through _call, which drops those arguments,
and log search errors instead of swallowing them.

The replacement checks that the upstream text is still there, so a change
upstream fails the build instead of producing a silently broken image.
"""
import re
import sys

APP_DIR = sys.argv[1]
FILES = ("app.py", "static/index.html", "static/app.js")
sources = {f: open(f"{APP_DIR}/{f}", encoding="utf-8").read() for f in FILES}


def replace(old, new, path="app.py", count=1):
    if sources[path].count(old) != count:
        sys.exit(f"patch_webui: expected {count} match(es) in {path} for:\n{old[:200]}")
    sources[path] = sources[path].replace(old, new)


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

# English UI: (file, upstream text, English text[, number of matches]).
# Longer texts come before the shorter ones they contain.
TRANSLATIONS = [
    ("app.py", "'咪咕音乐'", "'Migu Music'"),
    ("app.py", "'网易云音乐'", "'NetEase Cloud Music'"),
    ("app.py", "'酷我音乐'", "'Kuwo Music'"),
    ("app.py", "'QQ音乐'", "'QQ Music'"),
    ("app.py", "未知曲目", "Unknown track"),
    ("app.py", "未知艺人", "Unknown artist"),
    ("app.py", "曲目已过期，请重新搜索", "This track has expired, please search again", 2),
    ("app.py", "该曲目没有可用的下载地址", "No download link is available for this track"),
    ("app.py", "请输入搜索关键词", "Please enter a search term"),

    ("static/index.html", 'lang="zh-CN"', 'lang="en"'),
    ("static/index.html", "声轨 · Soundtrack", "Soundtrack"),
    ("static/index.html", "<h1>声轨</h1>", "<h1>Soundtrack</h1>"),
    ("static/index.html", "Soundtrack · powered by musicdl", "powered by musicdl"),
    ("static/index.html", "搜索歌曲、艺人…", "Search songs, artists…"),
    ("static/index.html", ">搜索</button>", ">Search</button>"),
    ("static/index.html", "音乐源", "Sources"),
    ("static/index.html", ">曲目<", ">Title<"),
    ("static/index.html", ">专辑<", ">Album<"),
    ("static/index.html", ">时长<", ">Length<"),
    ("static/index.html", ">大小<", ">Size<"),
    ("static/index.html", ">来源<", ">Source<"),
    ("static/index.html", "从一句歌词开始", "Start with a line of lyrics"),
    ("static/index.html", "输入关键词，结果会随搜索逐条浮现 —— 不必等待整页加载。",
     "Enter a search term. Results appear one by one, no need to wait for the whole page."),
    ("static/index.html", "关闭歌词", "Close lyrics"),
    ("static/index.html", "关闭下载面板", "Close downloads"),
    ("static/index.html", "<span>歌词</span>", "<span>Lyrics</span>"),
    ("static/index.html", "<span>下载</span>", "<span>Downloads</span>"),
    ("static/index.html", "未在播放", "Nothing playing"),
    ("static/index.html", "选择一首歌开始", "Pick a song to start"),
    ("static/index.html", 'title="歌词">词<', 'title="Lyrics">LRC<'),
    ("static/index.html", "上一首", "Previous"),
    ("static/index.html", "播放/暂停", "Play/pause"),
    ("static/index.html", "下一首", "Next"),

    ("static/app.js", "搜索中…", "Searching…"),
    ("static/app.js", "已找到 ${count} 首…", "Found so far: ${count}…"),
    ("static/app.js", "没有找到结果", "No results found"),
    ("static/app.js", "换个关键词，或在上方启用更多音乐源。",
     "Try another search term, or enable more sources above."),
    ("static/app.js", "`共 ${count} 首`", "`Tracks: ${count}`", 2),
    ("static/app.js", "搜索连接中断，请重试", "Search connection lost, please try again"),
    ("static/app.js", 'title="播放"', 'title="Play"'),
    ("static/app.js", 'title="下载"', 'title="Download"'),
    ("static/app.js", "无法播放该曲目", "This track cannot be played"),
    ("static/app.js", "加载歌词…", "Loading lyrics…"),
    ("static/app.js", "暂无歌词", "No lyrics available", 2),
    ("static/app.js", "下载列表", "Downloads"),
    ("static/app.js", "下载启动失败", "Could not start the download"),
    ("static/app.js", "准备中…", "Preparing…"),
    ("static/app.js", "'失败'", "'Failed'"),
    ("static/app.js", "'完成'", "'Done'"),
    ("static/app.js", "↓ 保存到本地", "↓ Save to this device"),
    ("static/app.js", "下载完成：", "Download complete: "),
]
for path, old, new, *count in TRANSLATIONS:
    replace(old, new, path, *count)

# New upstream text must not slip through untranslated.
for path, text in sources.items():
    left = [line.strip() for line in text.splitlines()
            if re.search("[\u3000-\u9fff\uff00-\uffef]", line)]
    if left:
        sys.exit(f"patch_webui: untranslated text in {path}:\n" + "\n".join(left))

for path, text in sources.items():
    with open(f"{APP_DIR}/{path}", "w", encoding="utf-8") as f:
        f.write(text)
print("patch_webui: search fix and English UI applied")
