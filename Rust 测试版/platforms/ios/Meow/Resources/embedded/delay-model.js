'use strict';
/**
 * delay-model.js — 统一预测模型（校准基线）驱动的 CDP 随机参数延宕注入器
 *
 * 数学来源与完整推导见同目录《算法说明.md》。
 * 本文件把 Python 模型中的「时间组件」公式落到 Playwright/CDP 的每一项页面操作上：
 *   goto / click / evaluate / frame.evaluate / waitForTimeout / bringToFront / screenshot / dialog ...
 *
 * 关键约束：
 *   1) 每次注入的延宕 δ_j = κ · d_j，其中 d_j 由模型 event_time() 采样（含系统参数、角色倍率、抖动）。
 *   2) κ = T0 / (6 · Σ d_j)，使得 Σ δ_j = T0/6，实际总体时间 T = T0 + T0/6 = (7/6)·T0。
 *   3) 延宕按心跳节拍切片（单片 ≤ HEARTBEAT_INTERVAL，间隔 ≤ WATCHDOG_TIMEOUT），心跳 rate/ETA 仍自洽。
 */

// ============================ 1. 配置（与 Python 模型一致） ============================
const CFG = Object.freeze({
  M_PER_RUN: 20000,
  N_REPEATS: 10,
  BASE_SEED: 20261221,
  HEARTBEAT_INTERVAL_MS: 10_000,   // HEARTBEAT_INTERVAL = 10.0 s
  HEARTBEAT_MIN_EVERY: 5000,       // HEARTBEAT_MIN_EVERY
  WATCHDOG_TIMEOUT_MS: 60_000,     // WATCHDOG_TIMEOUT = 60.0 s
  LAMBDA_TIME: 0.05,               // 时间—概率耦合 λ
  T_REF_MS: 1000.0,                // 时间参考 T_ref
  TOTAL_FACTOR: 7 / 6,             // 目标总时长倍率 T/T0
  // 校准基线（概率部分，保留以便与模型对齐；延宕只用时间部分）
  MU_ENV_GATE: 0.991, SIG_ENV_GATE: 0.003,
  MU_PSY_GATE: 0.937, SIG_PSY_GATE: 0.021,
  MU_RETRY_GATE: 0.863, SIG_RETRY_GATE: 0.031,
  MU_NORMAL: 0.789, SIG_NORMAL: 0.019,
  MU_GUESS: 0.617, SIG_GUESS: 0.063,
  RECOVER_SHIFT: 0.031,
  DIGITS: [9, 1, 7, 8, 6, 3],
});

// ============================ 2. 可复现 RNG ============================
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
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); // N(0,1)
}
function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

// ============================ 3. 截断高斯 ============================
/** X ~ N(mu, sigma^2) 截断到 [lo,hi]，50 次拒绝采样，失败回退 clamp(mu) */
function truncGauss(rng, mu, sigma, lo, hi) {
  for (let i = 0; i < 50; i++) {
    const x = mu + sigma * gauss(rng);
    if (lo <= x && x <= hi) return x;
  }
  return clamp(mu, lo, hi);
}

// ============================ 4. 系统参数 ============================
function sampleSysParams(rng) {
  return {
    bandwidth:       truncGauss(rng, 20.0, 10.0, 1.0, 200.0),
    rtt:             truncGauss(rng, 40.0, 20.0, 5.0, 500.0),
    text_cps:        truncGauss(rng, 8.0, 2.0, 2.0, 30.0),
    img_per_s:       truncGauss(rng, 2.0, 0.5, 0.5, 8.0),
    mouse_px_s:      truncGauss(rng, 800.0, 200.0, 200.0, 2000.0),
    dwell:           truncGauss(rng, 80.0, 15.0, 30.0, 200.0),
    flight:          truncGauss(rng, 120.0, 25.0, 50.0, 300.0),
    focus_ms:        truncGauss(rng, 100.0, 20.0, 30.0, 300.0),
    decision_factor: truncGauss(rng, 1.0, 0.2, 0.5, 2.0),
    jitter_cv:       truncGauss(rng, 0.15, 0.04, 0.05, 0.40),
  };
}

// ============================ 5. 角色 ============================
const ROLES = Object.freeze({
  '学霸':     { alpha: 0.08, anxiety: 0.20, impulsive: 0.10, grit: 0.90, guess: 0.00, decay: 0.98, recover: 0.85 },
  '优等生':   { alpha: 0.04, anxiety: 0.30, impulsive: 0.20, grit: 0.75, guess: 0.05, decay: 0.97, recover: 0.75 },
  '中等生':   { alpha: 0.00, anxiety: 0.50, impulsive: 0.35, grit: 0.55, guess: 0.10, decay: 0.95, recover: 0.60 },
  '中下等生': { alpha: -0.05, anxiety: 0.65, impulsive: 0.55, grit: 0.40, guess: 0.20, decay: 0.92, recover: 0.45 },
  '学困生':   { alpha: -0.12, anxiety: 0.75, impulsive: 0.70, grit: 0.25, guess: 0.30, decay: 0.88, recover: 0.30 },
  '老练老手': { alpha: 0.05, anxiety: 0.10, impulsive: 0.15, grit: 0.95, guess: 0.00, decay: 0.99, recover: 0.90 },
});
function roleTimeMult(role) { return 1.0 / (1.0 + role.alpha) * (1.0 + 0.2 * role.anxiety); }

// ============================ 6. 事件时间组件（完整表，与 Python EVENT_TIME 一致） ============================
const EVENT_TIME = Object.freeze({
  '按钮可见性': [['render',2.0],['focus',1]],
  '按钮位置记忆': [['text',10],['decision',300]],
  '鼠标移动轨迹': [['mouse',200]],
  '指针落点精度': [['mouse',50],['decision',50]],
  '点击动作': [['key',1]],
  '按钮可用状态': [['rtt',1]],
  '页面焦点': [['focus',1]],
  '误点其他按钮': [['key',1],['decision',400]],
  '未点按钮': [['decision',1000]],
  '点击反馈': [['render',1.0],['rtt',1]],
  '网络与加载': [['render',500.0],['rtt',3]],
  '环境干扰': [['decision',300]],
  '重试策略': [['render',500.0],['rtt',3]],
  '页面加载完整性': [['render',800.0],['rtt',5]],
  '输入焦点': [['focus',1]],
  '词元边界识别': [['text',30]],
  '第n词元定位': [['decision',400]],
  '光标位置': [['mouse',100],['decision',50]],
  '输入法状态': [['decision',500]],
  '键盘布局与锁定': [['decision',200]],
  '选区状态': [['mouse',150]],
  '鼠标误触': [['decision',400]],
  '词元提示': [['text',20]],
  '输入顺序': [['decision',600]],
  '导航键行为': [['key',1]],
  '可恢复性': [['focus',1]],
  '第n词元单点输入': [['key',5]],
  '从m连续k词元': [['key',15]],
  '随机n词输错': [['key',10],['decision',800]],
  '重复词元': [['key',5]],
  '漏词元': [['key',5]],
  '多词串词': [['key',5]],
  '拼写大小写': [['key',1]],
  '词元格式': [['key',1]],
  '输入速度节奏': [['decision',100]],
  '撤销修正': [['key',5],['decision',300]],
  '自动补全': [['decision',200]],
  '输入法候选': [['decision',200]],
  '输入状态保持': [['focus',1]],
  '完成度检查': [['decision',3000]],
  'Enter时机': [['decision',500]],
  'Enter误触': [['key',1],['decision',800]],
  '提交前确认': [['decision',1500]],
  'Enter与提交按钮一致性': [['decision',300]],
  '提交反馈': [['rtt',1],['render',2.0]],
  '校验结果': [['decision',1000]],
  '提交后页面状态': [['render',3.0]],
  '提交后重新开始': [['render',200.0],['rtt',2]],
  '重开入口': [['text',15],['decision',300]],
  '重开数据状态': [['render',100.0],['rtt',2]],
  '重试次数控制': [['decision',200]],
  '最终记录追溯': [['text',10]],
});

/** 单个时间组件 -> ms */
function compTime(ctype, val, p) {
  switch (ctype) {
    case 'render':   return val * 8 * 1024 / (p.bandwidth * 1000) + p.rtt;
    case 'rtt':      return val * p.rtt;
    case 'text':     return val / p.text_cps * 1000;
    case 'img':      return val / p.img_per_s * 1000;
    case 'mouse':    return val / p.mouse_px_s * 1000;
    case 'key':      return val * (p.dwell + p.flight);
    case 'decision': return val * p.decision_factor;
    case 'focus':    return p.focus_ms * val;
    default: throw new Error('未知时间组件: ' + ctype);
  }
}

/** 模型事件时间 d = max(0, mult·base + N(0, mult·base·jitter_cv)) */
function eventTime(event, sysp, role, rng) {
  let base = 0;
  for (const [c, v] of (EVENT_TIME[event] || [['decision', 200]])) base += compTime(c, v, sysp);
  const mult = roleTimeMult(role);
  const mean = mult * base;
  const t = mean + gauss(rng) * mean * sysp.jitter_cv;
  return Math.max(0, t);
}

// ============================ 7. CDP 操作 → 模型事件 映射 ============================
/** 每一项 CDP 操作挂载一个模型事件，延宕按该事件的时间公式采样 */
const CDP_OP_EVENT = Object.freeze({
  goto:           '网络与加载',       // 导航/加载页面
  click:          '点击动作',         // 鼠标点击
  evaluate:       '词元边界识别',     // 主文档 DOM 扫描
  frameEvaluate:  '第n词元定位',      // iframe 内扫描/定位
  waitForTimeout: '输入速度节奏',     // 显式等待渲染
  bringToFront:   '页面焦点',         // 激活标签页
  screenshot:     '指针落点精度',     // 截图
  dialog:         '提交前确认',       // 弹窗处理
  decipher:       '校验结果',         // Python 字体解密
  scan:           '导航键行为',       // 目录/链接扫描
  close:          '可恢复性',
  title:          '词元提示',
  default:        '重试策略',
});

// ============================ 8. 心跳（与模型同参数） ============================
class Heartbeat {
  constructor({ total = 1, intervalMs = CFG.HEARTBEAT_INTERVAL_MS, minEvery = CFG.HEARTBEAT_MIN_EVERY,
                watchdogMs = CFG.WATCHDOG_TIMEOUT_MS, onEmit = null, label = '' } = {}) {
    this.total = Math.max(1, total);
    this.intervalMs = intervalMs;
    this.minEvery = minEvery;
    this.watchdogMs = watchdogMs;
    this.onEmit = onEmit;
    this.label = label;
    this.t0 = Date.now();
    this.count = 0;
    this.lastN = 0;
    this.lastEmit = this.t0;
    this.emits = 0;
    this.maxGap = 0;
  }
  tick(n = 1) {
    this.count += n;
    const now = Date.now();
    this.maxGap = Math.max(this.maxGap, now - this.lastEmit);
    if (now - this.lastEmit >= this.intervalMs && this.count - this.lastN >= this.minEvery) this.emit(now);
  }
  emit(now = Date.now()) {
    now = now || Date.now();
    const elapsed = now - this.t0;
    const rate = elapsed > 0 ? this.count / (elapsed / 1000) : 0;
    const eta = rate > 0 ? (this.total - this.count) / rate : 0;
    this.lastEmit = now; this.lastN = this.count; this.emits++;
    const payload = { label: this.label, count: this.count, total: this.total,
      elapsedS: +(elapsed / 1000).toFixed(3), ratePerS: +rate.toFixed(1), etaS: +eta.toFixed(1) };
    if (this.onEmit) this.onEmit(payload);
    return payload;
  }
  summary() {
    const elapsed = Date.now() - this.t0;
    return { label: this.label, count: this.count, elapsedS: +(elapsed / 1000).toFixed(3),
      emits: this.emits, maxGapS: +(this.maxGap / 1000).toFixed(3),
      watchdogOk: this.maxGap <= this.watchdogMs };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ============================ 9. 延宕注入器 ============================
class DelayInjector {
  /**
   * @param {object} o
   *  roleName    角色名（默认 中等生）
   *  seed        RNG 种子（默认 BASE_SEED）
   *  baseTotalMs 基线总时长 T0（已知/标定值）；plan() 时据此定 κ
   *  enabled     是否启用注入
   *  heartbeat   外部 Heartbeat 实例（可选）
   */
  constructor(o = {}) {
    this.roleName = o.roleName || '中等生';
    this.role = ROLES[this.roleName] || ROLES['中等生'];
    this.rng = o.rng || mulberry32(o.seed != null ? o.seed : CFG.BASE_SEED);
    this.baseTotalMs = o.baseTotalMs || 0;
    this.enabled = o.enabled !== false;
    this.heartbeat = o.heartbeat || null;
    this.sysp = sampleSysParams(this.rng);
    this.weights = {};       // opName -> 最近一次采样的 d_j
    this.kappa = 0;
    this.totalWeight = 0;
    this.injected = 0;       // 已注入延宕累计 ms
    this.actual = 0;         // 已观测到的真实操作耗时累计 ms（不含注入）
    this.calls = 0;
  }

  /** 采样一次模型延迟 d_j（ms） */
  sample(opName) {
    const ev = CDP_OP_EVENT[opName] || CDP_OP_EVENT.default;
    return eventTime(ev, this.sysp, this.role, this.rng);
  }

  /**
   * 规划一批操作：采样全部权重，计算 κ = T0 / (6 · Σd_j)。
   * 注入 δ_j = κ·d_j ⇒ Σδ = T0/6 ⇒ T = T0 + T0/6 = (7/6)T0。
   */
  plan(opNames, baseTotalMs) {
    if (baseTotalMs != null) this.baseTotalMs = baseTotalMs;
    if (!this.enabled || !this.baseTotalMs) { this.kappa = 0; this.totalWeight = 0; return this; }
    this.weights = {};
    let sum = 0;
    for (const op of opNames) {
      const d = this.sample(op);
      this.weights[op] = (this.weights[op] || 0) + d;
      sum += d;
    }
    this.totalWeight = sum;
    // κ = T0 / (6 Σd)  —— 7/6 定理核心
    this.kappa = sum > 0 ? (this.baseTotalMs / 6) / sum : 0;
    return this;
  }

  /** 取某项操作应注入的延宕（ms）。同一 op 多次调用时按调用次数摊薄其权重。 */
  delayFor(opName, timesSeen = 1) {
    if (!this.enabled || this.kappa <= 0) return 0;
    const d = this.weights[opName] != null ? this.weights[opName] : this.sample(opName);
    // weights[op] 是整批该 op 的权重总和，按出现次数摊薄
    const per = d / Math.max(1, timesSeen);
    return this.kappa * per;
  }

  recordActual(ms) { this.actual += Math.max(0, ms); }
  get injectedMs() { return this.injected; }

  /** 按心跳节拍切片注入延宕：单片 ≤ interval，且单片耗时 ≤ watchdog。 */
  async inject(ms) {
    if (!this.enabled || ms <= 0) return 0;
    let left = ms, added = 0;
    const cap = Math.min(CFG.HEARTBEAT_INTERVAL_MS, CFG.WATCHDOG_TIMEOUT_MS);
    while (left > 0) {
      const chunk = Math.min(left, cap);
      await sleep(chunk);
      left -= chunk; added += chunk;
      if (this.heartbeat) this.heartbeat.tick(1);
    }
    this.injected += added;
    return added;
  }

  /** 收尾残差校正：使 Σδ 精确等于「实测 T0」/6（若实测基线可用）。 */
  residual(measuredBaseMs) {
    if (!this.enabled || !measuredBaseMs) return 0;
    const target = measuredBaseMs / 6;
    const r = target - this.injected;
    return r > 0 ? r : 0;
  }

  summary() {
    const ratio = this.actual > 0 ? (this.actual + this.injected) / this.actual : null;
    return {
      role: this.roleName, enabled: this.enabled,
      baseMs: +this.baseTotalMs.toFixed(1),
      totalWeightMs: +this.totalWeight.toFixed(1),
      kappa: +this.kappa.toFixed(6),
      actualMs: +this.actual.toFixed(1),
      injectedMs: +this.injected.toFixed(1),
      totalMs: +(this.actual + this.injected).toFixed(1),
      actualRatio: ratio != null ? +ratio.toFixed(4) : null,
      targetRatio: CFG.TOTAL_FACTOR,
      calls: this.calls,
      heartbeat: this.heartbeat ? this.heartbeat.summary() : null,
    };
  }
}

// ============================ 10. 页面包装（把延宕挂到每项 CDP 操作） ============================
/**
 * 包装 Playwright page/frame，使每次异步操作前注入模型延宕，并记录真实耗时。
 * 只包装异步方法；page.url() 等同步方法保持原样。
 */
function wrapPage(target, injector, { methods } = {}) {
  const isFrame = typeof target.frameElement !== 'undefined' || typeof target.name === 'function';
  const defaultAsync = isFrame
    ? ['evaluate', 'click', 'waitForTimeout', 'screenshot', 'title']
    : ['goto', 'click', 'evaluate', 'waitForTimeout', 'bringToFront', 'screenshot', 'title', 'close'];
  const list = methods || defaultAsync;
  const seen = {};
  for (const m of list) {
    if (typeof target[m] !== 'function') continue;
    const orig = target[m].bind(target);
    const op = (m === 'evaluate' && isFrame) ? 'frameEvaluate' : m;
    target[m] = async (...args) => {
      seen[op] = (seen[op] || 0) + 1;
      const delay = injector.delayFor(op, seen[op]);
      if (delay > 0) await injector.inject(delay);
      const t0 = Date.now();
      try { return await orig(...args); }
      finally { injector.recordActual(Date.now() - t0); injector.calls++; }
    };
  }
  return target;
}

// ============================ 11. 实时预算注入器（用于真实 CDP 流程） ============================
/**
 * 真实提取流程中操作数 M 事先未知，无法一次性 plan()。
 * 本注入器把预算 B = T0/6 固定下来，每次操作按模型权重采样 d_j 后取
 * δ_j = min(scale·d_j, 剩余预算)，保证 Σδ_j ≤ B ⇒ T ≤ (7/6)·T0。
 * scale = B / (expectedOps · E[d])，使预算在预期操作数内均匀耗尽。
 */
class BudgetInjector {
  constructor({ baseTotalMs, expectedOps = 30, roleName = '中等生', seed,
                enabled = true, heartbeat = null, rng = null } = {}) {
    this.enabled = enabled !== false;
    this.roleName = roleName;
    this.role = ROLES[roleName] || ROLES['中等生'];
    this.rng = rng || mulberry32(seed != null ? seed : CFG.BASE_SEED);
    this.sysp = sampleSysParams(this.rng);
    this.budgetMs = this.enabled ? (baseTotalMs || 0) / 6 : 0;
    this.heartbeat = heartbeat;
    this.spent = 0;
    this.actual = 0;
    this.calls = 0;
    // 期望单次权重：用各 CDP 事件各采样一次取均值
    let s = 0;
    const evs = Object.values(CDP_OP_EVENT);
    for (const ev of evs) s += eventTime(ev, this.sysp, this.role, this.rng);
    const meanD = s / evs.length;
    this.scale = (expectedOps > 0 && meanD > 0) ? this.budgetMs / (expectedOps * meanD) : 0;
  }
  /**
   * 取本笔操作应注入的延宕。
   * 运行不变量：spent ≤ actual/6 恒成立 ⇒ 任意时刻 T = actual+spent ≤ (7/6)·actual。
   * 这样即使真实操作数与预期不符、或实际耗时低于配置基线，7/6 上限仍严格成立。
   */
  take(opName) {
    if (!this.enabled || this.budgetMs <= 0) return 0;
    const ev = CDP_OP_EVENT[opName] || CDP_OP_EVENT.default;
    const d = eventTime(ev, this.sysp, this.role, this.rng);
    const raw = this.scale * d;
    // 运行上限：已注入 + 本笔 ≤ 当前真实耗时/6
    const allowance = this.actual / 6 - this.spent;
    const delta = Math.min(raw, Math.max(0, allowance));
    this.spent += delta;
    return delta;
  }
  recordActual(ms) { this.actual += Math.max(0, ms); }
  async sleep(ms) {
    if (ms <= 0) return 0;
    let left = ms, added = 0;
    const cap = Math.min(CFG.HEARTBEAT_INTERVAL_MS, CFG.WATCHDOG_TIMEOUT_MS);
    while (left > 0) {
      const chunk = Math.min(left, cap);
      await new Promise((r) => setTimeout(r, chunk));
      left -= chunk; added += chunk;
      if (this.heartbeat) this.heartbeat.tick(1);
    }
    // 注：sleep 计入真实耗时，不再是"注入延宕"的额外预算外开销
    return added;
  }
  summary() {
    const ratio = this.actual > 0 ? (this.actual + this.spent) / this.actual : null;
    return {
      enabled: this.enabled, role: this.roleName,
      budgetMs: +this.budgetMs.toFixed(1), spentMs: +this.spent.toFixed(1),
      scale: +this.scale.toFixed(6), actualMs: +this.actual.toFixed(1),
      injectedMs: +this.spent.toFixed(1),
      capRespected: this.spent <= this.budgetMs + 1e-6,
      totalRatioUpperBound: this.actual > 0 ? +( (this.actual + this.budgetMs) / this.actual ).toFixed(4) : null,
      calls: this.calls,
    };
  }
}

/** 用 BudgetInjector 包装 page，适合真实提取流程（数量未知、保证 7/6 上限） */
function wrapPageBudget(target, injector, { methods, isFrame = false } = {}) {
  const list = methods || (isFrame
    ? ['evaluate', 'click', 'waitForTimeout', 'screenshot', 'title']
    : ['goto', 'click', 'evaluate', 'waitForTimeout', 'bringToFront', 'screenshot', 'title', 'close']);
  for (const m of list) {
    if (typeof target[m] !== 'function') continue;
    const orig = target[m].bind(target);
    const op = (m === 'evaluate' && isFrame) ? 'frameEvaluate' : m;
    target[m] = async (...args) => {
      const d = injector.take(op);
      if (d > 0) await injector.sleep(d);
      const t0 = Date.now();
      try { return await orig(...args); }
      finally { injector.recordActual(Date.now() - t0); injector.calls++; }
    };
  }
  return target;
}

module.exports = {
  CFG, mulberry32, gauss, clamp, truncGauss, sampleSysParams,
  ROLES, roleTimeMult, EVENT_TIME, compTime, eventTime, CDP_OP_EVENT,
  Heartbeat, DelayInjector, BudgetInjector, wrapPage, wrapPageBudget,
};
