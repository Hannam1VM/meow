/* ============================================================
 * MEOW · 课程发现向导（catalog-panel.js）
 * 结构：① 发现课程（搜索进度条）② 选科目 ③ 选内容 → 一次性提取并自动关闭。
 * 遵守全局三原则：统一停止信号 / 最小等待可见 / 已生成即展示（经 MeowRuntime）。
 * 暴露 window.CatalogPanel = { init, open, close, discover, extract, goto }
 * Agent 归属：catalog-agent
 * ============================================================ */
(function () {
  'use strict';
  var overlay, list, stat, discoverBtn, extractBtn, filterInput;
  var courses = [], selected = {}, kinds = { quiz: true, homework: true, exam: true, knowledge: true };
  var onDone = null, busy = false, step = 1, filterText = '', searchCats = null;

  function el(id) { return document.getElementById(id); }
  function T(k, p) { try { return window.__i18n ? window.__i18n.t(k, p) : k; } catch (_) { return k; } }
  var apiOverride = null;
  function A() { return apiOverride || window.api || {}; }
  function log(kind, msg) { try { if (window.MeowLogs) window.MeowLogs[kind](msg); } catch (_) {} }
  function detect(why) {
    log('detection', T('cat.detect', { why: why }));
    try { if (window.DetPanel) window.DetPanel.run(); } catch (_) {}
  }
  function open() {
    if (!overlay) return;
    overlay.classList.add('open');
    goto(1);
    if (!courses.length) discover();
  }
  function close() { if (overlay) overlay.classList.remove('open'); }

  /* ---------- 向导步骤 ---------- */
  function goto(n) {
    step = Math.max(1, Math.min(2, n));
    if (!overlay) return;
    for (var i = 1; i <= 2; i++) {
      var pane = el('catStep' + i); if (pane) pane.classList.toggle('act', i === step);
      var dot = overlay.querySelectorAll('#catSteps i')[i - 1];
      if (dot) { dot.classList.toggle('on', i === step); dot.classList.toggle('done', i < step); }
    }
    var back = el('catBack'), next = el('catNext'), ext = el('catExtract');
    if (back) back.hidden = step === 1;
    if (next) { next.hidden = step === 2; next.disabled = step === 1 && !selectedIds().length; }
    if (ext) { ext.hidden = step !== 2; ext.disabled = busy || !selectedIds().length || !kindOn().length; }
    if (step === 2) renderSummary();
    updateStat();
  }

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function selectedIds() { return Object.keys(selected).filter(function (k) { return selected[k]; }); }
  function kindOn() { return Object.keys(kinds).filter(function (k) { return kinds[k]; }); }

  function render() {
    if (!list) return;
    var q = filterText.trim().toLowerCase();
    var shown = courses.filter(function (c) { return !q || (c.name || '').toLowerCase().indexOf(q) >= 0 || (c.id || '').indexOf(q) >= 0; });
    // 扁平列表：不再出现「大一上 / 大一下」这类无意义分组标题
    var html = shown.map(function (c) {
      return '<label class="cat-item' + (selected[c.id] ? ' sel' : '') + '" data-id="' + esc(c.id) + '" title="' + esc(c.name) + '">'
        + '<input type="checkbox"' + (selected[c.id] ? ' checked' : '') + '>'
        + '<span style="min-width:0"><span class="cat-name">' + esc(c.name) + '</span>'
        + '<span class="cat-meta">' + esc(c.clazzid || '') + ' · ' + esc(c.id) + '</span></span></label>';
    }).join('');
    list.innerHTML = html || '<div class="cat-empty">' + (courses.length ? T('cat.filter.empty') : T('cat.empty')) + '</div>';
    [].slice.call(list.querySelectorAll('.cat-item')).forEach(function (item) {
      item.querySelector('input').addEventListener('change', function (e) {
        var id = item.dataset.id;
        selected[id] = e.target.checked;
        item.classList.toggle('sel', e.target.checked);
        updateStat();
        if (el('catNext') && step === 1) el('catNext').disabled = !selectedIds().length;
      });
    });
    updateStat();
  }

  function renderSummary() {
    var box = el('catSummary'); if (!box) return;
    var names = selectedIds().map(function (id) { var c = courses.filter(function (x) { return x.id === id; })[0]; return c ? c.name : id; });
    var kn = kindOn().map(function (k) { return T('cat.kind.' + k); });
    box.innerHTML = T('cat.summary.courses') + '：<b>' + (names.length ? esc(names.slice(0, 8).join('、')) + (names.length > 8 ? ' …' : '') : '—') + '</b><br>'
      + T('cat.summary.kinds') + '：<b>' + esc(kn.join('、')) + '</b>';
  }

  function updateStat() {
    if (!stat) return;
    var ks = kindOn();
    stat.textContent = T('cat.stat', { courses: selectedIds().length, kinds: ks.length });
    if (extractBtn) extractBtn.disabled = busy || !selectedIds().length || !ks.length;
    if (el('catNext') && step === 1) el('catNext').disabled = !selectedIds().length;
  }

  /* ---------- 搜索进度条（最小等待原则） ---------- */
  function showSearch(on, label) {
    var s = el('catSearch'); if (!s) return;
    s.hidden = !on;
    if (on && label) el('catSearchLabel').textContent = label;
    // 三只小猫只在课程生成过程中跳动，全部生成完毕即停
    if (searchCats) { if (on) searchCats.start(); else searchCats.stop(); }
    if (!on) { el('catSearchFill').style.width = '0%'; el('catSearchPct').textContent = '0%'; }
  }
  function searchProgress(p) {
    if (el('catSearchLabel')) el('catSearchLabel').textContent = p.label || T('cat.discovering');
    var pct = p.total > 0 ? Math.min(100, p.done / p.total * 100) : Math.min(90, (p.done || 0) * 4 + 10);
    if (el('catSearchFill')) el('catSearchFill').style.width = pct + '%';
    if (el('catSearchPct')) el('catSearchPct').textContent = Math.round(pct) + '%';
  }

  /* ---------- 发现课程 ---------- */
  async function discover() {
    if (busy || !window.api || !A().discoverCourses) return;
    busy = true; if (discoverBtn) discoverBtn.disabled = true;
    showSearch(true, T('cat.discovering'));
    log('extraction', T('cat.discovering'));
    detect(T('cat.detect.discover'));
    // 主进程心跳 + 发现进度：长等待持续可见
    try {
      if (window.api.onDiscoverProgress) window.api.onDiscoverProgress(searchProgress);
      if (window.api.onHeartbeat) window.api.onHeartbeat(function (p) { if (busy && p.label) el('catSearchLabel').textContent = p.label; });
    } catch (_) {}
    var r = await A().discoverCourses().catch(function (e) { return { ok: false, error: e.message, courses: [], stopped: false }; });
    showSearch(false);
    if (r.ok) {
      courses = r.courses || [];
      var saved = {};
      [].slice.call(list.querySelectorAll('.cat-item.sel')).forEach(function (x) { saved[x.dataset.id] = true; });
      selected = {};
      courses.forEach(function (c) { selected[c.id] = !!saved[c.id]; });
      render();
      log('extraction', T('cat.discovered', { n: courses.length, folders: (r.folders || []).length }));
      goto(1);
    } else if (r.stopped) {
      log('extraction', T('cat.stopped'));
    } else {
      log('extraction', T('cat.discoverFail') + ' ' + (r.error || ''));
    }
    busy = false; if (discoverBtn) discoverBtn.disabled = false;
    updateStat();
  }

  /* ---------- 一次性提取（选中后自动关闭页面） ---------- */
  async function extract() {
    if (busy || !window.api) return;
    var ids = selectedIds();
    var ks = kindOn();
    if (!ids.length || !ks.length) return;
    busy = true; if (extractBtn) extractBtn.disabled = true;
    log('extraction', T('cat.planning'));
    detect(T('cat.detect.plan'));
    var plan = await A().planExtraction({ courseIds: ids, courses: courses, kinds: ks }).catch(function (e) { return { ok: false, error: e.message, items: [], stopped: false }; });
    if (plan.stopped) { busy = false; updateStat(); log('extraction', T('cat.stopped')); return; }
    if (!plan.ok) {
      log('extraction', T('cat.planFail') + ' ' + (plan.error || ''));
      busy = false; updateStat(); return;
    }
    var items = plan.items || [];
    log('extraction', T('cat.planned', { n: items.length }));
    (plan.errors || []).forEach(function (e) { log('extraction', T('cat.itemError') + ' ' + e); });
    if (!items.length) { busy = false; updateStat(); return; }
    detect(T('cat.detect.extract'));
    var waitMs = Number(el('waitMs') && el('waitMs').value) || 9000;
    // 统一任务状态，通知右上角暂停键可中断此入口
    try { if (window.MeowRuntime) window.MeowRuntime.setState({ busy: true, source: 'catalog' }); } catch (_) {}
    var rr = await A().extract(items.map(function (x) { return x.url; }), waitMs, 'knowledge', { acceptDialog: true, source: 'catalog', items: items }).catch(function (e) { return { ok: false, error: e.message, results: [], stopped: false }; });
    if (rr.stopped) log('extraction', T('cat.stopped'));
    else if (!rr.ok) log('extraction', T('cat.extractFail') + ' ' + (rr.error || ''));
    var byUrl = {};
    items.forEach(function (x) { byUrl[x.url] = x; });
    var results = (rr.results || []).map(function (res) {
      var m = byUrl[res.input] || {};
      return Object.assign({}, res, { kind: m.kind || '章节测试', label: m.title || '', course: m.course || '' });
    });
    log('extraction', T('cat.extractDone', { n: results.filter(function (x) { return x.ok; }).length, total: results.length }));
    detect(T('cat.detect.done'));
    try { if (onDone) onDone(results); } catch (_) {}
    busy = false;
    try { if (window.MeowRuntime) window.MeowRuntime.setState({ busy: false, source: null }); } catch (_) {}
    updateStat();
    close(); // 提取完成自动关闭页面，结果已在项目树统一展示
  }

  function init() {
    overlay = el('catOverlay');
    if (!overlay) return;
    if (window.PixelCats && el('catSearchCats')) searchCats = window.PixelCats.mount(el('catSearchCats'), { size: 20 });
    list = el('catList'); stat = el('catStat'); discoverBtn = el('catDiscover'); extractBtn = el('catExtract');
    filterInput = el('catFilter');
    var openBtn = el('btnCatalog'); if (openBtn) openBtn.onclick = open;
    // 右上 ×：仅关闭窗口，保留已选，下次打开可继续
    var closeBtn = el('catClose'); if (closeBtn) closeBtn.onclick = function () { close(); };
    // 底部「退出向导」：放弃本次选择、回到第 1 步并关闭（与右上 × 语义区分）
    var cancel = el('catCancel'); if (cancel) cancel.onclick = function () {
      selected = {};
      Object.keys(kinds).forEach(function (k) { kinds[k] = true; });
      filterText = '';
      if (filterInput) filterInput.value = '';
      goto(1); render(); close();
    };
    var back = el('catBack'); if (back) back.onclick = function () { goto(step - 1); };
    var next = el('catNext'); if (next) next.onclick = function () { goto(step + 1); };
    overlay.addEventListener('click', function (e) { if (e.target === overlay && !busy) close(); });
    if (discoverBtn) discoverBtn.onclick = discover;
    if (extractBtn) extractBtn.onclick = extract;
    if (filterInput) filterInput.addEventListener('input', function () { filterText = filterInput.value || ''; render(); });
    var selAll = el('catSelectAll'); if (selAll) selAll.onclick = function () { courses.forEach(function (c) { selected[c.id] = true; }); render(); };
    var selNone = el('catSelectNone'); if (selNone) selNone.onclick = function () { selected = {}; render(); };
    [].slice.call(overlay.querySelectorAll('.cat-kinds input')).forEach(function (input) {
      input.checked = !!kinds[input.value];
      input.addEventListener('change', function () { kinds[input.value] = input.checked; updateStat(); if (step === 2) renderSummary(); });
    });
    // 统一停止：右上角暂停键触发时，本模块立即退出 busy
    if (window.MeowRuntime && window.MeowRuntime.subscribe) {
      window.MeowRuntime.subscribe(function (s) { if (!s.busy) { busy = false; updateStat(); } });
    }
    if (window.__i18n && window.__i18n.on) window.__i18n.on(function () { render(); if (step === 2) renderSummary(); });
    render();
    goto(1);
  }

  window.CatalogPanel = {
    init: init, open: open, close: close, discover: discover, extract: extract, goto: goto,
    setOnDone: function (cb) { onDone = cb; },
    setApiForTest: function (o) { apiOverride = o; },
    getState: function () { return { courses: courses, selected: selected, kinds: kinds, step: step }; },
  };
})();
