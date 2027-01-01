'use strict';
// Build-time check: upstream's page must not call anything server.js does not answer. A new
// upstream version that adds a call fails the build here instead of breaking in the browser.
const fs = require('fs'), path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const wanted = [...read('../preload.js').matchAll(/call\('(\w+)'\)/g)].map((m) => m[1]);
const table = read('server.js').split('const api = {')[1].split('\n};')[0];
const have = new Set([...table.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]));
const missing = wanted.filter((n) => !have.has(n));
const events = [...read('../preload.js').matchAll(/ipcRenderer\.on\('(\w+)'/g)].map((m) => m[1]).filter((n) => !['estado', 'erro'].includes(n));
if (wanted.length < 20 || missing.length || events.length) {
  console.error(`Upstream's interface changed. Missing calls: ${missing.join(', ') || '-'}; new events: ${events.join(', ') || '-'}; found ${wanted.length} calls.`);
  process.exit(1);
}
console.log(`All ${wanted.length} upstream calls are answered.`);
