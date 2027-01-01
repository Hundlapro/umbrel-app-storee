'use strict';
// Replaces the Telegram client by files in /fake. /fake/BLOCK makes uploads fail.
const fs = require('fs'), path = require('path');
const T = require('/app/src/telegram.js');
const D = '/fake/msgs'; fs.mkdirSync(D, { recursive: true });
const next = () => { const f = '/fake/n'; let n = 1; try { n = +fs.readFileSync(f) + 1; } catch {} fs.writeFileSync(f, String(n)); return n; };
T.TelegramStorage = class {
  constructor() { this.previas = null; this.chave = null; this.peer = null; }
  async connect() {} async disconnect() {} async sessaoValida() { return true; }
  sessionString() { return 'fake-session'; }
  async me() { return { name: 'Fake', phone: '0' }; }
  async ensureChannel() { this.peer = {}; return { id: '1', hash: '1', title: 'Tele2Drive', created: !fs.existsSync('/fake/index.json') }; }
  async findLatestIndex(k) { try { const d = JSON.parse(fs.readFileSync('/fake/index.json')); return d.msgId === k ? { igual: true } : d; } catch { return null; } }
  async backupIndex(json) { const msgId = next(); fs.writeFileSync('/fake/index.json', JSON.stringify({ msgId, data: json })); return msgId; }
  novoEnvio() { const c = []; return {
    escrever: async (b) => { if (fs.existsSync('/fake/BLOCK')) throw new Error('offline (test)'); c.push(Buffer.from(b)); },
    concluir: async () => { if (fs.existsSync('/fake/BLOCK')) throw new Error('offline (test)'); const id = next(), d = Buffer.concat(c); fs.writeFileSync(path.join(D, String(id)), d); return { msgId: id, size: d.length }; }, cancelar() {} }; }
  async *readRange(p, s, e) { const d = fs.readFileSync(path.join(D, String(p.msgId))); for (let i = s; i <= e; i += 1 << 19) yield d.subarray(i, Math.min(i + (1 << 19), e + 1)); }
  async deleteMessages(ids) { for (const i of ids) fs.rmSync(path.join(D, String(i)), { force: true }); }
  preaquecer() {} async criarCanal(t) { return { type: 'channel', id: String(next()), hash: '1' }; }
  async renomearCanal() {} async canalExiste() { return true; } async meusCanais() { return []; } async listarConversas() { return []; }
  async mensagensExistem(r, ids) { return ids.map((i) => fs.existsSync(path.join(D, String(i)))); } async *varrerCanal() {} async *varrerMidia() {}
  async encaminhar(a, ids) { return ids.map((i) => { const n = next(); fs.copyFileSync(path.join(D, String(i)), path.join(D, String(n))); return n; }); }
};
