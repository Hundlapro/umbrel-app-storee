'use strict';
// Checks what was entered in the web interface and turns it into the
// environment variables Gluetun is configured with.
const crypto = require('crypto');
const net = require('net');

class InputError extends Error {}
const fail = (message) => { throw new InputError(message); };

const METHODS = {
  mullvad: ['wgfile', 'wgkey'],
  protonvpn: ['wgfile', 'wgkey', 'openvpn'],
  cyberghost: ['openvpn'],
  nordvpn: ['openvpn', 'wgkey'],
  surfshark: ['wgfile', 'wgkey', 'openvpn'],
  custom: ['wgfile'],
};
const NEEDS_ADDRESS = ['mullvad', 'surfshark'];
const SECRETS = ['conf', 'privateKey', 'password', 'cert', 'key'];

function text(value, max = 500) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) fail('Ungültige Eingabe.');
  return value.trim();
}

function line(value) {
  const v = text(value);
  if (/[\0-\x1f\x7f]/.test(v)) fail('Ungültige Zeichen in der Eingabe.');
  return v;
}

function wgKey(value, name) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    fail(`${name} ist kein WireGuard-Schlüssel (44 Zeichen, endet mit „=“).`);
  }
  return value;
}

function ipv4Addresses(value) {
  const list = value.split(',').map((a) => a.trim()).filter(Boolean)
    .map((a) => (a.includes('/') ? a : `${a}/${net.isIPv4(a) ? 32 : 128}`))
    .filter((a) => {
      const [ip, bits] = a.split('/');
      if (!net.isIP(ip) || !/^\d+$/.test(bits)) fail(`„${a}“ ist keine gültige Adresse.`);
      return net.isIPv4(ip) && Number(bits) <= 32;
    });
  if (!list.length) fail('Es fehlt eine IPv4-Adresse, z. B. 10.64.0.2/32.');
  return list.join(',');
}

// Surfshark's files name the server instead of its address (names: true). That
// is fine there, because Gluetun's server list knows the address.
function parseWireguard(conf, { names = false } = {}) {
  const sections = { interface: {}, peer: {} };
  let current = null;
  let peers = 0;
  for (const raw of conf.split(/\r?\n/)) {
    const l = raw.replace(/[#;].*$/, '').trim();
    if (!l) continue;
    const head = /^\[(\w+)\]$/.exec(l);
    if (head) {
      const name = head[1].toLowerCase();
      if (name === 'peer') peers += 1;
      // Only the first peer counts.
      current = name === 'peer' && peers > 1 ? null : sections[name] ?? null;
      continue;
    }
    const at = l.indexOf('=');
    if (at < 1 || !current) continue;
    const k = l.slice(0, at).trim().toLowerCase();
    const v = l.slice(at + 1).trim();
    current[k] = current[k] ? `${current[k]},${v}` : v;
  }
  const { interface: i, peer: p } = sections;
  if (!i.privatekey || !p.publickey || !p.endpoint) {
    fail('Das ist keine vollständige WireGuard-Datei (PrivateKey, PublicKey und Endpoint werden gebraucht).');
  }
  const endpoint = /^([\w.-]+):(\d{1,5})$/.exec(p.endpoint);
  if (!endpoint || !(names || net.isIPv4(endpoint[1])) || Number(endpoint[2]) < 1 || Number(endpoint[2]) > 65535) {
    fail('Der Endpoint muss eine IPv4-Adresse mit Port sein. Servernamen und IPv6 gehen hier nicht, weil sie vor dem VPN aufgelöst werden müssten.');
  }
  return {
    privateKey: wgKey(i.privatekey, 'PrivateKey'),
    addresses: ipv4Addresses(i.address ?? ''),
    publicKey: wgKey(p.publickey, 'PublicKey'),
    presharedKey: p.presharedkey ? wgKey(p.presharedkey, 'PresharedKey') : '',
    host: endpoint[1].toLowerCase(),
    port: endpoint[2],
  };
}

function clientCertificate(certPem, keyPem) {
  let cert;
  let key;
  try { cert = new crypto.X509Certificate(certPem); } catch { fail('client.crt fehlt oder ist kein gültiges Zertifikat.'); }
  try { key = crypto.createPrivateKey(keyPem); } catch { fail('client.key fehlt oder ist kein gültiger Schlüssel.'); }
  if (!cert.checkPrivateKey(key)) fail('client.crt und client.key gehören nicht zusammen.');
  return {
    cert: cert.raw.toString('base64'),
    // Gluetun writes the key as "BEGIN PRIVATE KEY", so always hand it PKCS#8.
    key: key.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  };
}

// Turns form input into the settings that are saved. Empty secrets are taken
// from the saved settings when provider and method stay the same, so that only
// the country can be changed.
function normalize(input, saved, locations) {
  if (!input || typeof input !== 'object') fail('Ungültige Eingabe.');
  const { provider, method } = input;
  if (!Object.hasOwn(METHODS, provider) || !METHODS[provider].includes(method)) {
    fail('Dieser Anbieter oder diese Anmeldeart wird nicht unterstützt.');
  }
  const same = saved?.provider === provider && saved?.method === method;
  const s = { provider, method };
  const secret = (name, max) => text(input[name], max) || (same && saved[name]) || '';

  if (method === 'wgfile') {
    s.conf = secret('conf', 20000);
    if (!s.conf) fail('Bitte eine WireGuard-Datei auswählen oder ihren Inhalt einfügen.');
    const wg = parseWireguard(s.conf, { names: provider === 'surfshark' });
    if (provider === 'surfshark' && !input.country) {
      if (!locations.surfshark.hosts.includes(wg.host)) fail('Den Server aus der Datei kenne ich nicht. Bitte wähle unten ein Land.');
      s.hostname = wg.host;
    }
  } else if (method === 'wgkey') {
    s.privateKey = wgKey(secret('privateKey') || fail('Bitte den privaten Schlüssel eingeben.'), 'Der private Schlüssel');
    s.address = line(input.address);
    if (NEEDS_ADDRESS.includes(provider) && !s.address) fail('Dieser Anbieter braucht zum Schlüssel auch die Adresse (Zeile „Address“ in der Datei).');
    if (s.address) s.address = ipv4Addresses(s.address);
  } else {
    s.username = line(input.username) || (same && saved.username) || fail('Bitte den Benutzernamen eingeben.');
    s.password = line(secret('password')) || fail('Bitte das Passwort eingeben.');
    s.protocol = input.protocol === 'tcp' ? 'tcp' : 'udp';
    if (provider === 'cyberghost') {
      s.cert = secret('cert', 20000);
      s.key = secret('key', 20000);
      if (!s.cert || !s.key) fail('Bitte die ZIP-Datei von CyberGhost auswählen (oder client.crt und client.key).');
      clientCertificate(s.cert, s.key);
    }
  }

  s.free = provider === 'protonvpn' && method !== 'wgfile' && input.free === true;
  s.country = line(input.country);
  s.city = s.free ? '' : line(input.city);
  if (provider === 'custom') { s.country = ''; s.city = ''; }
  if (s.country) {
    const kind = method === 'openvpn' ? s.protocol : 'wireguard';
    const countries = locations[provider]?.[kind] ?? {};
    if (!Object.hasOwn(countries, s.country)) fail('Für dieses Land gibt es keinen passenden Server.');
    if (s.free && !locations[provider].free.includes(s.country)) fail('In diesem Land gibt es keine kostenlosen Proton-Server.');
    if (s.city && !countries[s.country].includes(s.city)) fail('Für diese Stadt gibt es keinen passenden Server.');
  } else {
    s.city = '';
  }
  return s;
}

function toEnv(s) {
  const env = {};
  // A file without a chosen country connects to exactly the server in it.
  const ownServer = s.method === 'wgfile' && !s.country && !s.hostname;
  env.VPN_SERVICE_PROVIDER = ownServer ? 'custom' : s.provider;
  env.VPN_TYPE = s.method === 'openvpn' ? 'openvpn' : 'wireguard';
  if (s.method === 'wgfile') {
    const wg = parseWireguard(s.conf, { names: !ownServer });
    env.WIREGUARD_PRIVATE_KEY = wg.privateKey;
    env.WIREGUARD_ADDRESSES = wg.addresses;
    if (ownServer) {
      env.WIREGUARD_PUBLIC_KEY = wg.publicKey;
      env.WIREGUARD_PRESHARED_KEY = wg.presharedKey;
      env.WIREGUARD_ENDPOINT_IP = wg.host;
      env.WIREGUARD_ENDPOINT_PORT = wg.port;
    }
  } else if (s.method === 'wgkey') {
    env.WIREGUARD_PRIVATE_KEY = s.privateKey;
    if (s.address) env.WIREGUARD_ADDRESSES = s.address;
  } else {
    env.OPENVPN_USER = s.username;
    env.OPENVPN_PASSWORD = s.password;
    env.OPENVPN_PROTOCOL = s.protocol;
    if (s.provider === 'cyberghost') {
      const { cert, key } = clientCertificate(s.cert, s.key);
      env.OPENVPN_CERT = cert;
      env.OPENVPN_KEY = key;
    }
  }
  if (s.country) env.SERVER_COUNTRIES = s.country;
  if (s.city) env.SERVER_CITIES = s.city;
  if (s.hostname) env.SERVER_HOSTNAMES = s.hostname;
  // Leaves out servers that need an extra subscription, such as dedicated IP.
  if (s.provider === 'nordvpn') env.SERVER_CATEGORIES = 'Standard VPN servers';
  if (s.free) env.FREE_ONLY = 'on';
  // Proton's server list can only be refreshed with the account password.
  if (!ownServer && s.provider !== 'protonvpn') {
    env.UPDATER_PERIOD = '24h';
    env.UPDATER_VPN_SERVICE_PROVIDERS = s.provider;
  }
  return env;
}

// What the web interface may see: everything except the secrets.
function publicView(s) {
  if (!s) return null;
  return Object.fromEntries(Object.entries(s).filter(([k]) => !SECRETS.includes(k)));
}

module.exports = { InputError, normalize, toEnv, publicView, parseWireguard };
