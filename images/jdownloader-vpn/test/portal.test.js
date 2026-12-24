'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { normalize, toEnv, publicView, parseWireguard } = require('../portal/config');
const { createServer } = require('../portal/server');
const { build } = require('../portal/locations');

const key = () => crypto.randomBytes(32).toString('base64');
const PRIV = key();
const PUB = key();
const conf = (endpoint = '1.2.3.4:51820') => `# Mullvad
[Interface]
PrivateKey = ${PRIV}
Address = 10.64.1.2/32,fc00:bbbb::1/128
DNS = 10.64.0.1

[Peer]
PublicKey = ${PUB}
AllowedIPs = 0.0.0.0/0,::0/0
Endpoint = ${endpoint}
`;
const LOC = {
  mullvad: { wireguard: { Sweden: ['Gothenburg', 'Malmo'] }, free: [] },
  protonvpn: { wireguard: { Netherlands: ['Amsterdam'], Iceland: [] }, udp: { Netherlands: [] }, tcp: {}, free: ['Netherlands'] },
  nordvpn: { wireguard: { Germany: ['Berlin'] }, udp: { Germany: ['Berlin'] }, tcp: { Germany: [] }, free: [] },
  surfshark: { wireguard: { Germany: ['Berlin'] }, udp: { Germany: [] }, tcp: {}, free: [], hosts: ['de-ber.prod.surfshark.com'] },
  cyberghost: { udp: { Germany: [] }, tcp: { Germany: [] }, free: [] },
};
const env = (input, saved) => toEnv(normalize(input, saved, LOC));

test('WireGuard file connects to the server in the file', () => {
  const e = env({ provider: 'mullvad', method: 'wgfile', conf: conf() });
  assert.deepEqual(e, {
    VPN_SERVICE_PROVIDER: 'custom', VPN_TYPE: 'wireguard', WIREGUARD_PRIVATE_KEY: PRIV,
    WIREGUARD_ADDRESSES: '10.64.1.2/32', WIREGUARD_PUBLIC_KEY: PUB, WIREGUARD_PRESHARED_KEY: '',
    WIREGUARD_ENDPOINT_IP: '1.2.3.4', WIREGUARD_ENDPOINT_PORT: '51820',
  });
});

test('WireGuard file with a chosen country uses the provider list', () => {
  const e = env({ provider: 'mullvad', method: 'wgfile', conf: conf(), country: 'Sweden', city: 'Malmo' });
  assert.equal(e.VPN_SERVICE_PROVIDER, 'mullvad');
  assert.equal(e.SERVER_CITIES, 'Malmo');
  assert.equal(e.WIREGUARD_ENDPOINT_IP, undefined);
});

test('bad WireGuard input is refused', () => {
  assert.throws(() => parseWireguard(conf('se1.example.com:51820')), /IPv4/);
  assert.throws(() => parseWireguard('hello'), /vollständige/);
  assert.throws(() => env({ provider: 'mullvad', method: 'wgkey', privateKey: 'x', address: '10.0.0.1' }), /WireGuard-Schlüssel/);
  assert.throws(() => env({ provider: 'mullvad', method: 'wgkey', privateKey: PRIV }), /Adresse/);
  assert.throws(() => env({ provider: 'cyberghost', method: 'wgfile', conf: conf() }), /nicht unterstützt/);
  assert.throws(() => env({ provider: '__proto__', method: 'wgfile' }), /nicht unterstützt/);
});

test('Proton: key, free servers, OpenVPN', () => {
  const e = env({ provider: 'protonvpn', method: 'wgkey', privateKey: PRIV, free: true, country: 'Netherlands' });
  assert.equal(e.FREE_ONLY, 'on');
  assert.equal(e.UPDATER_PERIOD, undefined);
  assert.throws(() => env({ provider: 'protonvpn', method: 'wgkey', privateKey: PRIV, free: true, country: 'Iceland' }), /kostenlosen/);
  const o = env({ provider: 'protonvpn', method: 'openvpn', username: 'u+f1', password: 'p w' });
  assert.equal(o.OPENVPN_USER, 'u+f1');
  assert.equal(o.OPENVPN_PASSWORD, 'p w');
});

test('secrets stay when only the country changes, and are never shown', () => {
  const saved = normalize({ provider: 'mullvad', method: 'wgkey', privateKey: PRIV, address: '10.64.1.2/32' }, null, LOC);
  const next = normalize({ provider: 'mullvad', method: 'wgkey', address: '10.64.1.2/32', country: 'Sweden' }, saved, LOC);
  assert.equal(next.privateKey, PRIV);
  assert.ok(!JSON.stringify(publicView(next)).includes(PRIV));
  assert.throws(() => normalize({ provider: 'protonvpn', method: 'wgkey' }, saved, LOC), /Schlüssel/);
});

test('CyberGhost needs a matching certificate and key', { skip: !process.env.TEST_CERTS && 'needs TEST_CERTS' }, () => {
  const fs = require('node:fs');
  const read = (f) => fs.readFileSync(`${process.env.TEST_CERTS}/${f}`, 'utf8');
  const base = { provider: 'cyberghost', method: 'openvpn', username: 'u', password: 'p', country: 'Germany' };
  // client.key is an old style "RSA PRIVATE KEY"; Gluetun must get PKCS#8.
  assert.match(read('client.key'), /BEGIN RSA PRIVATE KEY/);
  const e = env({ ...base, cert: read('client.crt'), key: read('client.key') });
  crypto.createPrivateKey({ key: Buffer.from(e.OPENVPN_KEY, 'base64'), format: 'der', type: 'pkcs8' });
  assert.equal(e.UPDATER_VPN_SERVICE_PROVIDERS, 'cyberghost');
  assert.throws(() => env({ ...base, cert: read('ca.crt'), key: read('client.key') }), /nicht zusammen/);
  assert.throws(() => env(base), /ZIP/);
});

test('NordVPN: service credentials or key, standard servers only', () => {
  const e = env({ provider: 'nordvpn', method: 'openvpn', username: 'u', password: 'p', country: 'Germany', city: 'Berlin' });
  assert.equal(e.VPN_SERVICE_PROVIDER, 'nordvpn');
  assert.equal(e.SERVER_CATEGORIES, 'Standard VPN servers');
  assert.equal(e.UPDATER_VPN_SERVICE_PROVIDERS, 'nordvpn');
  assert.equal(env({ provider: 'nordvpn', method: 'wgkey', privateKey: PRIV }).WIREGUARD_PRIVATE_KEY, PRIV);
  assert.throws(() => env({ provider: 'nordvpn', method: 'wgfile', conf: conf() }), /nicht unterstützt/);
});

test('Surfshark: the file names the server', () => {
  const file = { provider: 'surfshark', method: 'wgfile', conf: conf('de-ber.prod.surfshark.com:51820') };
  const e = env(file);
  assert.equal(e.VPN_SERVICE_PROVIDER, 'surfshark');
  assert.equal(e.SERVER_HOSTNAMES, 'de-ber.prod.surfshark.com');
  assert.equal(e.WIREGUARD_ADDRESSES, '10.64.1.2/32');
  assert.equal(e.WIREGUARD_ENDPOINT_IP, undefined);
  const c = env({ ...file, country: 'Germany' });
  assert.equal(c.SERVER_COUNTRIES, 'Germany');
  assert.equal(c.SERVER_HOSTNAMES, undefined);
  assert.throws(() => env({ ...file, conf: conf('x.example.com:51820') }), /wähle unten ein Land/);
  assert.throws(() => env({ provider: 'surfshark', method: 'wgkey', privateKey: PRIV }), /Adresse/);
  // Other providers still need an address, a name could not be looked up.
  assert.throws(() => env({ ...file, provider: 'custom' }), /IPv4/);
});

test('locations are grouped by protocol', () => {
  const l = build([
    { vpn: 'wireguard', country: 'B', city: 'x' }, { vpn: 'openvpn', country: 'A', udp: true, tcp: true, free: true },
  ]);
  assert.deepEqual(l, { wireguard: { B: ['x'] }, udp: { A: [] }, tcp: { A: [] }, free: ['A'] });
});

test('the interface is closed to JDownloader and Firefox, and to other websites', async (t) => {
  const vpn = { state: 'off', status: () => ({ state: 'off' }), disconnect: async () => {} };
  const listen = async (options) => {
    const s = createServer({ vpn, locations: LOC, ...options });
    await new Promise((r) => { s.listen(0, '127.0.0.1', r); });
    t.after(() => s.close());
    return `http://127.0.0.1:${s.address().port}`;
  };
  const inside = await listen({});
  for (const p of ['/', '/api/status', '/jd/', '/firefox/']) assert.equal((await fetch(inside + p)).status, 403, p);
  assert.equal((await fetch(`${inside}/alive`)).status, 200);
  assert.equal((await fetch(`${inside}/connected`)).status, 503);

  const outside = await listen({ trustLocal: true });
  assert.equal((await fetch(`${outside}/api/status`)).status, 200);
  assert.equal((await fetch(`${outside}/api/disconnect`, { method: 'POST', body: '{}' })).status, 403);
  const bad = await fetch(`${outside}/api/connect`, { method: 'POST', headers: { 'x-portal': '1' }, body: '{"provider":"mullvad","method":"wgfile"}' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /WireGuard-Datei/);
});
