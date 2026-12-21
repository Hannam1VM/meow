'use strict';
/**
 * background-page.js — 原生 CDP 客户端：在后台静默创建标签页，不抢前台焦点。
 * 二维码抓取/课程发现共用，避免挤占用户正在看的 Edge 页面。
 * Agent 归属：core-agent
 */
const http = require('http');
const crypto = require('crypto');

const CDP_HOST = process.env.CX_CDP || 'http://127.0.0.1:9222';

function getJson(pathName) {
  return new Promise((resolve, reject) => {
    const u = new URL(pathName, CDP_HOST);
    http.get(u, (res) => {
      let s = '';
      res.on('data', (d) => { s += d.toString(); });
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

/* 极简 RFC6455 客户端：Electron 主进程 Node 版本没有全局 WebSocket，
   这里用内置 http/net 完成握手与帧收发，避免为本地 CDP 引入第三方依赖。 */
class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.socket = null;
    this.buffer = Buffer.alloc(0);
  }
  connect() {
    return new Promise((resolve, reject) => {
      const u = new URL(this.wsUrl);
      const key = crypto.randomBytes(16).toString('base64');
      const req = http.request({
        hostname: u.hostname, port: u.port || 80,
        path: (u.pathname || '/') + (u.search || ''),
        headers: {
          Connection: 'Upgrade', Upgrade: 'websocket',
          'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13',
        },
      }, (res) => { res.resume(); reject(new Error('CDP WebSocket 升级失败: HTTP ' + res.statusCode)); });
      req.on('upgrade', (res, socket) => {
        this.socket = socket;
        socket.setNoDelay(true);
        socket.on('data', (chunk) => { this.buffer = Buffer.concat([this.buffer, chunk]); this._drain(); });
        socket.on('error', () => this._failPending(new Error('CDP WebSocket 连接错误')));
        socket.on('close', () => this._failPending(new Error('CDP WebSocket 已关闭')));
        resolve(this);
      });
      req.on('error', (e) => reject(new Error('CDP WebSocket 连接失败: ' + e.message)));
      req.end();
    });
  }
  _failPending(err) {
    for (const p of this.pending.values()) { try { p.reject(err); } catch (_) {} }
    this.pending.clear();
  }
  _drain() {
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0], b1 = this.buffer[1];
      const opcode = b0 & 0x0f, masked = !!(b1 & 0x80);
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buffer.length < 4) return; len = this.buffer.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buffer.length < 10) return; len = Number(this.buffer.readBigUInt64BE(2)); off = 10; }
      const total = off + (masked ? 4 : 0) + len;
      if (this.buffer.length < total) return;
      let payload = Buffer.from(this.buffer.subarray(off + (masked ? 4 : 0), total));
      if (masked) {
        const mask = this.buffer.subarray(off, off + 4);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      this.buffer = this.buffer.subarray(total);
      if (opcode === 1) {
        let m; try { m = JSON.parse(payload.toString('utf8')); } catch (_) { continue; }
        if (m.id && this.pending.has(m.id)) {
          const p = this.pending.get(m.id); this.pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error.message || JSON.stringify(m.error)));
          else p.resolve(m.result);
        }
      } else if (opcode === 9) this._send(payload, 10); // ping -> pong
      else if (opcode === 8) { this.close(); return; }
    }
  }
  _send(payload, opcode) {
    if (!this.socket || this.socket.destroyed) throw new Error('CDP WebSocket 未连接');
    const mask = crypto.randomBytes(4);
    const n = payload.length;
    let header;
    if (n < 126) { header = Buffer.alloc(6); header[1] = 0x80 | n; mask.copy(header, 2); }
    else if (n < 65536) { header = Buffer.alloc(8); header[1] = 0x80 | 126; header.writeUInt16BE(n, 2); mask.copy(header, 4); }
    else { header = Buffer.alloc(14); header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(n), 2); mask.copy(header, 10); }
    header[0] = 0x80 | (opcode || 1);
    const masked = Buffer.allocUnsafe(n);
    for (let i = 0; i < n; i++) masked[i] = payload[i] ^ mask[i % 4];
    this.socket.write(Buffer.concat([header, masked]));
  }
  send(method, params, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params: params || {} };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this._send(Buffer.from(JSON.stringify(payload), 'utf8')); }
      catch (e) { this.pending.delete(id); reject(e); return; }
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(method + ' 超时')); }
      }, 30000);
    });
  }
  close() { try { if (this.socket) this.socket.end(); } catch (_) {} }
}

async function connect() {
  const info = await getJson('/json/version');
  const cdp = new Cdp(info.webSocketDebuggerUrl);
  return await cdp.connect();
}

async function openBackgroundTab(cdp, url) {
  const { targetId } = await cdp.send('Target.createTarget', {
    url: url || 'about:blank', background: true, newWindow: false,
  });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  return { targetId, sessionId };
}

async function evaluate(cdp, tab, expression, awaitPromise) {
  const r = await cdp.send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: !!awaitPromise,
  }, tab.sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || '页面脚本执行失败');
  return r.result && r.result.value;
}

async function waitFor(cdp, tab, expression, timeoutMs) {
  const end = Date.now() + (timeoutMs || 8000);
  while (Date.now() < end) {
    try { if (await evaluate(cdp, tab, expression)) return true; } catch (_) {}
    await new Promise((r) => setTimeout(r, 160));
  }
  return false;
}

async function sleep(ms) { await new Promise((r) => setTimeout(r, ms)); }

async function closeTab(cdp, tab) {
  if (!tab) return;
  try { await cdp.send('Target.closeTarget', { targetId: tab.targetId }); } catch (_) {}
}

module.exports = { CDP_HOST, connect, openBackgroundTab, evaluate, waitFor, sleep, closeTab, getJson };
