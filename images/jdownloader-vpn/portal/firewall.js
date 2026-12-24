'use strict';
// Kill switch around Gluetun's own firewall.
//
// lockdown(): the filter table while Gluetun is not running. Nothing gets out,
//   only this web interface can be reached. Gluetun replaces it while it runs.
// guard(): the mangle table, which Gluetun never touches. It stays in place
//   from the first second on:
//   - JDownloader and Firefox (user 1000) can only use the tunnel, never eth0
//   - Docker's DNS server, which would resolve names outside the VPN, is blocked
//   - from outside, only the web interface accepts connections
const { execFileSync } = require('child_process');

const PORT = 8090;
const APP_UID = 1000;
// Gluetun's mark on encrypted WireGuard packets. The kernel still counts them
// as belonging to the app that sent the content, so they need their own rule.
// Setting a mark takes NET_ADMIN, which JDownloader and Firefox do not have.
const WIREGUARD_MARK = 51820;

const run = (cmd, args, input) => execFileSync(cmd, args, { input, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8' });

// Same order and same test as Gluetun, so both use the same backend.
function pick(family) {
  let last;
  for (const suffix of ['', '-nft', '-legacy']) {
    const cmd = family + suffix;
    const rule = ['OUTPUT', '-o', 'portaltest0', '-j', 'DROP'];
    try {
      run(cmd, ['-A', ...rule]);
      run(cmd, ['-D', ...rule]);
      return cmd;
    } catch (e) { last = e; }
  }
  throw new Error(`${family} is not usable: ${last?.stderr || last?.message}`);
}

let v4;
let v6;

function init() {
  v4 = pick('iptables');
  try { v6 = pick('ip6tables'); } catch { v6 = null; }
}

const LOCKDOWN = `*filter
:INPUT DROP [0:0]
:FORWARD DROP [0:0]
:OUTPUT DROP [0:0]
-A INPUT -i lo -j ACCEPT
-A OUTPUT -o lo -j ACCEPT
-A INPUT -p tcp -m tcp --dport ${PORT} -j ACCEPT
-A OUTPUT -p tcp -m tcp --sport ${PORT} -m conntrack --ctstate ESTABLISHED -j ACCEPT
COMMIT
`;
const LOCKDOWN6 = `*filter
:INPUT DROP [0:0]
:FORWARD DROP [0:0]
:OUTPUT DROP [0:0]
-A INPUT -i lo -j ACCEPT
-A OUTPUT -o lo -j ACCEPT
COMMIT
`;
const guardRules = (dns) => `*mangle
:PREROUTING ACCEPT [0:0]
:OUTPUT ACCEPT [0:0]
-A PREROUTING ! -i lo -p tcp -m tcp --syn ! --dport ${PORT} -j DROP
${dns ? '-A OUTPUT -d 127.0.0.11/32 -j DROP\n' : ''}-A OUTPUT -o lo -j ACCEPT
-A OUTPUT -o tun0 -j ACCEPT
-A OUTPUT -m mark --mark ${WIREGUARD_MARK} -j ACCEPT
-A OUTPUT -m owner --uid-owner ${APP_UID} -j DROP
COMMIT
`;

const restore = (cmd, rules) => run(`${cmd}-restore`, [], rules);

function lockdown() {
  restore(v4, LOCKDOWN);
  if (v6) restore(v6, LOCKDOWN6);
}

function guard() {
  restore(v4, guardRules(true));
  if (v6) restore(v6, guardRules(false));
}

// Empties the filter table but keeps "drop everything", so that Gluetun
// starts from a clean table without a gap.
function handOver() {
  for (const cmd of [v4, v6]) if (cmd) run(cmd, ['--flush']);
}

module.exports = { init, lockdown, guard, handOver, PORT };
