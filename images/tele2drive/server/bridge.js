'use strict';
// Stands in for upstream's preload.js: window.api over HTTP and server-sent events.
(() => {
  const listeners = { estado: [], erro: [] };
  const call = async (name, args) => {
    try {
      const r = await fetch('api/' + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tele2Drive': '1' },
        body: JSON.stringify(args),
      });
      return await r.json();
    } catch (e) { return { ok: false, error: 'No connection to the Umbrel app. Reload the page.' }; }
  };
  window.api = new Proxy({
    aoMudarEstado: (fn) => listeners.estado.push(fn),
    aoErro: (fn) => listeners.erro.push(fn),
  }, { get: (t, k) => t[k] || ((...a) => call(String(k), a)) });
  const ev = new EventSource('events');
  for (const k of Object.keys(listeners)) {
    ev.addEventListener(k, (m) => { const d = JSON.parse(m.data); for (const fn of listeners[k]) fn(d); });
  }
})();
