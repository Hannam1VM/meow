'use strict';
/**
 * qr-login.js — 从学习通登录页抓二维码，供工具内直接扫码（主进程）
 *
 * 静默策略：优先复用 Edge 里已有的学习通登录页；没有时通过 CDP 在后台新建标签页，
 * 全程不调用 bringToFront，不挤占用户当前页面。
 * 重要：二维码属于它所在的页面（页面会轮询 uuid 登录状态），抓到图后必须让该页面
 * 继续存活直到扫码完成或面板关闭，否则第一次扫码会失败。releaseQrTab() 负责收尾。
 *
 * 登录页实测结构：
 *   <img id="quickCode" src="/createqr?uuid=<uuid>&fid=-1">   270×270 原图
 *   <div class="ewmDisable">二维码已失效 / <a onclick="refrushEwm()">重新获取</a></div>
 *
 * 只读取图片，不填写、不提交任何表单；失效时只调页面自带的 refrushEwm()。
 * 暴露：fetchQr({forceRefresh}) -> Promise<{ok,dataUrl,uuid,src,expired,...}>
 * Agent 归属：auth-agent
 */
const bg = require('../shared/background-page');

const LOGIN_URL = 'https://passport2.chaoxing.com/login';

const READ_STATE = `(() => {
  const img = document.getElementById('quickCode');
  const mask = document.querySelector('.ewmDisable');
  let expired = false;
  if (mask) {
    const cs = getComputedStyle(mask), r = mask.getBoundingClientRect();
    expired = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  }
  const tipEl = document.getElementById('quickCodeMsg');
  return {
    url: location.href,
    src: img && img.src ? img.src : null,
    expired,
    tip: tipEl && tipEl.innerText ? tipEl.innerText.trim() : '',
    loggedIn: !/passport|fanyalogin|\\/login/i.test(location.href),
  };
})()`;

const FETCH_IMG = `(async () => {
  const img = document.getElementById('quickCode');
  if (!img || !img.src) return null;
  try {
    const resp = await fetch(img.src, { cache: 'no-store', credentials: 'include' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : null);
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  } catch (_) { return null; }
})()`;

let authTab = null; // 持久后台标签：二维码所在页面必须保持存活，手机确认才会被页面轮询到

async function tabAlive(cdp, targetId) {
  if (!targetId) return false;
  try {
    const tabs = await bg.getJson('/json/list');
    return tabs.some((p) => p.id === targetId && p.type === 'page');
  } catch (_) { return false; }
}

async function fetchQr(opts) {
  opts = opts || {};
  let cdp = null, tab = null;
  try {
    cdp = await bg.connect();

    // 优先复用已打开的学习通登录页；没有则复用上次静默建的后台页，再没有才新建
    const tabs = await bg.getJson('/json/list');
    const existing = tabs.find((p) => p.type === 'page' && /chaoxing/i.test(p.url || '') && /passport|fanyalogin|\/login/i.test(p.url || ''));
    if (existing) {
      tab = { targetId: existing.id, sessionId: null };
      // 已打开页面用 attach 取得 session
      const a = await cdp.send('Target.attachToTarget', { targetId: existing.id, flatten: true });
      tab.sessionId = a.sessionId;
      await bg.waitFor(cdp, tab, "!!document.getElementById('quickCode')", 8000);
    } else if (authTab && await tabAlive(cdp, authTab.targetId)) {
      tab = authTab;
      const a = await cdp.send('Target.attachToTarget', { targetId: tab.targetId, flatten: true });
      tab.sessionId = a.sessionId;
      await bg.waitFor(cdp, tab, "!!document.getElementById('quickCode')", 8000);
    } else {
      tab = await bg.openBackgroundTab(cdp, LOGIN_URL);
      authTab = tab;
      await bg.waitFor(cdp, tab, "!!document.getElementById('quickCode')", 15000);
    }

    let st = await bg.evaluate(cdp, tab, READ_STATE);
    if (!st) return { ok: false, error: '登录页读取失败' };
    if (!st.src) {
      return {
        ok: false, url: st.url, loggedIn: st.loggedIn,
        error: st.loggedIn ? '当前已登录，无需扫码' : '登录页尚未加载出二维码，请稍候重试',
      };
    }

    // 强制刷新/过期：只调页面自带的刷新函数，不碰账号密码表单
    if (st.expired || opts.forceRefresh) {
      await bg.evaluate(cdp, tab, "try{if(typeof window.refrushEwm==='function')window.refrushEwm();}catch(e){}").catch(() => {});
      await bg.sleep(1500);
      st = await bg.evaluate(cdp, tab, READ_STATE) || st;
      if (!st.src) return { ok: false, url: st.url, error: '刷新后二维码未出现' };
    }

    const dataUrl = await bg.evaluate(cdp, tab, FETCH_IMG, true).catch(() => null);
    if (!dataUrl) return { ok: false, url: st.url, error: '二维码图片读取失败' };

    const uuidMatch = /[?&]uuid=([^&]+)/.exec(st.src);
    return {
      ok: true, dataUrl,
      uuid: uuidMatch ? uuidMatch[1] : '',
      src: st.src, url: st.url,
      expired: st.expired, tip: st.tip, loggedIn: false,
    };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  } finally {
    // 只断开 CDP WebSocket，绝不关闭二维码所在标签（否则首次扫码会失败）
    if (cdp) cdp.close();
  }
}

/** 面板关闭 / 登录完成后释放后台二维码标签，避免残留标签 */
async function releaseQrTab() {
  const t = authTab;
  authTab = null;
  if (!t) return { ok: true, released: false };
  try {
    const cdp = await bg.connect();
    await bg.closeTab(cdp, t);
    cdp.close();
    return { ok: true, released: true };
  } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
}

module.exports = { fetchQr, releaseQrTab };
