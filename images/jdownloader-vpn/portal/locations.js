'use strict';
// Build step: node locations.js <dir with provider JSON files> <output file>
// Result: { provider: { wireguard|udp|tcp: { country: [cities] }, free: [countries],
//   hosts: [WireGuard server names, only for Surfshark] } }
const fs = require('fs');
const path = require('path');

function build(servers) {
  const out = {};
  const free = new Set();
  const add = (kind, s) => {
    const cities = ((out[kind] ??= {})[s.country] ??= new Set());
    if (s.city && !s.city.includes(',')) cities.add(s.city);
  };
  for (const s of servers) {
    // Gluetun takes comma separated lists, so a name with a comma cannot be used.
    if (!s.country || s.country.includes(',')) continue;
    if (s.vpn === 'wireguard') add('wireguard', s);
    if (s.vpn === 'openvpn' && s.udp) add('udp', s);
    if (s.vpn === 'openvpn' && s.tcp) add('tcp', s);
    if (s.free) free.add(s.country);
  }
  for (const kind of Object.keys(out)) {
    out[kind] = Object.fromEntries(Object.keys(out[kind]).sort()
      .map((c) => [c, [...out[kind][c]].sort()]));
  }
  out.free = [...free].sort();
  return out;
}

module.exports = { build };

if (require.main === module) {
  const [dir, target] = process.argv.slice(2);
  const result = {};
  for (const file of fs.readdirSync(dir)) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const servers = Array.isArray(data) ? data : data.servers;
    if (!servers?.length) throw new Error(`no servers in ${file}`);
    const provider = path.basename(file, '.json');
    // config.js asks Gluetun for NordVPN's standard servers only.
    const usable = provider === 'nordvpn' ? servers.filter((s) => s.categories?.includes('Standard VPN servers')) : servers;
    result[provider] = build(usable);
    if (provider === 'surfshark') {
      result[provider].hosts = [...new Set(servers.filter((s) => s.vpn === 'wireguard').map((s) => s.hostname))].sort();
    }
  }
  fs.writeFileSync(target, JSON.stringify(result));
}
