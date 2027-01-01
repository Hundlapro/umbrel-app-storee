'use strict';
// Headless Tele2Drive for umbrelOS: replaces Electron's main.js. The engine in ../src is the
// unmodified upstream code; the upstream page in ../renderer talks to it over HTTP instead of IPC.
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Engine } = require('../src/engine');
const { DriveServer } = require('../src/webdav');
const { validarChave } = require('../src/telegram');
const VERSION = require('../package.json').version;

const PORT = Number(process.env.PORT || 3000);
const dataDir = process.env.DATA_DIR || '/data';
const mountPoint = process.env.MOUNT_POINT || '/drive/Telegram';
const rclonePath = process.env.RCLONE_PATH || path.join(__dirname, 'rclone-umbrel.sh');
const rendererDir = path.join(__dirname, '..', 'renderer');
const configFile = path.join(dataDir, 'config.json');
const logFile = path.join(dataDir, 'registro.log');
fs.mkdirSync(dataDir, { recursive: true });

function log(line) {
  console.log(line);
  try { if (fs.statSync(logFile).size > 1024 * 1024) fs.renameSync(logFile, logFile + '.1'); } catch {}
  try { fs.appendFileSync(logFile, line + '\n', { mode: 0o600 }); } catch {}
}

// ---------- config: secrets encrypted with a key file next to it (same "l1" format as upstream) ----------
// The key lives in the same folder, so this only protects a config.json that leaks on its own.
const SECRETS = ['apiHash', 'session', 'chaveCifra'];
function localKey() {
  const p = path.join(dataDir, 'chave-local.bin');
  try {
    const k = fs.readFileSync(p);
    if (k.length === 32) return k;
    throw new Error('chave-local.bin is damaged');
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const k = crypto.randomBytes(32);
  fs.writeFileSync(p, k, { mode: 0o600 });
  return k;
}
function seal(v) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', localKey(), iv);
  const d = Buffer.concat([c.update(v, 'utf8'), c.final()]);
  return 'l1:' + Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
}
function unseal(s) {
  const b = Buffer.from(s.replace(/^l1:/, ''), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', localKey(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
const unread = {}; // secrets that could not be decrypted are kept in the file as they were
function loadConfig() {
  // Music is read again and again and scanned by players, so the disk cache is on by default.
  let raw = { modoEnvio: 'cache', cacheSizeGB: 20, miniaturas: false, cachePreviasMB: 256 };
  for (const f of [configFile, configFile + '.bak']) {
    try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); break; }
    catch (e) { if (e.code !== 'ENOENT') log(`${path.basename(f)} unreadable: ${e.message}`); }
  }
  const cfg = { ...raw };
  for (const k of SECRETS) {
    const enc = raw[k + 'Enc'];
    if (!enc) continue;
    delete cfg[k + 'Enc'];
    try { cfg[k] = unseal(enc); }
    catch (e) { cfg[k] = ''; unread[k] = enc; log(`${k}: could not decrypt: ${e.message}`); }
  }
  cfg.mountPoint = mountPoint; // fixed: it is the folder shared with umbrelOS
  delete cfg.pastaCache;
  return cfg;
}
function saveConfig(cfg) {
  const out = { ...cfg };
  for (const k of SECRETS) {
    if (out[k]) { out[k + 'Enc'] = seal(out[k]); delete unread[k]; }
    else if (unread[k]) out[k + 'Enc'] = unread[k];
    delete out[k];
  }
  const txt = JSON.stringify(out, null, 2);
  fs.writeFileSync(configFile + '.tmp', txt, { mode: 0o600 });
  fs.renameSync(configFile + '.tmp', configFile);
  try { fs.writeFileSync(configFile + '.bak', txt, { mode: 0o600 }); } catch {}
}

// ---------- events to the browser (SSE) ----------
const clients = new Set();
function send(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const r of clients) r.write(msg);
}
setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 20000).unref();

// Upstream writes the index up to 500 ms after an upload was confirmed. A power cut in between would
// lose the entry although rclone already dropped its copy. This runs right before the confirmation.
const deleteOrphans = DriveServer.prototype._deleteOrphans;
DriveServer.prototype._deleteOrphans = function (...a) {
  this.index.saveNow();
  return deleteOrphans.apply(this, a);
};

const config = loadConfig();
const engine = new Engine({ dataDir, rclonePath, config, saveConfig, log, onState: (s) => send('estado', s) });

// ---------- mounting ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let mounting = null;
let wanted = false; // the drive should be up: remount it if rclone dies
function mount() {
  wanted = true;
  if (!mounting) {
    mounting = (async () => (engine.mounter.letter ? engine.state() : engine.mount(mountPoint)))()
      .finally(() => { mounting = null; });
  }
  return mounting;
}
async function unmount() { wanted = false; await engine.unmount(); }
let retrying = false; // one retry loop at a time
async function autoMount() {
  wanted = true;
  if (retrying) return;
  retrying = true;
  try { await mountUntilUp(); } finally { retrying = false; }
}
async function mountUntilUp() {
  for (let wait = 5; wanted && !stopping && engine.status !== 'desconectado'; wait = Math.min(wait * 2, 300)) {
    try { await mount(); return; }
    catch (e) { engine.log(`Could not mount (${e.message}). Retrying in ${wait}s...`); }
    await sleep(wait * 1000);
  }
}
engine.onLoggedIn = () => { if (config.autoMount !== false) autoMount(); };
const upstreamExit = engine.mounter.onUnexpectedExit;
engine.mounter.onUnexpectedExit = (code) => {
  upstreamExit(code);
  if (engine.status === 'montado') engine.status = 'conectado';
  if (mounting) return; // a mount attempt that failed: its caller handles it
  if (wanted && !stopping) setTimeout(() => { if (wanted && !stopping) autoMount(); }, 3000);
};

const ERRORS = {
  PHONE_NUMBER_INVALID: 'Invalid phone number. Include the country code, e.g. +49 170 0000000',
  PHONE_CODE_INVALID: 'Wrong code.',
  PHONE_CODE_EXPIRED: 'The code expired. Request another one.',
  PASSWORD_HASH_INVALID: 'Wrong two-step verification password.',
  API_ID_INVALID: 'This Telegram app key is not valid. Check the api_id and api_hash.',
  FLOOD_WAIT: 'Too many attempts. Wait a few minutes.',
  PHONE_NUMBER_BANNED: 'This number is banned by Telegram.',
};
function explain(e) {
  const m = (e && (e.errorMessage || e.message)) || String(e);
  const k = Object.keys(ERRORS).find((x) => m.includes(x));
  return k ? ERRORS[k] : m;
}
const background = (p) => { p.catch((e) => send('erro', explain(e))); return true; };
const desktopOnly = () => { throw new Error('Not available on Umbrel.'); };

// Same channel names as upstream's ipcMain handlers.
const api = {
  estado: () => ({ ...engine.state(), variante: 'public', versao: VERSION }),
  enviarCodigo: (phone) => engine.sendCode(phone),
  entrar: (code) => engine.signIn(code),
  senha: (pw) => engine.checkPassword(pw),
  qrIniciar: () => background(engine.startQr()),
  qrCancelar: () => engine.cancelQr(),
  pararReconexao: () => engine.pararReconexao(),
  limparPrevias: () => engine.limparPrevias(),
  cancelarTransferencia: (id) => engine.cancelarTransferencia(id),
  descartarFalha: (id) => engine.descartarFalha(id),
  montar: () => mount(),
  desmontar: () => unmount(),
  letras: () => [],
  backup: () => engine.backupNow(),
  conversas: () => engine.listarConversas(),
  salvarSync: (o) => engine.salvarSync(o),
  sincronizar: () => background(engine.sincronizar()),
  buscarMudancas: () => engine.buscarMudancas(),
  reativarPasta: (k) => engine.reativarPasta(k),
  esquecerPasta: (k) => engine.esquecerPasta(k),
  sair: async () => { wanted = false; await engine.logout(); },
  validarChaveApi: (id, hash) => validarChave(id, hash),
  salvarChaveApi: (id, hash) => engine.setApiKey(id, hash),
  limparChaveApi: () => engine.clearApiKey(),
  cifraLigar: (pw) => engine.ligarCifra(pw),
  cifraDesligar: () => engine.desligarCifra(),
  cifraDesbloquear: (pw) => engine.desbloquearCifra(pw),
  cifraTrocar: (a, b) => engine.trocarSenhaCifra(a, b),
  opcoes: () => ({
    autoMount: config.autoMount !== false,
    autoStart: true,
    cacheSizeGB: config.cacheSizeGB || 10,
    driveName: config.driveName || 'Tele2Drive',
    miniaturas: config.miniaturas !== false,
    modoEnvio: config.modoEnvio === 'cache' ? 'cache' : 'direto',
    cachePreviasMB: engine._limitePrevias(),
    pastaCache: engine._pastaCache(),
    pastaCachePadrao: true,
    portable: false,
  }),
  salvarOpcoes: async (o) => {
    if ('autoMount' in o) config.autoMount = !!o.autoMount;
    if ('cacheSizeGB' in o) engine.setCacheSize(o.cacheSizeGB);
    if ('miniaturas' in o) engine.setMiniaturas(o.miniaturas);
    const renamed = 'driveName' in o && engine.setDriveName(o.driveName);
    const changed = engine.setOpcoesCache({ modoEnvio: o.modoEnvio, cachePreviasMB: o.cachePreviasMB });
    if (!changed && !renamed) return true;
    if (engine.server && [...engine.server.active.values()].some((a) => a.type === 'enviando')) return { remontar: 'depois' };
    await engine.unmount();
    await mount();
    return { remontar: 'feito' };
  },
  // Updates come through the Umbrel app, not through upstream's Windows downloads.
  verificarAtualizacao: () => ({ disponivel: false, atual: VERSION }),
  ignorarAtualizacao: () => true,
  abrirAtualizacao: desktopOnly,
  abrirUnidade: desktopOnly,
  abrirDados: desktopOnly,
  escolherPastaCache: desktopOnly,
  instalarWinfsp: desktopOnly,
};

// ---------- HTTP ----------
const STATIC = {
  '/assets/icon.png': [path.join(__dirname, '..', 'assets', 'icon.png'), 'image/png'],
  '/app.js': [path.join(rendererDir, 'app.js'), 'text/javascript; charset=utf-8'],
  '/style.css': [path.join(rendererDir, 'style.css'), 'text/css; charset=utf-8'],
  '/bridge.js': [path.join(__dirname, 'bridge.js'), 'text/javascript; charset=utf-8'],
  '/umbrel.css': [path.join(__dirname, 'umbrel.css'), 'text/css; charset=utf-8'],
};
const page = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8')
  .replace('</head>', '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="umbrel.css"></head>')
  .replace('<script type="module" src="app.js">', '<script src="bridge.js"></script><script type="module" src="app.js">');
if (!page.includes('bridge.js') || !page.includes('umbrel.css')) throw new Error('index.html changed upstream: could not add the bridge');

async function readJson(req) {
  let n = 0; const parts = [];
  for await (const c of req) { n += c.length; if (n > 1024 * 1024) throw new Error('Request too large'); parts.push(c); }
  return JSON.parse(Buffer.concat(parts).toString('utf8') || '[]');
}
function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const web = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const url = new URL(req.url, 'http://x').pathname;
  try {
    if (url.startsWith('/api/')) {
      const name = url.slice(5);
      // The custom header cannot be sent cross-site without CORS, which this server never grants.
      if (req.method !== 'POST' || req.headers['x-tele2drive'] !== '1') return json(res, 403, { ok: false, error: 'Forbidden' });
      if (!Object.hasOwn(api, name)) return json(res, 404, { ok: false, error: 'Unknown call' });
      try {
        const args = await readJson(req);
        if (!Array.isArray(args)) throw new Error('Bad request');
        return json(res, 200, { ok: true, data: await api[name](...args) });
      } catch (e) {
        const m = explain(e);
        engine.log('Error:', m);
        return json(res, 200, { ok: false, error: m });
      }
    }
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (url === '/healthz') return json(res, 200, { ok: true });
    if (url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      clients.add(res);
      res.on('close', () => clients.delete(res));
      res.write(`event: estado\ndata: ${JSON.stringify(api.estado())}\n\n`);
      return undefined;
    }
    if (url === '/' || url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(page);
    }
    const f = STATIC[url];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': f[1], 'Cache-Control': 'no-cache' });
    return res.end(await fs.promises.readFile(f[0]));
  } catch (e) {
    if (!res.headersSent) res.writeHead(500);
    return res.end();
  }
});

let stopping = false;
async function stop(sig) {
  if (stopping) return;
  stopping = true; wanted = false;
  log(`${sig}: unmounting and saving the index...`);
  for (const r of clients) r.end();
  web.close();
  try { await engine.shutdown(); } catch (e) { log('Shutdown: ' + e.message); }
  process.exit(0);
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
process.on('unhandledRejection', (e) => log('Unhandled: ' + ((e && e.stack) || e)));

log(`--- Tele2Drive for Umbrel, engine v${VERSION}, data=${dataDir}, mount=${mountPoint}`);
web.listen(PORT, '0.0.0.0', () => log(`Web interface on port ${PORT}`));
engine.resume().catch((e) => engine.log('Did not reconnect:', e.message));
