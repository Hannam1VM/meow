/* MEOW 回归验证：登录态可写路径 / 旧路径迁移 / 首次扫码后台标签存活
 * 纯 Node 运行：node tests/verify-auth-qr.js
 */
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const result = { ok: false, errors: [], checks: {} };
function check(name, cond, detail) {
  result.checks[name] = { ok: !!cond, detail: detail == null ? null : String(detail).slice(0, 300) };
  if (!cond) result.errors.push(name + (detail ? ': ' + detail : ''));
}

/* ---- 极简 CDP 桩：复现真实登录页 #quickCode 与二维码轮询 ---- */
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
let targets = [];
let closedTargets = 0;
let seq = 0;
const server = http.createServer((req, res) => {
  if (req.url === '/json/version') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}/devtools/browser/mock` }));
    return;
  }
  if (req.url === '/json/list') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(targets));
    return;
  }
  res.writeHead(404); res.end();
});
server.on('upgrade', (req, socket) => {
  const accept = crypto.createHash('sha1').update(String(req.headers['sec-websocket-key']) + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  let buf = Buffer.alloc(0);
  function send(obj) {
    const payload = Buffer.from(JSON.stringify(obj));
    const mask = crypto.randomBytes(4);
    const n = payload.length;
    let head;
    if (n < 126) { head = Buffer.alloc(6); head[1] = 0x80 | n; mask.copy(head, 2); }
    else if (n < 65536) { head = Buffer.alloc(8); head[1] = 0x80 | 126; head.writeUInt16BE(n, 2); mask.copy(head, 4); }
    else { head = Buffer.alloc(14); head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(n), 2); mask.copy(head, 10); }
    head[0] = 0x81;
    const masked = Buffer.allocUnsafe(n);
    for (let i = 0; i < n; i++) masked[i] = payload[i] ^ mask[i % 4];
    socket.write(Buffer.concat([head, masked]));
  }
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 6) {
      const len0 = buf[1] & 0x7f;
      let len = len0, off = 2;
      if (len0 === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len0 === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const total = off + 4 + len;
      if (buf.length < total) return;
      const payload = Buffer.from(buf.subarray(off + 4, total));
      const mask = buf.subarray(off, off + 4);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      buf = buf.subarray(total);
      let msg; try { msg = JSON.parse(payload.toString('utf8')); } catch (_) { continue; }
      const p = msg.params || {};
      let res = {};
      if (msg.method === 'Target.createTarget') {
        const id = 't' + (++seq);
        targets.push({ id, type: 'page', url: p.url || 'about:blank', title: 'login' });
        res = { targetId: id };
      } else if (msg.method === 'Target.attachToTarget') {
        res = { sessionId: 'sess-' + p.targetId };
      } else if (msg.method === 'Target.closeTarget') {
        closedTargets++;
        targets = targets.filter((t) => t.id !== p.targetId);
        res = { success: true };
      } else if (msg.method === 'Runtime.evaluate') {
        const e = String(p.expression || '');
        if (/fetch\(img\.src/.test(e)) res = { result: { value: 'data:image/png;base64,iVBORw0KGgo=' } };
        else if (/returnByValue|quickCode/.test(e) && /url: location\.href/.test(e)) {
          res = { result: { value: {
            url: 'https://passport2.chaoxing.com/login',
            src: 'https://passport2.chaoxing.com/createqr?uuid=abc123&fid=-1',
            expired: false, tip: '', loggedIn: false,
          } } };
        } else res = { result: { value: true } };
      }
      send({ id: msg.id, result: res });
    }
  });
});

async function main() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.CX_CDP = `http://127.0.0.1:${server.address().port}`;

  const core = require('../core.js');
  const qrLogin = require('../modules/auth/qr-login');

  // 1) 登录态写进 userData，不落 asar
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-auth-'));
  const legacy = path.join(tmp, 'legacy.cx-auth.json');
  const target = path.join(tmp, 'userData', '.cx-auth.json');
  const auth = { cookies: [{ name: 'UID', value: '123', domain: '.chaoxing.com' }] };
  fs.writeFileSync(legacy, JSON.stringify(auth));
  core.setAuthFile(target);
  const m = core.migrateLegacyAuth([legacy]);
  check('auth-migrates-to-writable', m.ok && m.migrated && fs.existsSync(target) && core.authFile() === target, JSON.stringify(m));
  check('auth-migrated-content', JSON.parse(fs.readFileSync(target, 'utf8')).cookies[0].value === '123');

  // 2) 即使被错误注入 asar 路径，也能自动纠偏到 userData
  core.setAuthFile('D:/meow/resources/app.asar/.cx-auth.json');
  const m2 = core.migrateLegacyAuth([legacy]);
  check('auth-asar-path-corrected', m2.ok && !/app\.asar/i.test(core.authFile()), core.authFile());
  core.setAuthFile(target);

  // 3) 首次扫码：二维码后台标签必须存活，二次抓码复用同一标签，面板关闭才释放
  const r1 = await qrLogin.fetchQr({});
  const r2 = await qrLogin.fetchQr({});
  check('qr-first-fetch', r1.ok && /^data:image\//.test(r1.dataUrl) && r1.uuid === 'abc123', JSON.stringify(r1));
  check('qr-tab-alive-after-fetch', closedTargets === 0 && targets.length === 1, `closed=${closedTargets}, targets=${targets.length}`);
  check('qr-tab-reused', r2.ok && targets.length === 1 && r2.uuid === r1.uuid, JSON.stringify(r2));
  const rel = await qrLogin.releaseQrTab();
  check('qr-release-on-close', rel.ok && rel.released && closedTargets === 1, JSON.stringify(rel));

  result.ok = result.errors.length === 0;
  console.log(JSON.stringify(result, null, 2));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  server.close();
  process.exit(result.ok ? 0 : 1);
}
main().catch((e) => { result.errors.push('fatal: ' + (e.stack || e)); console.log(JSON.stringify(result, null, 2)); server.close(); process.exit(1); });
