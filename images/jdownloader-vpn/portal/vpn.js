'use strict';
// Runs Gluetun as a child process and keeps track of the connection.
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { toEnv, publicView } = require('./config');

const GLUETUN = '/gluetun-entrypoint';
const HINT_AFTER = 45_000;

const HINTS = [
  [/AUTH_FAILED|auth-failure|authentication fail/i, 'Der VPN-Anbieter lehnt Benutzername oder Passwort ab. Es sind eigene OpenVPN-Zugangsdaten nötig, nicht die vom Kundenkonto.'],
  [/no server found/i, 'Für diese Auswahl gibt es keinen Server. Bitte ein anderes Land wählen.'],
  [/\/dev\/net\/tun|TUN device/i, 'Das TUN-Gerät fehlt auf diesem System (/dev/net/tun).'],
  [/TLS Error|TLS key negotiation|certificate verify failed/i, 'Die verschlüsselte Verbindung kam nicht zustande. Bitte Zertifikat und Schlüssel prüfen oder TCP statt UDP versuchen.'],
];

// Removes what Gluetun leaves behind when it crashes or is killed. With its old
// routing rules in place it could not connect again.
function cleanUp() {
  const run = (cmd, ...args) => {
    try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }); } catch { return ''; }
  };
  run('killall', '-9', 'openvpn2.5', 'openvpn2.6');
  run('ip', 'link', 'del', 'tun0');
  for (const family of ['-4', '-6']) {
    for (const line of run('ip', family, 'rule', 'show').split('\n')) {
      const priority = Number.parseInt(line, 10);
      // 0, 32766 and 32767 are the kernel's own rules.
      if (priority > 0 && priority < 32766) run('ip', family, 'rule', 'del', 'pref', String(priority));
    }
    for (const table of ['200', '51820']) run('ip', family, 'route', 'flush', 'table', table);
  }
}

class Vpn {
  constructor({ dir, firewall }) {
    this.file = path.join(dir, 'portal.json');
    this.firewall = firewall;
    this.child = null;
    this.state = 'off'; // off | connecting | connected
    this.since = Date.now();
    this.ip = null;
    this.error = null;
    this.log = [];
    this.retry = null;
    this.delay = 5000;
    this.queue = Promise.resolve();
    this.apiKey = crypto.randomBytes(24).toString('hex');
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.settings = data.settings ?? null;
      this.enabled = Boolean(data.enabled && data.settings);
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(`Saved settings are unreadable: ${e.message}`);
      this.settings = null;
      this.enabled = false;
    }
  }

  begin() {
    if (this.enabled) this.serial(() => this.start());
    setInterval(() => this.poll(), 3000);
  }

  // Start and stop never overlap.
  serial(fn) {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => {});
    return result;
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ enabled: this.enabled, settings: this.settings }), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  connect(settings) {
    return this.serial(async () => {
      await this.stop();
      this.settings = settings;
      this.enabled = true;
      this.save();
      this.log = [];
      this.start();
    });
  }

  disconnect({ forget = false } = {}) {
    return this.serial(async () => {
      this.enabled = false;
      if (forget) this.settings = null;
      this.save();
      await this.stop();
      if (forget) this.log = [];
    });
  }

  setState(state) {
    if (this.state !== state) { this.state = state; this.since = Date.now(); }
  }

  note(line) {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
    if (!clean) return;
    console.log(clean);
    this.log.push(clean);
    if (this.log.length > 200) this.log.shift();
    const hint = HINTS.find(([re]) => re.test(clean));
    if (hint) this.error = hint[1];
  }

  start() {
    clearTimeout(this.retry);
    this.error = null;
    this.ip = null;
    this.setState('connecting');
    this.since = Date.now();
    const env = {
      ...process.env,
      FIREWALL_INPUT_PORTS: String(this.firewall.PORT),
      HTTP_CONTROL_SERVER_ADDRESS: '127.0.0.1:8000',
      HTTP_CONTROL_SERVER_LOG: 'off',
      HTTP_CONTROL_SERVER_AUTH_DEFAULT_ROLE: JSON.stringify({ auth: 'apikey', apikey: this.apiKey }),
      BLOCK_MALICIOUS: 'off',
      ...toEnv(this.settings),
    };
    this.firewall.handOver();
    const child = spawn(GLUETUN, [], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8').on('data', (d) => {
        const lines = (rest + d).split('\n');
        rest = lines.pop();
        lines.forEach((l) => this.note(l));
      });
    }
    child.gone = new Promise((resolve) => {
      child.once('error', (e) => { this.note(`Gluetun could not start: ${e.message}`); resolve(); });
      child.once('exit', (code, signal) => { this.note(`Gluetun ended (${signal ?? code})`); resolve(); });
    }).then(() => {
      // Before anything else: close the network again.
      this.closeNetwork();
      cleanUp();
      this.child = null;
      this.ip = null;
      if (child.wanted) return;
      this.setState('connecting');
      this.error ??= 'Der VPN-Dienst wurde beendet. Er wird gleich neu gestartet.';
      this.retry = setTimeout(() => this.serial(() => {
        if (this.enabled && !this.child) this.start();
      }), this.delay);
      this.delay = Math.min(this.delay * 2, 60_000);
    });
  }

  closeNetwork() {
    try {
      this.firewall.lockdown();
    } catch (e) {
      // Without the kill switch nothing may keep running.
      console.error(`Firewall could not be closed, stopping: ${e.stderr || e.message}`);
      process.exit(1);
    }
  }

  async stop() {
    clearTimeout(this.retry);
    this.delay = 5000;
    const { child } = this;
    if (child) {
      child.wanted = true;
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 12_000);
      await child.gone;
      clearTimeout(timer);
    }
    this.error = null;
    this.ip = null;
    this.setState('off');
  }

  async poll() {
    const { child } = this;
    if (!child || child.wanted || this.polling) return;
    this.polling = true;
    try {
      const get = (url, headers) => fetch(url, { headers, signal: AbortSignal.timeout(2500) });
      const healthy = await get('http://127.0.0.1:9999/').then((r) => r.ok, () => false);
      const info = healthy
        ? await get('http://127.0.0.1:8000/v1/publicip/ip', { 'X-API-Key': this.apiKey })
          .then((r) => (r.ok ? r.json() : null), () => null)
        : null;
      if (this.child !== child || child.wanted) return;
      if (healthy) {
        this.setState('connected');
        this.error = null;
        this.delay = 5000;
        this.ip = info?.public_ip ? { address: info.public_ip, country: info.country, city: info.city } : null;
      } else {
        this.setState('connecting');
        this.ip = null;
        if (!this.error && Date.now() - this.since > HINT_AFTER) {
          this.error = 'Noch keine Verbindung. Meist ist der Schlüssel falsch oder abgelaufen, oder der Server antwortet nicht. Ein anderes Land hilft oft.';
        }
      }
    } finally {
      this.polling = false;
    }
  }

  status() {
    return {
      state: this.state,
      since: this.since,
      ip: this.ip,
      error: this.error,
      settings: publicView(this.settings),
      log: this.log.slice(-60),
    };
  }
}

module.exports = { Vpn };
