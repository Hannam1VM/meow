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
  // 时间统一用本地 24 小时制数字，避免 toLocaleTimeString(lang) 在韩语/日语下出现「21시 48분」等残留
  function clock() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function detBoxes() {
    var list = [], main = el('detLog');
    if (main) list.push(main);
    var f = document.querySelectorAll('.float-win[data-pane="detlog"] #detLog');
    for (var i = 0; i < f.length; i++) list.push(f[i]);
    return list;
  }
  function line(msg, level) {
    var boxes = detBoxes(); if (!boxes.length) return;
    var d = document.createElement('div');
    d.className = 'ln' + (level ? ' lv-' + level : '');
    d.innerHTML = '<span class="t">' + clock() + '</span>  ' + String(msg).replace(/</g, '&lt;');
    boxes.forEach(function (box) {
      box.appendChild(d.cloneNode(true));
      while (box.childNodes.length > 600) box.removeChild(box.firstChild);
      box.scrollTop = box.scrollHeight;
    });
  }
  function extraction(msg, level) { try { if (window.MeowLog) window.MeowLog(msg, level); } catch (_) {} }
  function clearDetection() { detBoxes().forEach(function (b) { b.innerHTML = ''; }); }
  // 语言切换时清掉旧语言历史，避免简中界面里残留上一种语言的日志
  function resetDetection() { clearDetection(); }
  window.MeowLogs = { extraction: extraction, detection: line, clearDetection: clearDetection, resetDetection: resetDetection };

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
