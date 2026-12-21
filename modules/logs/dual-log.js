/* ============================================================
 * MEOW · 双日志桥接（dual-log.js）
 * 左侧提取日志沿用 index.html 的 log()；右侧监测日志独立渲染。
 * 所有侦测自检/测试运行都写入右侧，提取流程同步写入左侧。
 * 暴露 window.MeowLogs = { extraction, detection, clearDetection }
 * Agent 归属：logs-agent
 * ============================================================ */
(function () {
  'use strict';
  function el(id) { return document.getElementById(id); }
  function T(k, p) { try { return window.__i18n ? window.__i18n.t(k, p) : k; } catch (_) { return k; } }
  function line(msg, level) {
    var box = el('detLog'); if (!box) return;
    var d = document.createElement('div');
    d.className = 'ln' + (level ? ' lv-' + level : '');
    var lang = window.__i18n ? window.__i18n.lang : 'zh-CN';
    var t = new Date().toLocaleTimeString(lang, { hour12: false });
    d.innerHTML = '<span class="t">' + t + '</span>  ' + String(msg).replace(/</g, '&lt;');
    box.appendChild(d);
    while (box.childNodes.length > 600) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }
  function extraction(msg, level) { try { if (window.MeowLog) window.MeowLog(msg, level); } catch (_) {} }
  function clearDetection() { var b = el('detLog'); if (b) b.innerHTML = ''; }
  window.MeowLogs = { extraction: extraction, detection: line, clearDetection: clearDetection };

  // 侦测面板每次自检后把判定结果送进右侧监测日志
  if (window.DetPanel && window.DetPanel.run) {
    var orig = window.DetPanel.run;
    window.DetPanel.run = function () {
      var r = orig.apply(this, arguments);
      try {
        var v = el('detVerdict'), s = el('detScore');
        line(T('log.det.header') + ' ' + (v ? v.textContent : '') + ' · ' + (s ? s.textContent : ''), 'info');
      } catch (_) {}
      return r;
    };
  }
})();
