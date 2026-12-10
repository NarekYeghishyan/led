// Mock e-Commerce Gateway (spec v3.5.3) with its own MAC code — checks our requests, answers like the bank.
const http = require('http'), crypto = require('crypto');
const KEY = Buffer.from(process.env.EGW_KEY, 'hex');
const REQ = ['AMOUNT','CURRENCY','ORDER','DESC','MERCH_NAME','MERCH_URL','MERCHANT','TERMINAL','EMAIL','TRTYPE','COUNTRY','MERCH_GMT','TIMESTAMP','NONCE','BACKREF'];
const OP = ['ORDER','AMOUNT','CURRENCY','RRN','INT_REF','TRTYPE','TERMINAL','TIMESTAMP','NONCE'];
const RESP = ['TERMINAL','TRTYPE','ORDER','AMOUNT','CURRENCY','ACTION','RC','APPROVAL','RRN','INT_REF','TIMESTAMP','NONCE'];
const ALT = ['AMOUNT','CURRENCY','ORDER','MERCH_NAME','MERCHANT','TERMINAL','EMAIL','TRTYPE','TIMESTAMP','NONCE','BACKREF','RESULT','RC','RCTEXT','AUTHCODE','RRN','INT_REF'];
const src = (f, keys) => keys.map((k) => (f[k] ? Buffer.byteLength(f[k]) + f[k] : '-')).join('');
const mac = (f, keys) => crypto.createHmac('sha1', KEY).update(src(f, keys)).digest('hex').toUpperCase();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
let mode = 'approve';
const log = [];
http.createServer((req, res) => {
  if (req.url.startsWith('/mode/')) { mode = req.url.slice(6); return res.end(mode); }
  if (req.url === '/log') return res.end(JSON.stringify(log));
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => {
    const f = Object.fromEntries(new URLSearchParams(b));
    const t = f.TRTYPE, auth = t === '0' || t === '1';
    const ok = mac(f, auth ? REQ : OP) === String(f.P_SIGN || '').toUpperCase();
    let minfo = null; try { minfo = f.M_INFO ? JSON.parse(Buffer.from(f.M_INFO, 'base64').toString()) : null; } catch { minfo = 'BAD'; }
    log.push({ t, ok, order: f.ORDER, amount: f.AMOUNT, mode, minfo, ts: f.TIMESTAMP, nonce: f.NONCE, desc: f.DESC });
    const now = new Date().toISOString().replace(/\D/g, '').slice(0, 14), nonce = crypto.randomBytes(8).toString('hex').toUpperCase();
    if (!ok) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(`ACTION=3&RC=30&ORDER=${f.ORDER}`); }
    if (auth) {
      const decline = mode === 'decline';
      const r = { TERMINAL: f.TERMINAL, TRTYPE: t, ORDER: f.ORDER, AMOUNT: mode === 'less' ? (parseFloat(f.AMOUNT) - 100).toFixed(2) : f.AMOUNT,
        CURRENCY: mode === 'numcur' ? '051' : f.CURRENCY, ACTION: decline ? '2' : '0', RC: decline ? '05' : '00', APPROVAL: decline ? '' : '654321',
        RRN: '612345678901', INT_REF: 'IR' + f.ORDER + 'X', TIMESTAMP: now, NONCE: nonce, CARD: '4111111111111111' };
      r.P_SIGN = mode === 'badsig' ? 'DEADBEEF' : mac(r, mode === 'alt' ? ALT : RESP);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(`<html><body onload="document.forms[0].submit()"><form method="POST" action="${esc(f.BACKREF)}">` +
        Object.entries(r).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('') + '</form></body></html>');
    }
    const r = { TERMINAL: f.TERMINAL, TRTYPE: t, ORDER: f.ORDER, AMOUNT: f.AMOUNT, CURRENCY: f.CURRENCY, ACTION: mode === 'opfail' ? '3' : '0',
      RC: mode === 'opfail' ? '96' : '00', APPROVAL: '654321', RRN: f.RRN, INT_REF: f.INT_REF, TIMESTAMP: now, NONCE: nonce };
    r.P_SIGN = mac(r, RESP);
    res.writeHead(200, { 'Content-Type': 'application/x-www-form-urlencoded' });
    res.end(new URLSearchParams(r).toString());
  });
}).listen(3999, '127.0.0.1', () => console.log('mock gateway on 3999'));
