/* ============================================================
 * MEOW · 字体加密调试 + 问题反馈面板（debug-panel.js）
 * 不联网：反馈只写入本机 bin/feedback.json。
 * 暴露 window.DebugPanel = { init, open, close }
 * Agent 归属：debug-agent
 * ============================================================ */
(function () {
  'use strict';
  var overlay, tabBtns, bodies;
  function el(id) { return document.getElementById(id); }
  function T(k, p) { try { return window.__i18n ? window.__i18n.t(k, p) : k; } catch (_) { return k; } }
  var apiOverride = null;
  function A() { return apiOverride || window.api || {}; }
  function log(kind, msg) {
    try { if (window.MeowLogs) window.MeowLogs[kind](msg); } catch (_) {}
  }
  function open(tab) {
    if (!overlay) return;
    overlay.classList.add('open');
    switchTab(tab || 'font');
  }
  function close() { if (overlay) overlay.classList.remove('open'); }
  function switchTab(name) {
    tabBtns.forEach(function (b) { b.classList.toggle('act', b.dataset.tab === name); });
    bodies.forEach(function (b) { b.classList.toggle('act', b.id === 'dbgBody-' + name); });
  }

  async function inspect() {
    if (!window.api || !A().fontInspect) return;
    log('detection', T('dbg.detect.inspect'));
    var r = await A().fontInspect().catch(function (e) { return { ok: false, error: e.message }; });
    var meta = el('dbgFontMeta');
    if (meta) meta.textContent = r.ok
      ? T('dbg.font.meta', { url: r.url, n: r.fonts, garbled: T(r.garbled ? 'dbg.yes' : 'dbg.no') })
      : T('dbg.fail') + ': ' + (r.error || '');
    if (r.ok && r.sample && el('dbgText')) {
      el('dbgText').value = r.sample;
      window.__dbgFonts = r.fonts;
    }
    log('detection', T('dbg.detect.inspectDone', { n: r.fonts || 0 }));
  }
  async function decode() {
    var text = el('dbgText') ? el('dbgText').value : '';
    if (!text.trim()) return;
    log('detection', T('dbg.detect.decode'));
    var r = await A().fontDecode(text, window.__dbgFonts || []).catch(function (e) { return { ok: false, error: e.message }; });
    var out = el('dbgOut');
    if (out) out.textContent = r.ok
      ? T('dbg.decode.ok', { n: r.covered, size: r.mapSize, from: r.from }) + '\n' + r.decoded
      : T('dbg.fail') + ': ' + (r.error || '') + (r.decoded ? '\n' + r.decoded : '');
    log('detection', T('dbg.detect.decodeDone', { ok: r.ok ? T('dbg.yes') : T('dbg.no') }));
    if (window.DetPanel) { try { window.DetPanel.run(); } catch (_) {} }
  }

  async function setup() {
    log('detection', T('dbg.detect.setup'));
    var r = await A().deployDecipher().catch(function (e) { return { ok: false, message: e.message }; });
    var out = el('dbgSetupState');
    if (out) out.textContent = (r && r.ok ? T('dbg.setup.ok') : T('dbg.setup.fail')) + ' ' + ((r && r.message) || '');
    log('detection', T('dbg.detect.setupDone', { ok: r && r.ok ? T('dbg.yes') : T('dbg.no') }));
  }

  async function loadFeedback() {
    if (!window.api || !A().feedbackList) return;
    var r = await A().feedbackList().catch(function () { return { ok: false, items: [] }; });
    var box = el('dbgFeedbackList');
    if (!box) return;
    var items = (r && r.items) || [];
    box.innerHTML = items.length ? items.slice().reverse().map(function (x) {
      return '<div class="dbg-item">' + esc(x.time) + ' · ' + esc(x.title || '') + '<br>' + esc(x.body || '') + '</div>';
    }).join('') : '<div class="dbg-item">' + T('dbg.feedback.empty') + '</div>';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  async function sendFeedback() {
    var title = el('dbgFbTitle') ? el('dbgFbTitle').value : '';
    var body = el('dbgFbBody') ? el('dbgFbBody').value : '';
    if (!title.trim() && !body.trim()) return;
    var r = await A().feedbackSave({ title: title, body: body }).catch(function () { return { ok: false }; });
    var st = el('dbgFbState');
    if (st) st.textContent = r && r.ok ? T('dbg.feedback.saved') : T('dbg.feedback.fail');
    if (r && r.ok) { if (el('dbgFbTitle')) el('dbgFbTitle').value = ''; if (el('dbgFbBody')) el('dbgFbBody').value = ''; loadFeedback(); }
    log('detection', T('dbg.detect.feedback'));
  }

  function init() {
    overlay = el('dbgOverlay');
    if (!overlay) return;
    tabBtns = [].slice.call(overlay.querySelectorAll('.dbg-tabs button'));
    bodies = [].slice.call(overlay.querySelectorAll('.dbg-body'));
    tabBtns.forEach(function (b) { b.onclick = function () { switchTab(b.dataset.tab); }; });
    var toolbarBtn = el('btnDebug'); if (toolbarBtn) toolbarBtn.onclick = function () { open('font'); };
    var closeBtn = el('dbgClose'); if (closeBtn) closeBtn.onclick = close;
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    var binspect = el('dbgInspect'); if (binspect) binspect.onclick = inspect;
    var bdecode = el('dbgDecode'); if (bdecode) bdecode.onclick = decode;
    var bsetup = el('dbgSetup'); if (bsetup) bsetup.onclick = setup;
    var bfb = el('dbgFbSend'); if (bfb) bfb.onclick = sendFeedback;
    loadFeedback();
    if (window.__i18n && window.__i18n.on) window.__i18n.on(function () { loadFeedback(); });
    if (window.DetPanel) { try { window.DetPanel.run(); } catch (_) {} }
  }

  window.DebugPanel = { init: init, open: open, close: close, switchTab: switchTab, setApiForTest: function (o) { apiOverride = o; } };
})();
