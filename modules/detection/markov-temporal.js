'use strict';
/**
 * markov-temporal.js — 时序逻辑补齐（一阶时齐马尔科夫链路径引擎）
 * ============================================================================
 * 背景：
 *   delay-model.js 只解决「时间间隔」的随机化；其路径状态机是按 EVENT_SPEC
 *   固定顺序遍历的，恰好命中反自动脚本分类表中 max(P_ij) > 0.8 的
 *   「状态机式刷题」判据。本模块补齐「顺序维度」的随机性。
 *
 * 核心思想（成熟算法参考）：
 *   1) 把一次作答会话建模为 K 个阶段的有序随机过程，阶段间转移由一个
 *      一阶时齐（time-homogeneous）马尔科夫链 P 驱动。
 *   2) 转移概率用 softmax(-β·cost + η·sim) 构造（即 Γumbel / Boltzmann
 *      策略，见 Sutton & Barto, 2018; Gibbs 采样是 Metropolis-Hastings 的特例）。
 *      β 为逆温度（inverse temperature）：
 *        β → +∞  每步必选最低代价动作 → 唯一「最佳顺序」
 *        β → -∞  每步必选最高代价动作 → 唯一「最坏顺序」
 *        β 有限时全部动作概率为正 → 两者之间存在连续统般的中间顺序
 *   3) η 为风格惯性（coherence），sim(i,j) 刻画相邻动作风格连贯性，
 *      使链具有真正的「状态依赖」（而非各步独立），符合马尔科夫特征。
 *   4) ε-平滑（Laplace / ε-greedy smoothing）：P' = (1-ε)P + ε/|A|，
 *      保证每个元素 ≥ ε/|A| > 0 ⇒ 链不可约、非周期、遍历（ergodic），
 *      且 max_j P'_ij < 0.8（默认 ε=0.35，|A|≥3），不会触发集中度判据。
 *
 * 可证性质（见 verify-detection.js 与算法说明.md 新增章节）：
 *   - 对任意有限 (β, η) 与 ε>0，P 严格正 ⇒ 任意两个顺序之间互通，
 *     故最佳与最坏顺序之间存在非零概率的无穷多种中间顺序。
 *   - E[pathCost(β)] 关于 β 连续且严格单调递减，从最大代价连续滑向最小代价。
 *
 * 依赖：可选 require('./delay-model.js') 以复用 meow 真实的 CDP 时间采样；
 *       浏览器端若 window.DelayModel 已加载则自动复用，否则用内嵌等价采样。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MarkovTemporal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  // ---- 复用 meow 的真实时间模型（若可用） ----
  let DM = null;
  try {
    DM = (typeof require === 'function') ? require('./delay-model.js') : (root.DelayModel || null);
  } catch (_e) { DM = root.DelayModel || null; }

  // ---- 与 delay-model.js 同源的可复现 RNG（离线兜底） ----
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function truncGauss(rng, mu, sigma, lo, hi) {
    for (let i = 0; i < 50; i++) {
      const x = mu + sigma * gauss(rng);
      if (lo <= x && x <= hi) return x;
    }
    return Math.min(hi, Math.max(lo, mu));
  }
  function sampleSys(rng) {
    return {
      bandwidth: truncGauss(rng, 20, 10, 1, 200), rtt: truncGauss(rng, 40, 20, 5, 500),
      text_cps: truncGauss(rng, 8, 2, 2, 30), img_per_s: truncGauss(rng, 2, .5, .5, 8),
      mouse_px_s: truncGauss(rng, 800, 200, 200, 2000), dwell: truncGauss(rng, 80, 15, 30, 200),
      flight: truncGauss(rng, 120, 25, 50, 300), focus_ms: truncGauss(rng, 100, 20, 30, 300),
      decision_factor: truncGauss(rng, 1, .2, .5, 2), jitter_cv: truncGauss(rng, .15, .04, .05, .40),
    };
  }

  // ==========================================================================
  // 1. 阶段 / 动作空间
  //    style: 'fast' | 'careful' | 'erratic'，用于风格惯性 sim
  //    cost : 相对代价（越大越慢、越"绕"）
  //    op   : 映射到 delay-model 的 CDP 事件名
  //    page : 该动作落地的"页面/状态"标识（供序列熵与转移矩阵统计）
  // ==========================================================================
  const STAGES = Object.freeze(['entry', 'locate', 'read', 'input', 'check', 'submit', 'verify', 'exit']);

  const ACTIONS = Object.freeze({
    entry: [
      { id: 'direct_goto',  style: 'fast',    cost: 0.2, op: 'goto',          page: 'list'   },
      { id: 'search_goto',  style: 'careful', cost: 0.6, op: 'goto',          page: 'search' },
      { id: 'catalog_goto', style: 'erratic', cost: 1.0, op: 'scan',          page: 'catalog'},
    ],
    locate: [
      { id: 'scroll_locate',    style: 'fast',    cost: 0.2, op: 'evaluate',      page: 'list'   },
      { id: 'thumb_locate',     style: 'careful', cost: 0.6, op: 'screenshot',    page: 'thumb'  },
      { id: 'index_locate',     style: 'careful', cost: 0.7, op: 'frameEvaluate', page: 'index'  },
      { id: 'misclick_relocate',style: 'erratic', cost: 1.0, op: 'click',         page: 'wrong'  },
    ],
    read: [
      { id: 'quick_read',   style: 'fast',    cost: 0.2, op: 'evaluate',      page: 'q_view'   },
      { id: 'careful_read', style: 'careful', cost: 0.6, op: 'frameEvaluate', page: 'q_detail' },
      { id: 'reread',       style: 'erratic', cost: 1.0, op: 'evaluate',      page: 'q_again'  },
    ],
    input: [
      { id: 'type_answer',  style: 'fast',    cost: 0.2, op: 'evaluate',      page: 'a_edit'   },
      { id: 'paste_answer', style: 'careful', cost: 0.6, op: 'evaluate',      page: 'a_paste'  },
      { id: 'type_correct', style: 'erratic', cost: 1.0, op: 'waitForTimeout',page: 'a_fix'    },
    ],
    check: [
      { id: 'skip_check',  style: 'fast',    cost: 0.2, op: 'evaluate',       page: 'c_skip'   },
      { id: 'self_check',  style: 'careful', cost: 0.6, op: 'frameEvaluate',  page: 'c_check'  },
      { id: 'recheck',     style: 'erratic', cost: 1.0, op: 'waitForTimeout', page: 'c_again'  },
    ],
    submit: [
      { id: 'enter_submit',   style: 'fast',    cost: 0.2, op: 'click',  page: 's_enter' },
      { id: 'button_submit',  style: 'careful', cost: 0.6, op: 'click',  page: 's_btn'   },
      { id: 'delayed_submit', style: 'erratic', cost: 1.0, op: 'dialog', page: 's_delay' },
    ],
    verify: [
      { id: 'accept',             style: 'fast',    cost: 0.2, op: 'evaluate', page: 'v_ok'     },
      { id: 'review_then_accept', style: 'careful', cost: 0.6, op: 'decipher',  page: 'v_review' },
      { id: 'retry',              style: 'erratic', cost: 1.0, op: 'click',     page: 'v_retry'  },
    ],
    exit: [
      { id: 'next_question', style: 'fast',    cost: 0.2, op: 'goto',          page: 'list'   },
      { id: 'back_catalog',  style: 'careful', cost: 0.6, op: 'scan',          page: 'catalog'},
      { id: 'stay',          style: 'erratic', cost: 1.0, op: 'waitForTimeout',page: 'result' },
    ],
  });

  // 最佳顺序（每步最低代价）/ 最坏顺序（每步最高代价）
  const BEST_ORDER  = STAGES.map(s => ACTIONS[s].reduce((a, b) => a.cost <= b.cost ? a : b).id);
  const WORST_ORDER = STAGES.map(s => ACTIONS[s].reduce((a, b) => a.cost >= b.cost ? a : b).id);

  const STYLE = { fast: 0, careful: 1, erratic: 2 };
  /** 风格连贯性：同风格 +1，相邻风格 0，跨两档 -0.5 */
  function sim(prevStyle, curStyle) {
    if (!prevStyle) return 0;
    const d = Math.abs(STYLE[prevStyle] - STYLE[curStyle]);
    return d === 0 ? 1 : d === 1 ? 0 : -0.5;
  }

  // ==========================================================================
  // 2. 转移矩阵：softmax(-β·cost + η·sim) + ε-平滑
  // ==========================================================================
  function softmax(logits) {
    const m = Math.max.apply(null, logits);
    const ex = logits.map(x => Math.exp(x - m));
    const s = ex.reduce((a, b) => a + b, 0);
    return ex.map(x => x / s);
  }

  /**
   * 构造整条链的转移矩阵 P[t][j]（阶段 t 选第 j 个动作的概率，依赖前一动作风格）
   * @param {number} beta  逆温度：越大越倾向最佳顺序，越小越倾向最坏顺序
   * @param {number} eta   风格惯性强度
   * @param {number} eps   ε-平滑系数（默认 0.35 → max_j P_ij < 0.8）
   */
  function buildTransition({ beta = 1.0, eta = 0.6, eps = 0.35 } = {}) {
    const P = [];
    // 第一阶段无前驱，sim = 0
    for (let t = 0; t < STAGES.length; t++) {
      const acts = ACTIONS[STAGES[t]];
      const prevStyle = t === 0 ? null : null; // 逐动作依赖在采样时按前一步风格重算
      const rowBase = acts.map(a => -beta * a.cost + eta * (prevStyle ? sim(prevStyle, a.style) : 0));
      P.push({ acts, base: rowBase, eps });
    }
    return { beta, eta, eps, stages: STAGES.slice() };
  }

  /** 给定前一动作风格，返回当前阶段的转移概率行（已 ε-平滑） */
  function transitionRow(mc, stageIdx, prevAction) {
    const acts = mc.stages[stageIdx] ? ACTIONS[mc.stages[stageIdx]] : ACTIONS[STAGES[0]];
    const prevStyle = prevAction ? prevAction.style : null;
    const logits = acts.map(a => -mc.beta * a.cost + mc.eta * sim(prevStyle, a.style));
    const soft = softmax(logits);
    const eps = mc.eps;
    const row = soft.map(p => (1 - eps) * p + eps / acts.length);
    return { acts, row, soft };
  }

  function rowEntropyBits(row) {
    let h = 0;
    for (const p of row) if (p > 0) h -= p * Math.log2(p);
    return h;
  }

  /** 全链性质检查：行和、集中度、最小行熵、遍历性（全部元素>0） */
  function validateTransition(mc) {
    let maxP = 0, minRowH = Infinity, minP = Infinity, rowSumMaxErr = 0, irreducible = true;
    for (let t = 0; t < mc.stages.length; t++) {
      for (const prev of [null, ...ACTIONS[mc.stages[t]]]) {
        const { row } = transitionRow(mc, t, prev);
        const h = rowEntropyBits(row);
        minRowH = Math.min(minRowH, h);
        const err = Math.abs(row.reduce((a, b) => a + b, 0) - 1);
        rowSumMaxErr = Math.max(rowSumMaxErr, err);
        for (const p of row) { maxP = Math.max(maxP, p); minP = Math.min(minP, p); if (p <= 0) irreducible = false; }
      }
    }
    return {
      maxP: +maxP.toFixed(4), minRowEntropyBits: +minRowH.toFixed(4),
      minP: +minP.toFixed(6), rowSumMaxErr: +rowSumMaxErr.toExponential(2),
      irreducible, ergodic: irreducible && minP > 0,
      maxPBelow08: maxP <= 0.8, entropyAboveThreshold: minRowH > 1.0,
    };
  }

  // ==========================================================================
  // 3. 路径采样：一阶马尔科夫链（按转移矩阵逐步采样）
  // ==========================================================================
  function samplePath(mc, rng, betaOverride) {
    const beta = betaOverride != null ? betaOverride : mc.beta;
    const localMc = { ...mc, beta };
    const path = [];
    let prev = null;
    for (let t = 0; t < localMc.stages.length; t++) {
      const { acts, row } = transitionRow(localMc, t, prev);
      let u = rng(), acc = 0, idx = acts.length - 1;
      for (let j = 0; j < row.length; j++) { acc += row[j]; if (u <= acc) { idx = j; break; } }
      const a = acts[idx];
      path.push({ stage: localMc.stages[t], ...a });
      prev = a;
    }
    return path;
  }

  function pathCost(path) { return path.reduce((s, a) => s + a.cost, 0); }

  /** 扫描 β：验证 E[cost] 从最坏顺序连续单调降到最佳顺序，且中间顺序存在 */
  function sweepBeta({ eta = 0.6, eps = 0.35, betas = [-6, -3, -1, 0, 1, 3, 6], nPerBeta = 2000, seed = 20261221 } = {}) {
    const rng = mulberry32(seed);
    const mc = buildTransition({ beta: 0, eta, eps });
    const out = [];
    let prevMean = Infinity, monotone = true;
    for (const b of betas) {
      let sum = 0, distinct = new Set(), minC = Infinity, maxC = -Infinity;
      for (let i = 0; i < nPerBeta; i++) {
        const p = samplePath(mc, rng, b);
        const c = pathCost(p);
        sum += c;
        distinct.add(p.map(a => a.id).join('>'));
        minC = Math.min(minC, c); maxC = Math.max(maxC, c);
      }
      const mean = sum / nPerBeta;
      if (mean > prevMean + 1e-9) monotone = false;
      prevMean = mean;
      out.push({ beta: b, meanCost: +mean.toFixed(4), minCost: +minC.toFixed(3), maxCost: +maxC.toFixed(3), distinctOrders: distinct.size });
    }
    return { rows: out, monotoneDecreasing: monotone, bestCost: pathCost(BEST_ORDER.map((id, i) => ({ cost: ACTIONS[STAGES[i]].find(a => a.id === id).cost }))), worstCost: pathCost(WORST_ORDER.map((id, i) => ({ cost: ACTIONS[STAGES[i]].find(a => a.id === id).cost }))) };
  }

  // ==========================================================================
  // 4. 会话模拟：把路径 + meow 时间模型 → 带时间戳的行为日志
  // ==========================================================================
  const ROLE_TIME = {
    '学霸': { alpha: .08, anxiety: .20 }, '优等生': { alpha: .04, anxiety: .30 },
    '中等生': { alpha: 0, anxiety: .50 }, '中下等生': { alpha: -.05, anxiety: .65 },
    '学困生': { alpha: -.12, anxiety: .75 }, '老练老手': { alpha: .05, anxiety: .10 },
  };
  function roleMult(role) {
    const r = ROLE_TIME[role] || ROLE_TIME['中等生'];
    return 1 / (1 + r.alpha) * (1 + 0.2 * r.anxiety);
  }

  /** 用 meow 真实 eventTime（若可用）采样一项操作的延宕基数（ms） */
  function meowEventMs(DM, opName, sysp, roleName, rng) {
    if (DM && typeof DM.eventTime === 'function' && DM.CDP_OP_EVENT && DM.ROLES) {
      const ev = DM.CDP_OP_EVENT[opName] || DM.CDP_OP_EVENT.default;
      return DM.eventTime(ev, sysp, DM.ROLES[roleName] || DM.ROLES['中等生'], rng);
    }
    // 内嵌兜底：decision 200ms 等价事件
    return Math.max(0, 200 * roleMult(roleName) + gauss(rng) * 200 * roleMult(roleName) * sysp.jitter_cv);
  }

  /**
   * 生成一条模拟会话（即 meow CDP 算法 + 时序引擎 的输出）
   * @returns { path, events, intervals, pages, transitions, stats }
   */
  function simulateSession({
    roleName = '中等生', seed = 20261221, beta = 1.5, eta = 0.6, eps = 0.35,
    realBaseMs = 3000, realSigma = 0.8, injectDivisor = 6, t0 = 1760000000000,
  } = {}) {
    const rng = mulberry32(seed >>> 0);
    const sysp = DM && DM.sampleSysParams ? DM.sampleSysParams(rng) : sampleSys(rng);
    const mc = buildTransition({ beta, eta, eps });
    const path = samplePath(mc, rng);
    const rm = roleMult(roleName);
    const events = [];
    let ts = t0;
    for (let i = 0; i < path.length; i++) {
      const a = path[i];
      // 真实操作耗时：对数正态，均值 realBaseMs，人类级波动
      // 对数正态 CV = sqrt(exp(σ²)-1)，σ=0.8 → CV≈0.95，落在人类 0.5–1.5 区间
      // 下限 minMs：真实人类对单个 CDP 操作有生理/渲染下限，避免触发 Δmin<800ms
      const minMs = 850;
      const realMs = Math.max(minMs, realBaseMs * rm * Math.exp(gauss(rng) * realSigma - realSigma * realSigma / 2));
      // meow 注入延宕：eventTime/6（对应 7/6 定理中注入占总时长 1/6 的量级）
      const injectMs = Math.max(0, meowEventMs(DM, a.op, sysp, roleName, rng) / injectDivisor);
      ts += realMs + injectMs;
      events.push({ idx: i, stage: a.stage, action: a.id, style: a.style, page: a.page,
        ts: +ts.toFixed(1), realMs: +realMs.toFixed(1), injectMs: +injectMs.toFixed(1),
        intervalMs: i === 0 ? null : +(events[i - 1] !== undefined ? (ts - events[i - 1].ts) : 0).toFixed(1) });
    }
    // 修正首条间隔为 0 的占位；重新计算相邻间隔
    const intervals = [];
    for (let i = 1; i < events.length; i++) intervals.push(+(events[i].ts - events[i - 1].ts).toFixed(1));

    // 页面序列与转移计数矩阵
    const pages = events.map(e => e.page);
    const pageIds = Array.from(new Set(pages));
    const idxOf = {}; pageIds.forEach((p, i) => idxOf[p] = i);
    const n = pageIds.length;
    const trans = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 1; i < pages.length; i++) trans[idxOf[pages[i - 1]]][idxOf[pages[i]]]++;

    // 序列熵 H
    const cnt = {}; pages.forEach(p => cnt[p] = (cnt[p] || 0) + 1);
    let H = 0; for (const k in cnt) { const p = cnt[k] / pages.length; H -= p * Math.log2(p); }

    // 转移集中度（仅对样本量足够的行）
    let maxP = 0;
    for (let i = 0; i < n; i++) {
      const rowSum = trans[i].reduce((a, b) => a + b, 0);
      if (rowSum >= 1) { const row = trans[i].map(x => x / rowSum); maxP = Math.max(maxP, Math.max.apply(null, row)); }
    }
    // 间隔 CV
    const mu = intervals.reduce((a, b) => a + b, 0) / (intervals.length || 1);
    const varr = intervals.length > 1 ? intervals.reduce((s, x) => s + (x - mu) ** 2, 0) / (intervals.length - 1) : 0;
    const cv = mu > 0 ? Math.sqrt(varr) / mu : 0;

    const vt = validateTransition(mc);
    return {
      seed, beta, eta, eps, roleName, path, events, intervals, pages, pageIds, transitions: trans,
      stats: {
        pathCost: +pathCost(path).toFixed(3), isBest: path.map(a => a.id).join('>') === BEST_ORDER.join('>'),
        isWorst: path.map(a => a.id).join('>') === WORST_ORDER.join('>'),
        H: +H.toFixed(4), maxP: +maxP.toFixed(4), cv: +cv.toFixed(4),
        meanIntervalMs: +mu.toFixed(1), ergodic: vt.ergodic, chainMaxP: vt.maxP,
        minRowEntropyBits: vt.minRowEntropyBits,
      },
    };
  }

  /**
   * 聚合多条会话为一个"用户历史窗口"（分类表要求 n≥200 才启用统计判据）。
   * 每条会话用不同 seed（模拟不同时刻的采样），连成一条连续时间线；
   * 会话间的自然停顿也被计入间隔，使转移矩阵行样本量达到 ≥20。
   */
  function simulateHistory({
    rounds = 30, seed = 20261221, beta = 1.5, eta = 0.6, eps = 0.35,
    roleName = '中等生', realBaseMs = 3000, realSigma = 0.8, gapMs = 6000,
  } = {}) {
    const allIntervals = [], allPages = [], allEvents = [];
    const paths = [];
    let cursor = 1760000000000;
    for (let r = 0; r < rounds; r++) {
      const s = simulateSession({ seed: seed + r * 7919, beta, eta, eps, roleName,
        realBaseMs, realSigma, t0: cursor });
      paths.push(s.path.map(a => a.id).join('>'));
      if (r > 0) allIntervals.push(+(s.events[0].ts - allEvents[allEvents.length - 1].ts).toFixed(1));
      allEvents.push(...s.events);
      allPages.push(...s.pages);
      allIntervals.push(...s.intervals);
      cursor = s.events[s.events.length - 1].ts + gapMs;
    }
    const uniqOrders = Array.from(new Set(paths));
    return {
      intervals: allIntervals, pages: allPages, events: allEvents, rounds,
      stats: { nIntervals: allIntervals.length, nPages: allPages.length, distinctOrders: uniqOrders.length,
        sampleOrders: uniqOrders.slice(0, 6), beta, eta, eps },
    };
  }

  /** 脚本基线：固定 sleep + 固定路径（应当被检测器判为可疑） */
  function simulateScriptBaseline({ fixedMs = 700, seed = 1, t0 = 1760000000000, fixedPath = null } = {}) {
    const rng = mulberry32(seed >>> 0);
    const order = fixedPath || BEST_ORDER;
    const events = [];
    let ts = t0;
    for (let i = 0; i < STAGES.length; i++) {
      const id = order[i];
      const acts = ACTIONS[STAGES[i]];
      const a = acts.find(x => x.id === id) || acts[0];
      const jitter = (rng() - 0.5) * fixedMs * 0.04; // ±2%，近似匀速
      ts += fixedMs + jitter;
      events.push({ idx: i, stage: a.stage, action: a.id, style: a.style, page: i < 2 ? 'list' : (i < 6 ? 'question' : 'result'),
        ts: +ts.toFixed(1), realMs: 0, injectMs: 0 });
    }
    const intervals = events.slice(1).map((e, i) => +(e.ts - events[i].ts).toFixed(1));
    const pages = events.map(e => e.page);
    const cnt = {}; pages.forEach(p => cnt[p] = (cnt[p] || 0) + 1);
    let H = 0; for (const k in cnt) { const p = cnt[k] / pages.length; H -= p * Math.log2(p); }
    const mu = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    const varr = intervals.reduce((s, x) => s + (x - mu) ** 2, 0) / (intervals.length - 1);
    return { events, intervals, pages, stats: { H: +H.toFixed(4), cv: +(Math.sqrt(varr) / mu).toFixed(4), meanIntervalMs: +mu.toFixed(1) } };
  }

  return {
    STAGES, ACTIONS, BEST_ORDER, WORST_ORDER,
    mulberry32, gauss, softmax, sim,
    buildTransition, transitionRow, rowEntropyBits, validateTransition,
    samplePath, pathCost, sweepBeta,
    simulateSession, simulateHistory, simulateScriptBaseline,
    hasRealModel: !!(DM && typeof DM.eventTime === 'function'),
  };
});
