'use strict';
const fs = require('fs');
const firewall = require('./firewall');
const { Vpn } = require('./vpn');
const { createServer } = require('./server');

// Close the network first; if that fails, do not run at all.
try {
  firewall.init();
  firewall.lockdown();
  firewall.guard();
} catch (e) {
  console.error(`Kill switch could not be set up, not starting: ${e.stderr || e.message}`);
  process.exit(1);
}
// Shared by all three containers. Gluetun answers here once it is connected.
fs.writeFileSync('/etc/resolv.conf', 'nameserver 127.0.0.1\n');

const vpn = new Vpn({ dir: '/gluetun', firewall });
const locations = JSON.parse(fs.readFileSync(`${__dirname}/locations.json`, 'utf8'));
createServer({ vpn, locations }).listen(firewall.PORT, '0.0.0.0', () => {
  console.log(`Kill switch active, web interface on port ${firewall.PORT}`);
  vpn.begin();
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => vpn.serial(() => vpn.stop()).finally(() => process.exit(0)));
}
