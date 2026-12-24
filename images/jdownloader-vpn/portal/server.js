'use strict';
// Web interface, its API, and the way to the JDownloader and Firefox screens.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { InputError, normalize } = require('./config');

const APPS = {
  jd: { name: 'JDownloader', port: 5800, strip: true },
  firefox: { name: 'Firefox', port: 3000, strip: false },
};

const plainIp = (a = '') => a.replace(/^::ffff:/, '');

// Firefox and JDownloader share this network. A website opened in that
// Firefox must not be able to operate this interface.
function fromInside(req) {
  const ip = plainIp(req.socket.remoteAddress);
  if (ip === '::1' || ip.startsWith('127.')) return true;
  return Object.values(os.networkInterfaces()).flat().some((i) => i.address === ip);
}

function target(url) {
  const m = /^\/(jd|firefox)(\/.*)$/.exec(url);
  if (!m) return null;
  const app = APPS[m[1]];
  return { ...app, path: app.strip ? m[2] : url };
}

function waitingPage(name, connected) {
  const why = name === 'JDownloader' && !connected
    ? 'JDownloader startet, sobald das VPN verbunden ist.'
    : `${name} startet gerade. Das kann beim ersten Mal ein paar Minuten dauern.`;
  return `<!doctype html><html lang="de"><meta charset="utf-8"><meta http-equiv="refresh" content="4">
<meta name="color-scheme" content="light dark"><title>${name}</title>
<style>body{font:17px/1.5 system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;padding:0 24px;box-sizing:border-box;text-align:center}</style><p>${why}</p>`;
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 200_000) throw new InputError('Die Datei ist zu groß.');
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { throw new InputError('Ungültige Eingabe.'); }
}

function createServer({ vpn, locations, trustLocal = false }) {
  const page = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
  const inside = (req) => !trustLocal && fromInside(req);

  const send = (res, code, body, type = 'application/json') => {
    res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };

  const proxy = (req, res, t) => {
    const up = http.request({ host: '127.0.0.1', port: t.port, method: req.method, path: t.path, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => {
      if (res.headersSent) return res.destroy();
      return send(res, 503, waitingPage(t.name, vpn.state === 'connected'), 'text/html');
    });
    res.on('close', () => up.destroy());
    req.pipe(up);
  };

  const server = http.createServer(async (req, res) => {
    const url = req.url.split('?')[0];
    try {
      if (url === '/alive') return send(res, 200, { ok: true });
      if (url === '/connected') return send(res, vpn.state === 'connected' ? 200 : 503, {});
      if (inside(req)) return send(res, 403, { error: 'Von hier aus nicht erlaubt.' });

      const t = target(req.url);
      if (t) return proxy(req, res, t);
      if (url === '/jd' || url === '/firefox') { res.writeHead(302, { location: `${url}/` }); return res.end(); }
      if (req.method === 'GET') {
        if (url === '/') {
          res.setHeader('content-security-policy', "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'");
          return send(res, 200, page, 'text/html');
        }
        if (url === '/api/status') return send(res, 200, vpn.status());
        if (url === '/api/locations') return send(res, 200, locations);
      }
      if (req.method === 'POST' && url.startsWith('/api/')) {
        // Other websites cannot send this header without permission.
        if (req.headers['x-portal'] !== '1') return send(res, 403, { error: 'Anfrage abgelehnt.' });
        const body = await readJson(req);
        if (url === '/api/connect') {
          const settings = body.reuse && vpn.settings ? vpn.settings : normalize(body, vpn.settings, locations);
          await vpn.connect(settings);
          return send(res, 200, vpn.status());
        }
        if (url === '/api/disconnect') {
          await vpn.disconnect({ forget: body.forget === true });
          return send(res, 200, vpn.status());
        }
      }
      return send(res, 404, { error: 'Nicht gefunden.' });
    } catch (e) {
      if (e instanceof InputError) return send(res, 400, { error: e.message });
      console.error(e);
      if (!res.headersSent) return send(res, 500, { error: 'Interner Fehler. Mehr dazu im Protokoll der App.' });
      return res.destroy();
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const t = target(req.url);
    socket.on('error', () => {});
    if (!t || inside(req)) return socket.destroy();
    const up = http.request({ host: '127.0.0.1', port: t.port, method: 'GET', path: t.path, headers: req.headers });
    up.on('upgrade', (r, upSocket, upHead) => {
      const lines = [`HTTP/1.1 101 ${r.statusMessage}`];
      for (let i = 0; i < r.rawHeaders.length; i += 2) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}`);
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (upHead.length) socket.write(upHead);
      if (head.length) upSocket.write(head);
      for (const s of [socket, upSocket]) { s.setTimeout(0); s.setNoDelay(true); }
      upSocket.on('error', () => socket.destroy());
      upSocket.on('close', () => socket.destroy());
      socket.on('close', () => upSocket.destroy());
      upSocket.pipe(socket).pipe(upSocket);
    });
    up.on('response', () => socket.destroy());
    up.on('error', () => socket.destroy());
    return up.end();
  });

  server.requestTimeout = 0; // uploads into Firefox may take long
  return server;
}

module.exports = { createServer };
