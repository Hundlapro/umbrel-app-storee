"""Patch the upstream "Soundtrack" web UI (app.py) at image build time.

Three changes: the search fix, the full source list, and an English UI.

The search fix: the web UI calls musicdl's internal _search with keyword
arguments the PyPI release does not know (progress_id), so every search failed
silently. Call it through _call, which drops those arguments, and log search
errors instead of swallowing them.

The source list: upstream exposes four Chinese platforms. Here every client
musicdl knows is listed and each one is built on its own, so a client that
fails (TIDAL without cookies, for example) no longer takes the whole app down.

Every replacement checks that the upstream text is still there, so a change
upstream fails the build instead of producing a silently broken image.
"""
import re
import sys

APP_DIR = sys.argv[1]
FILES = ("app.py", "static/index.html", "static/app.js", "static/style.css")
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
    """        _call(client._search, keyword=keyword, search_url=url,
              request_overrides=REQ_OVERRIDES.get(getattr(client, 'type', ''), {}),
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

# --- all sources ---------------------------------------------------------
replace(
    """# All sources we expose. Only Migu is enabled by default (per requirement);
# the others are one toggle away in the UI.
SUPPORTED_SOURCES = {
    'MiguMusicClient':    {'label': '咪咕音乐', 'short': 'Migu',    'default': True},
    'NeteaseMusicClient': {'label': '网易云音乐', 'short': 'Netease', 'default': False},
    'KuwoMusicClient':    {'label': '酷我音乐', 'short': 'Kuwo',    'default': False},
    'QQMusicClient':      {'label': 'QQ音乐',   'short': 'QQ',      'default': False},
}
SOURCE_ORDER = ['MiguMusicClient', 'NeteaseMusicClient', 'KuwoMusicClient', 'QQMusicClient']""",
    """# Every source musicdl knows, Chinese scrapers first (they need no login),
# then the international ones. Only Migu is on by default.
SOURCE_ORDER = [
    'MiguMusicClient', 'NeteaseMusicClient', 'QQMusicClient', 'KuwoMusicClient',
    'QianqianMusicClient', 'KugouMusicClient', 'SodaMusicClient', 'BilibiliMusicClient',
    'StreetVoiceMusicClient', 'FiveSingMusicClient', 'BuguyyMusicClient',
    'FiveSongMusicClient', 'FangpiMusicClient', 'GequbaoMusicClient', 'GequhaiMusicClient',
    'GequkeMusicClient', 'HTQYYMusicClient', 'HeishanMusicClient', 'KKWSMusicClient',
    'LeedodoMusicClient', 'MituMusicClient', 'MGMP3MusicClient', 'SgogoMusicClient',
    'TwoT58MusicClient', 'XiagebaMusicClient', 'XMFWAVMusicClient', 'YinyuedaoMusicClient',
    'YinyuekuMusicClient', 'GDStudioMusicClient', 'JBSouMusicClient', 'MP3JuiceMusicClient',
    'MyFreeMP3MusicClient', 'TuneHubMusicClient', 'XiaoBaiMusicClient',
    'AppleMusicClient', 'SpotifyMusicClient', 'DeezerMusicClient', 'QobuzMusicClient',
    'TIDALMusicClient', 'SoundCloudMusicClient', 'YouTubeMusicClient', 'JooxMusicClient',
    'JioSaavnMusicClient', 'MOOVMusicClient', 'AudiusMusicClient', 'JamendoMusicClient',
    'FMAMusicClient', 'CCMixterMusicClient', 'OpenGameArtMusicClient',
    'WikimediaCommonsMusicClient', 'SunoMusicClient', 'BodianMusicClient',
    'XimalayaMusicClient', 'QingtingMusicClient', 'LizhiMusicClient', 'LRTSMusicClient',
    'ITunesMusicClient',
]

_NAMES = {
    'MiguMusicClient': 'Migu Music', 'NeteaseMusicClient': 'NetEase Cloud Music',
    'QQMusicClient': 'QQ Music', 'KuwoMusicClient': 'Kuwo Music',
    'QianqianMusicClient': 'Qianqian Music', 'KugouMusicClient': 'Kugou Music',
    'SodaMusicClient': 'Soda Music', 'BilibiliMusicClient': 'Bilibili',
    'StreetVoiceMusicClient': 'StreetVoice', 'FiveSingMusicClient': '5sing',
    'BuguyyMusicClient': 'Buguyy', 'FiveSongMusicClient': 'FiveSong',
    'FangpiMusicClient': 'Fangpi', 'GequbaoMusicClient': 'Gequbao',
    'GequhaiMusicClient': 'Gequhai', 'GequkeMusicClient': 'Gequke',
    'HTQYYMusicClient': 'HTQYY', 'HeishanMusicClient': 'Heishan',
    'KKWSMusicClient': 'KKWS', 'LeedodoMusicClient': 'Leedodo', 'MituMusicClient': 'Mitu',
    'MGMP3MusicClient': 'MGMP3', 'SgogoMusicClient': 'Sgogo', 'TwoT58MusicClient': '2t58',
    'XiagebaMusicClient': 'Xiageba', 'XMFWAVMusicClient': 'XMFWAV',
    'YinyuedaoMusicClient': 'Yinyuedao', 'YinyuekuMusicClient': 'Yinyueku',
    'GDStudioMusicClient': 'GDStudio', 'JBSouMusicClient': 'JBSou',
    'MP3JuiceMusicClient': 'MP3Juice', 'MyFreeMP3MusicClient': 'MyFreeMP3',
    'TuneHubMusicClient': 'TuneHub', 'XiaoBaiMusicClient': 'XiaoBai',
    'AppleMusicClient': 'Apple Music', 'SpotifyMusicClient': 'Spotify',
    'DeezerMusicClient': 'Deezer', 'QobuzMusicClient': 'Qobuz', 'TIDALMusicClient': 'TIDAL',
    'SoundCloudMusicClient': 'SoundCloud', 'YouTubeMusicClient': 'YouTube Music',
    'JooxMusicClient': 'JOOX', 'JioSaavnMusicClient': 'JioSaavn', 'MOOVMusicClient': 'MOOV',
    'AudiusMusicClient': 'Audius', 'JamendoMusicClient': 'Jamendo', 'FMAMusicClient': 'FMA',
    'CCMixterMusicClient': 'ccMixter', 'OpenGameArtMusicClient': 'OpenGameArt',
    'WikimediaCommonsMusicClient': 'Wikimedia', 'SunoMusicClient': 'Suno',
    'BodianMusicClient': 'Bodian', 'XimalayaMusicClient': 'Ximalaya',
    'QingtingMusicClient': 'Qingting FM', 'LizhiMusicClient': 'Lizhi FM',
    'LRTSMusicClient': 'LRTS', 'ITunesMusicClient': 'iTunes',
}

SUPPORTED_SOURCES = {
    sid: {'label': _NAMES.get(sid, sid.removesuffix('MusicClient')),
          'short': _NAMES.get(sid, sid.removesuffix('MusicClient')).replace(' ', ''),
          'default': sid == 'MiguMusicClient'}
    for sid in SOURCE_ORDER
}""",
)

# --- timeouts and per-source configuration from the environment ----------
replace(
    """SEARCH_SIZE_PER_SOURCE = 8       # how many tracks to try to resolve per source
PER_SOURCE_TIMEOUT = 35          # seconds before a hanging source is abandoned""",
    """SEARCH_SIZE_PER_SOURCE = int(os.environ.get('MUSICDL_SEARCH_SIZE', 5))
SEARCH_SIZE_PER_PAGE = 10
PER_SOURCE_TIMEOUT = int(os.environ.get('MUSICDL_SOURCE_TIMEOUT', 20))
# Per-source client config as JSON, e.g.
# {"TIDALMusicClient": {"default_search_cookies": {"access_token": "..."}}}
CLIENT_CFG = json.loads(os.environ.get('MUSICDL_CLIENT_CFG') or '{}')
# Per-source requests overrides (proxies, headers) as JSON.
REQ_OVERRIDES = json.loads(os.environ.get('MUSICDL_REQUESTS_OVERRIDES') or '{}')""",
)

# --- one client per source, failures tolerated ---------------------------
replace(
    """class ClientManager:
    def __init__(self):
        self._lock = threading.Lock()
        self._mc = None

    def _build(self):
        cfg = {s: {'search_size_per_source': SEARCH_SIZE_PER_SOURCE, 'disable_print': True}
               for s in SUPPORTED_SOURCES}
        return musicdl.MusicClient(music_sources=list(SUPPORTED_SOURCES.keys()),
                                   init_music_clients_cfg=cfg)

    def client(self, source):
        with self._lock:
            if self._mc is None:
                self._mc = self._build()
        return self._mc.music_clients[source]


MANAGER = ClientManager()""",
    """# app.py imports the musicdl.musicdl module as `musicdl`. The builder and the
# logger live in musicdl.modules, which is the path that does not shift.
from musicdl.modules import BuildMusicClient as _BuildMusicClient
from musicdl.modules import LoggerHandle as _LoggerHandle


class ClientManager:
    '''Builds one source client at a time and remembers the ones that fail.

    musicdl.MusicClient builds every client in a single constructor call, so a
    client that asserts (TIDAL without cookies, for example) would take all the
    others with it. Here each client stands alone.
    '''

    def __init__(self):
        self._lock = threading.Lock()
        self._clients = {}
        self._failed = {}
        self.logger = _LoggerHandle()

    def build(self, source):
        if source in self._clients:
            return self._clients[source]
        with self._lock:
            if source in self._clients:
                return self._clients[source]
            if source in self._failed:
                return None
            cfg = {'search_size_per_source': SEARCH_SIZE_PER_SOURCE,
                   'search_size_per_page': SEARCH_SIZE_PER_PAGE,
                   'work_dir': '/tmp/musicdl', 'disable_print': True,
                   'logger_handle': self.logger, 'type': source}
            cfg.update(CLIENT_CFG.get(source, {}))
            try:
                client = _BuildMusicClient(module_cfg=cfg)
            except Exception as err:
                self._failed[source] = str(err)
                print(f'source {source} unavailable: {err!r}', flush=True)
                return None
            self._clients[source] = client
            return client

    def client(self, source):
        return self._clients.get(source) or self.build(source)

    def ready(self):
        return [s for s in SOURCE_ORDER if s in self._clients]

    def failures(self):
        return dict(self._failed)


MANAGER = ClientManager()


def _prebuild():
    for source in SOURCE_ORDER:
        MANAGER.build(source)


PREBUILD = threading.Thread(target=_prebuild, daemon=True)
PREBUILD.start()""",
)

# --- only list the sources that actually built ---------------------------
replace(
    """@app.route('/api/sources')
def api_sources():
    return jsonify([
        {'id': sid, 'label': SUPPORTED_SOURCES[sid]['label'],
         'short': SUPPORTED_SOURCES[sid]['short'], 'default': SUPPORTED_SOURCES[sid]['default']}
        for sid in SOURCE_ORDER
    ])""",
    """@app.route('/api/sources')
def api_sources():
    PREBUILD.join()
    ready = set(MANAGER.ready())
    return jsonify([
        {'id': sid, 'label': SUPPORTED_SOURCES[sid]['label'],
         'short': SUPPORTED_SOURCES[sid]['short'], 'default': SUPPORTED_SOURCES[sid]['default']}
        for sid in SOURCE_ORDER if sid in ready
    ])""",
)

# --- all/none buttons next to the chips ----------------------------------
replace(
    """    wrap.appendChild(chip);
  });
}""",
    """    wrap.appendChild(chip);
  });
  const bulk = (text, on) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip-sel';
    b.textContent = text;
    b.onclick = () => {
      wrap.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', on));
      if (!document.querySelectorAll('.chip.on').length) {
        wrap.querySelector('.chip').classList.add('on');
      }
    };
    wrap.appendChild(b);
  };
  bulk('All', true);
  bulk('None', false);
}""",
    "static/app.js",
)

# --- scrollable chip bar ------------------------------------------------
replace(
    ".chips{display:flex;gap:8px;flex-wrap:wrap}",
    """.chips{display:flex;gap:8px;flex-wrap:wrap;max-height:96px;overflow-y:auto;
  align-content:flex-start;padding-right:4px}
.chip-sel{font-family:var(--font-m);font-size:10.5px;letter-spacing:1px;
  text-transform:uppercase;padding:6px 11px;border-radius:20px;
  border:1px dashed var(--line-2);color:var(--muted-2)}
.chip-sel:hover{color:var(--text);border-color:var(--coral)}""",
    "static/style.css",
)

# English UI: (file, upstream text, English text[, number of matches]).
# Longer texts come before the shorter ones they contain.
# The four source labels are already English in the block above.
TRANSLATIONS = [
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
print("patch_webui: search fix, full source list and English UI applied")