'use strict';
/**
 * background-page.js — 原生 CDP 客户端：在后台静默创建标签页，不抢前台焦点。
 * 二维码抓取/课程发现共用，避免挤占用户正在看的 Edge 页面。
 * Agent 归属：core-agent
 */
const http = require('http');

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

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      ws.onopen = () => { this.ws = ws; resolve(this); };
      ws.onerror = (e) => reject(new Error('CDP WebSocket 连接失败'));
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
        if (m.id && this.pending.has(m.id)) {
          const p = this.pending.get(m.id); this.pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error.message || JSON.stringify(m.error)));
          else p.resolve(m.result);
        }
      };
    });
  }
  send(method, params, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params: params || {} };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(method + ' 超时')); }
      }, 30000);
    });
  }
  close() { try { if (this.ws) this.ws.close(); } catch (_) {} }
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
