/* ============================================================
 * MEOW · 反自动脚本侦测运行板块（panel.js）
 * 暴露：window.DetPanel = { init(), run() }
 *
 * 把「行为玫瑰图」的参数映射到 meow 自身的 CDP 时序模型 + 工业级侦测器，
 * 以己之矛攻己之盾：检验 meow 会不会被自己的监测逻辑发现。
 *
 * 依赖（均由 index.html 以 <script src> 经典脚本按顺序加载）：
 *   modules/detection/delay-model.js      -> window.DelayModel
 *   modules/detection/markov-temporal.js  -> window.MarkovTemporal
 *   modules/detection/anti-script-detector.js -> window.AntiScriptDetector
 *   modules/rose/rose-chart.js            -> window.RoseChart
 *   modules/assets/icons/icons.js         -> window.DetIcons
 *
 * Agent 归属：detection-agent（仅改本文件即可调整面板行为/轴映射）
 * ============================================================ */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function T(k, p) { try { return root.__i18n ? root.__i18n.t(k, p) : k; } catch (_) { return k; } }

  // 玫瑰图的 8 条轴：检测阈值 + 模型参数（抽象为统一刻度）
  // sem：简短语义（tooltip，一句话说明「这个参数在判定什么」）
  var AXES = [
    { key: 'cvThreshold',   label: 'CV 阈值',   short: 'CV',    min: 0.10, max: 0.80, step: 0.01, value: 0.35, group: 'det',   semKey: 'det.sem.cvThreshold' },
    { key: 'HThreshold',    label: '序列熵阈值', short: 'H',     min: 0.50, max: 4.00, step: 0.05, value: 2.00, group: 'det',   semKey: 'det.sem.HThreshold' },
    { key: 'maxPjThreshold',label: '转移集中度', short: 'Pij',  min: 0.40, max: 0.99, step: 0.01, value: 0.80, group: 'det',   semKey: 'det.sem.maxPjThreshold' },
    { key: 'cusumH',        label: 'CUSUM h',   short: 'CUSUM', min: 2.00, max: 8.00, step: 0.5,  value: 4.00, group: 'det',   semKey: 'det.sem.cusumH' },
    { key: 'beta',          label: '逆温度 β',  short: 'β',     min: -6.0, max: 6.00, step: 0.1,  value: 1.5,  group: 'model', semKey: 'det.sem.beta' },
    { key: 'eta',           label: '风格惯性 η', short: 'η',    min: 0.00, max: 1.50, step: 0.05, value: 0.60, group: 'model', semKey: 'det.sem.eta' },
    { key: 'eps',           label: '平滑 ε',    short: 'ε',     min: 0.05, max: 0.60, step: 0.01, value: 0.35, group: 'model', semKey: 'det.sem.eps' },
    { key: 'realSigma',     label: '人类波动 σ', short: 'σ',    min: 0.20, max: 1.40, step: 0.05, value: 0.80, group: 'model', semKey: 'det.sem.realSigma' },
  ];

  var rose = null, timer = null;

  function detectorParams(v) {
    return {
      cvThreshold: v.cvThreshold, HThreshold: v.HThreshold,
      maxPjThreshold: v.maxPjThreshold, cusumH: v.cusumH,
      // 其余保持分类表默认值（检测器内部 DEFAULT_PARAMS）
      autoBaseline: true, logDrift: true, cusumWindow: 50,
    };
  }
  function modelParams(v) {
    return { beta: v.beta, eta: v.eta, eps: v.eps, realSigma: v.realSigma,
      rounds: 30, seed: 20261221, roleName: T('det.role.mid'), realBaseMs: 3000 };
  }

  // 检测器内部仍用中文枚举；展示层统一走模块语言包，算法零改动。
  var VERDICTS = { '放行': 'allow', '二次验证': 'review', '阻断': 'block' };
  function verdictKey(verdict) { return VERDICTS[verdict] || 'error'; }
  function verdictText(verdict) { return T('det.verdict.' + verdictKey(verdict)); }
  function verdictClass(verdict) {
    var k = verdictKey(verdict);
    return k === 'allow' ? 'ok' : k === 'review' ? 'mid' : 'bad';
  }

  function renderResult(r, chain) {
    var big = $('detVerdict');
    if (!big) return;
    big.textContent = verdictText(r.verdict);
    big.className = 'det-verdict ' + verdictClass(r.verdict);

    var score = $('detScore');
    if (score) score.textContent = T('det.score.template', {
      s: r.score.toFixed(3), block: r.thresholds.block, review: r.thresholds.review,
    });

    var bar = $('detScoreBar');
    if (bar) {
      var pct = Math.min(100, r.score * 100);
      bar.style.width = pct + '%';
      bar.style.background = r.verdict === '放行' ? 'var(--det-primary)'
        : r.verdict === '二次验证' ? 'var(--yellow, #ffc66d)' : 'var(--red, #e5534b)';
    }

    var m = r.metrics;
    var kv = [
      ['CV', m.cv.toFixed(3)], ['H', m.H.toFixed(3)], ['maxPij', m.maxPj.toFixed(3)],
      ['CUSUM', m.cusumMaxS.toFixed(1)], ['EWMA', m.ewmaMaxDev.toFixed(1)], ['n', m.n],
    ];
    var grid = $('detKv');
    if (grid) grid.innerHTML = kv.map(function (p) {
      return '<div class="det-kv"><span>' + p[0] + '</span><b>' + p[1] + '</b></div>';
    }).join('');

    var cinfo = $('detChain');
    if (cinfo && chain) cinfo.innerHTML =
      T('det.chain.template', {
        maxP: chain.maxP, bits: chain.minRowEntropyBits,
        ergodic: T(chain.ergodic ? 'det.chain.ergodic' : 'det.chain.nonergodic'),
      }).replace(/</g, '&lt;');

    if (rose) rose.pulse(); // 结果就绪动画
  }

  function runOnce() {
    var M = root.MarkovTemporal, D = root.AntiScriptDetector;
    if (!M || !D) {
      var v = $('detVerdict'); if (v) { v.textContent = T('det.verdict.notLoaded'); v.className = 'det-verdict bad'; }
      return;
    }
    var cur = rose ? rose.getValues() : {};
    AXES.forEach(function (a) { if (cur[a.key] == null) cur[a.key] = a.value; });
    try {
      var h = M.simulateHistory(modelParams(cur));
      var r = D.detect({ intervals: h.intervals, pages: h.pages }, detectorParams(cur));
      var mc = M.buildTransition({ beta: cur.beta, eta: cur.eta, eps: cur.eps });
      var chain = M.validateTransition(mc);
      renderResult(r, chain);
    } catch (e) {
      var b = $('detVerdict'); if (b) { b.textContent = T('det.verdict.error'); b.className = 'det-verdict bad'; }
      console.error('[DetPanel]', e);
    }
  }

  // 防抖：拖动时高频触发，稳定后计算
  function scheduleRun() {
    clearTimeout(timer);
    timer = setTimeout(runOnce, 140);
  }

  // ---- 上下分栏拖拽（独立于主程序 .splitter，零侵入） ----
  function initDrag() {
    var sp = $('detSplit');
    var pane = $('detPane');
    var left = $('treePane');
    if (!sp || !pane || !left) return;
    sp.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      sp.setPointerCapture(e.pointerId);
      sp.classList.add('drag');
      var sy = e.clientY, sh = pane.getBoundingClientRect().height;
      var move = function (ev) {
        var parentH = left.getBoundingClientRect().height;
        var maxH = Math.max(150, parentH - 160);
        var nh = clamp(sh - (ev.clientY - sy), 150, maxH);
        pane.style.height = nh + 'px';
      };
      var up = function () {
        sp.classList.remove('drag');
        try { sp.releasePointerCapture(e.pointerId); } catch (_) {}
        sp.removeEventListener('pointermove', move);
        sp.removeEventListener('pointerup', up);
        try { localStorage.setItem('meow.detPaneH', pane.style.height); } catch (_) {}
      };
      sp.addEventListener('pointermove', move);
      sp.addEventListener('pointerup', up);
    });
    try {
      var saved = localStorage.getItem('meow.detPaneH');
      if (saved) pane.style.height = saved;
    } catch (_) {}
  }

  // ---- 参数语义图例（每项一句话 tooltip）+ 使用手册 ----
  // data-i18n-tip 让 tooltip 随语言切换自动更新，不再残留旧语言
  function initManual() {
    var legend = $('detParamLegend');
    if (legend) {
      legend.innerHTML = AXES.map(function (a) {
        var sem = T(a.semKey);
        // 只保留自定义 data-tip：同时写 title 会让浏览器原生气泡与自定义气泡叠加成两个注释
        return '<span class="pl-item" data-i18n-tip="' + a.semKey + '" data-tip="' + String(sem).replace(/"/g, '&quot;') + '">'
          + '<b class="pl-key">' + a.short + '</b><span class="pl-name">' + T('det.axis.' + a.key) + '</span></span>';
      }).join('');
      try { if (root.__i18n && root.__i18n.apply) root.__i18n.apply(legend); } catch (_) {}
    }
  }

  // ---- 预设按钮 ----
  function initPresets() {
    var wrap = $('detPresets');
    if (!wrap) return;
    wrap.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-preset]');
      if (!b || !rose) return;
      var preset = b.dataset.preset;
      var vals = {};
      if (preset === 'human') vals = { beta: 1.5 };
      else if (preset === 'best') vals = { beta: 6 };
      else if (preset === 'worst') vals = { beta: -6 };
      else if (preset === 'random') vals = { beta: 0, eta: 0 };
      else if (preset === 'reset') {
        AXES.forEach(function (a) { vals[a.key] = a.value; });
      }
      rose.setValues(vals);
      wrap.querySelectorAll('button').forEach(function (x) { x.classList.remove('act'); });
      b.classList.add('act');
      runOnce();
    });
  }

  function init() {
    var host = $('detRose');
    if (host && root.RoseChart) {
      var localizedAxes = AXES.map(function (a) {
        var b = {}; Object.keys(a).forEach(function (k) { b[k] = a[k]; });
        b.label = T('det.axis.' + a.key);
        return b;
      });
      rose = root.RoseChart.create(host, {
        axes: localizedAxes, size: 250,
        onChange: function () { scheduleRun(); },
      });
      // 主题切换时橡皮泥重新读取主题绿（--det-primary 随 data-theme 变化）
      if (rose.refreshTheme && typeof MutationObserver !== 'undefined') {
        new MutationObserver(function () { rose.refreshTheme(); })
          .observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
      }
    }
    initDrag();
    initPresets();
    initManual();
    var btn = $('detRun');
    if (btn) btn.addEventListener('click', runOnce);
    if (root.__i18n && root.__i18n.on) root.__i18n.on(function () { try { runOnce(); } catch (_) {} });
    runOnce();
  }

  // 调试/协作出口：读取当前玫瑰图参数（rose-agent 与 detection-agent 解耦）
  function getValues() { return rose ? rose.getValues() : null; }
  root.DetPanel = { init: init, run: runOnce, AXES: AXES, getValues: getValues, refreshManual: initManual };
})(typeof globalThis !== 'undefined' ? globalThis : this);
