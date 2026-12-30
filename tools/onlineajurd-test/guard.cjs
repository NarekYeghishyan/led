// Loaded in front of the LED API in tests (led-server.mjs): no request leaves this computer. Telegram is played here: messages go to TG_FILE,
// and while the file TG_FILE + '.down' exists it answers with an error.
const fs = require('fs'), real = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const url = new URL(String(u && u.url ? u.url : u));
  if (url.hostname === '127.0.0.1') return real(u, o);
  if (url.hostname === 'api.telegram.org') {
    if (fs.existsSync(process.env.TG_FILE + '.down')) return new Response(JSON.stringify({ ok: false, description: 'test: Telegram is down' }), { status: 502 });
    fs.appendFileSync(process.env.TG_FILE, JSON.stringify({ method: url.pathname.split('/').pop(), ...JSON.parse((o && o.body) || '{}') }) + '\n');
    return new Response(JSON.stringify({ ok: true, result: { message_id: Date.now() % 1e9 } }), { status: 200 });
  }
  fs.appendFileSync(process.env.TG_FILE + '.blocked', url.hostname + url.pathname + '\n');
  throw new TypeError('blocked in tests: ' + url.hostname);
};
