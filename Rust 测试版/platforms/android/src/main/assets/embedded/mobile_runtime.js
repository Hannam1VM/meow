/* MEOW 移动端 WebView 页面运行时（Android / iOS 共用，无 CDP）
 * 在目标学习通页面注入：page_lib.js + mobile_payload_classes.js +
 * mobile_to_markdown.js + 本文件。所有采集逻辑复用原版 page_lib.js。
 */
window.__meowMobile = (function () {
  'use strict';

  function qrState() {
    var img = document.getElementById('quickCode');
    var mask = document.querySelector('.ewmDisable');
    var expired = false;
    if (mask) {
      var cs = getComputedStyle(mask), r = mask.getBoundingClientRect();
      expired = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    }
    var tipEl = document.getElementById('quickCodeMsg');
    return {
      url: location.href,
      src: img && img.src ? img.src : null,
      expired: expired,
      tip: tipEl && tipEl.innerText ? tipEl.innerText.trim() : '',
      loggedIn: !/passport|fanyalogin|\/login/i.test(location.href)
    };
  }

  function qrImage() {
    return (async function () {
      var img = document.getElementById('quickCode');
      if (!img || !img.src) return null;
      var resp = await fetch(img.src, { cache: 'no-store', credentials: 'include' });
      if (!resp.ok) return null;
      var blob = await resp.blob();
      return await new Promise(function (resolve) {
        var fr = new FileReader();
        fr.onload = function () { resolve(typeof fr.result === 'string' ? fr.result : null); };
        fr.onerror = function () { resolve(null); };
        fr.readAsDataURL(blob);
      });
    })();
  }

  function refreshQr() {
    try { if (typeof window.refrushEwm === 'function') window.refrushEwm(); } catch (e) {}
    return true;
  }

  function status() {
    var info = qrState();
    var cookies = document.cookie || '';
    return {
      loggedIn: info.loggedIn && /UID=|p_auth_token=|cx_p_token=/i.test(cookies),
      url: location.href,
      title: document.title || '',
      pageType: window.__meowPageLib ? window.__meowPageLib.detectPageType() : 'unknown',
      cookieCount: cookies ? cookies.split(';').length : 0,
      runtime: 'webview',
      message: info.loggedIn ? '已登录' : '未登录'
    };
  }

  /** 扫描当前页与 iframe 内的含题链接（与原版 scanEmbeddedPayloads 同源正则） */
  function scanPayloads() {
    var out = [];
    var seen = Object.create(null);
    var re = window.__meowPayloadClasses ? window.__meowPayloadClasses.PAYLOAD_URL_RE : null;
    function push(u) {
      if (!u || seen[u]) return;
      seen[u] = true;
      out.push(u);
    }
    function scanDoc(doc, base) {
      var links = doc.querySelectorAll('a[href],iframe[src],frame[src]');
      for (var i = 0; i < links.length; i++) {
        var raw = links[i].getAttribute('href') || links[i].getAttribute('src') || '';
        if (!raw || /^javascript:|^#|^mailto:/i.test(raw)) continue;
        try {
          var abs = new URL(raw, base || location.href).href;
          if (re ? re.test(abs) : /chaoxing\.com/i.test(abs)) push(abs);
        } catch (e) {}
      }
    }
    scanDoc(document, location.href);
    var frames = document.querySelectorAll('iframe,frame');
    for (var i = 0; i < frames.length; i++) {
      try { scanDoc(frames[i].contentDocument, frames[i].src || location.href); } catch (e) {}
    }
    return out;
  }

  /** 合并主框架与同源 iframe 的题目，等价于桌面版 collectAllFrames 的常用路径 */
  function collect() {
    if (!window.__meowPageLib) return null;
    var root = window.__meowPageLib.collect();
    var frames = document.querySelectorAll('iframe,frame');
    for (var i = 0; i < frames.length; i++) {
      try {
        var fw = frames[i].contentWindow;
        if (!fw || !fw.__meowPageLib) continue;
        var sub = fw.__meowPageLib.collect();
        if (!sub || !sub.questions || !sub.questions.length) continue;
        root.questions = root.questions || [];
        for (var j = 0; j < sub.questions.length; j++) {
          var q = sub.questions[j];
          q.index = root.questions.length + 1;
          root.questions.push(q);
        }
        root.count = root.questions.length;
        root.answerCount = (root.answerCount || 0) + (sub.answerCount || 0);
        if (sub.answerSources && sub.answerSources.length) {
          root.answerSources = (root.answerSources || []).concat(sub.answerSources);
        }
      } catch (e) {}
    }
    return root;
  }

  function toMarkdown(result, opts) {
    return window.__meowToMarkdown ? window.__meowToMarkdown(result, opts || {}) : '';
  }

  /** 扫描当前页与同源 iframe 的 @font-face 内嵌 / 远程加密字体，返回 base64 数组供动态解密。 */
  async function fontB64s() {
    const out = [];
    const re = /base64,\s*(AAEAAA[A-Za-z0-9+/=\s]*?)(?:['")]|;|\s*$)/gi;
    async function scanDoc(doc, base) {
      if (!doc) return;
      let all = '';
      doc.querySelectorAll('style').forEach((s) => { all += '\n' + (s.textContent || ''); });
      try {
        for (const sh of doc.styleSheets) {
          let rs; try { rs = sh.cssRules; } catch (_) { continue; }
          for (const ru of rs) { try { all += '\n' + (ru.cssText || ''); } catch (_) {} }
        }
      } catch (_) {}
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(all))) {
        const b64 = m[1].replace(/\s+/g, '');
        if (b64.length > 3000 && !out.includes(b64)) out.push(b64);
      }
      const urls = [];
      for (const block of (all.match(/@font-face\s*\{[^}]*\}/gi) || [])) {
        const u = block.match(/url\(['"]?([^'")]+)['"]?\)/i);
        if (u && !urls.includes(u[1])) urls.push(u[1]);
      }
      for (const u of urls.slice(0, 4)) {
        try {
          const r = await fetch(new URL(u, base || location.href).href, { credentials: 'include' });
          if (!r.ok) continue;
          const buf = await r.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let s = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          }
          const b64 = btoa(s);
          if (b64.length > 3000 && !out.includes(b64)) out.push(b64);
        } catch (_) {}
      }
    }
    await scanDoc(document, location.href);
    const frames = document.querySelectorAll('iframe,frame');
    for (let i = 0; i < frames.length && out.length < 4; i++) {
      try { await scanDoc(frames[i].contentDocument, frames[i].src || location.href); } catch (_) {}
    }
    return out.slice(0, 4);
  }

  function hasLib() { return !!window.__meowPageLib; }

  return {
    qrState: qrState, qrImage: qrImage, refreshQr: refreshQr, status: status,
    scanPayloads: scanPayloads, collect: collect, toMarkdown: toMarkdown,
    fontB64s: fontB64s, hasLib: hasLib
  };
})();
