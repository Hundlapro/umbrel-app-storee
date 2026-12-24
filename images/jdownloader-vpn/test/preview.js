'use strict';
// The web interface without a VPN, for looking at it: node test/preview.js
// Works without Docker. "Connecting" succeeds after a few seconds.
const { createServer } = require('../portal/server');
const { publicView } = require('../portal/config');

const vpn = {
  state: 'off', settings: null, ip: null, error: null, log: ['Preview, no real VPN'],
  async connect(s) {
    Object.assign(this, { settings: s, state: 'connecting', ip: null });
    setTimeout(() => Object.assign(this, { state: 'connected', ip: { address: '203.0.113.7', country: 'Sweden', city: 'Malmo' } }), 4000);
  },
  async disconnect({ forget }) { this.state = 'off'; if (forget) this.settings = null; },
  status() { return { state: this.state, ip: this.ip, error: this.error, log: this.log, settings: publicView(this.settings) }; },
};
const locations = {
  mullvad: { wireguard: { Germany: ['Berlin', 'Frankfurt'], Sweden: ['Gothenburg', 'Malmo'] }, free: [] },
  protonvpn: { wireguard: { Netherlands: ['Amsterdam'], Switzerland: ['Zurich'] }, udp: { Netherlands: [] }, tcp: { Netherlands: [] }, free: ['Netherlands'] },
  nordvpn: { wireguard: { Germany: ['Berlin'] }, udp: { Germany: ['Berlin', 'Frankfurt'] }, tcp: { Germany: [] }, free: [] },
  surfshark: { wireguard: { Germany: ['Berlin', 'Frankfurt'] }, udp: { Germany: [] }, tcp: { Germany: [] }, free: [], hosts: ['de-ber.prod.surfshark.com'] },
  cyberghost: { udp: { Germany: [], USA: [] }, tcp: { Germany: [] }, free: [] },
};
createServer({ vpn, locations, trustLocal: true }).listen(8090, '127.0.0.1', () => console.log('http://127.0.0.1:8090'));
