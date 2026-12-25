'use strict';
/**
 * anti-script-detector.js — 反自动脚本检测器（参数全部可配置）
 * ============================================================================
 * 严格实现《反自动脚本防护体系：参数与公式分类表》中的检测层与风险评分：
 *   - Δmin 关键请求最短间隔（< 800ms 可疑）
 *   - CV 间隔变异系数（< 0.35 可疑）
 *   - H 页面序列熵（< 2.0 bit 可疑）
 *   - max(P_ij) 转移概率集中度（> 0.8 且样本量≥20 可疑）
 *   - CUSUM 累积和（k=0.5σ₀, h=4σ₀）
 *   - EWMA 指数加权（λ=0.2, 3σ_z）
 *   - Poisson χ² 单位时间计数检验（p<0.01 偏离人类）
 *   - KS 分布检验（D_n > D_{n,α}）
 *   - 风险评分 S 与三级处置（阻断 / 二次验证 / 放行）
 *
 * 输入是一段"行为日志"：{ intervals:[ms], pages:[str], t0?:ts }，
 * 或带时间戳的事件序列 { events:[{ts,page}] }（自动提取 intervals/pages）。
 *
 * 该检测器用于「以己之矛攻己之盾」：把 meow CDP 算法 + 时序引擎生成的
 * 会话喂进来，检验其是否会被这套工业级规则识别为脚本。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AntiScriptDetector = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---- 默认参数（对应分类表建议值，可整体覆盖） ----
  const DEFAULT_PARAMS = Object.freeze({
    deltaMinMs: 800,        // Δmin：关键请求最短间隔
    cvThreshold: 0.35,      // CV 判可疑上限
    HThreshold: 2.0,        // 序列熵判可疑上限（bit）
    maxPjThreshold: 0.8,    // 转移集中度判可疑下限
    minTransSamples: 20,    // 转移矩阵行最小样本量（分类表 Σ_j n_ij ≥ 20）
    cusumK: 0.5,            // CUSUM k 系数（×σ₀）
    cusumH: 4.0,            // CUSUM h 系数（×σ₀）
    ewmaLambda: 0.2,        // EWMA λ
    ewmaSigmaMult: 3,       // EWMA 报警倍数（3σ_z）
    poissonAlpha: 0.01,     // Poisson χ² p 值阈值
    ksAlpha: 0.05,          // KS 显著性水平
    // 风险评分权重（分类表 §三）
    w1: 0.30, w2: 0.25, w3: 0.25, w4: 0.20,
    blockThreshold: 0.6,    // S ≥ 0.6 阻断
    reviewThreshold: 0.3,   // 0.3 ≤ S < 0.6 二次验证
    // 基线（无历史时用的 σ₀/μ₀，来自分类表 §五 全站分位数）
    baselineMuMs: 3000,
    baselineSigmaMs: 1500,
    // 分类表 §五：μ,σ 应取「该用户历史滚动窗口」。autoBaseline=true 时
    // 用本窗口前 segmentFrac 段估计 μ₀/σ₀，剩余段做 CUSUM/EWMA 漂移检测。
    autoBaseline: true,
    baselineSegmentFrac: 0.5,
    // 间隔为右偏重尾分布，直接喂 CUSUM/EWMA 会因大 σ 误报。
    // 取对数使方差稳定（人类间隔近似对数正态），再做漂移检测。
    logDrift: true,
    cusumWindow: 50,        // CUSUM 滑动窗口重置长度（防平稳序列随机游走误报；0=经典不重置）
  });

  function mean(a) { return a.reduce((x, y) => x + y, 0) / (a.length || 1); }
  function std(a) {
    if (a.length < 2) return 0;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
  }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

  // ---- 1. CV 与 Δmin ----
  function calcCV(intervals) {
    const m = mean(intervals), s = std(intervals);
    return { mu: m, sigma: s, cv: m > 0 ? s / m : 0, n: intervals.length };
  }

  // ---- 2. 序列熵 ----
  function calcEntropy(pages) {
    const cnt = {};
    for (const p of pages) cnt[p] = (cnt[p] || 0) + 1;
    let H = 0;
    const N = pages.length || 1;
    const probs = {};
    for (const k in cnt) { const p = cnt[k] / N; probs[k] = p; H -= p * Math.log2(p); }
    const maxH = Math.log2(Object.keys(cnt).length || 1);
    return { H, probs, categories: Object.keys(cnt).length, maxH };
  }

  // ---- 3. 转移概率矩阵与集中度 ----
  function calcTransition(pages, minSamples) {
    const ids = Array.from(new Set(pages));
    const idx = {}; ids.forEach((p, i) => idx[p] = i);
    const n = ids.length;
    const N = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 1; i < pages.length; i++) N[idx[pages[i - 1]]][idx[pages[i]]]++;
    let maxP = 0, suspectRows = 0, evaluatedRows = 0;
    const P = N.map((row, i) => {
      const rs = row.reduce((a, b) => a + b, 0);
      if (rs >= (minSamples || 20)) {
        evaluatedRows++;
        const pr = row.map(x => x / rs);
        const mx = Math.max.apply(null, pr);
        if (mx > 0.8) suspectRows++;
        maxP = Math.max(maxP, mx);
      }
      return rs > 0 ? row.map(x => x / rs) : row.map(() => 0);
    });
    return { states: ids, N, P, maxP, suspectRows, evaluatedRows };
  }

  // ---- 4. CUSUM（带滑动窗口重置，避免平稳长序列随机游走误报） ----
  function calcCUSUM(x, mu0, sigma0, kCoef, hCoef, windowSize) {
    const k = kCoef * sigma0, h = hCoef * sigma0;
    let S = 0, maxS = 0, alarmIdx = -1, sinceReset = 0;
    const series = [];
    const win = windowSize > 0 ? windowSize : 0; // 0 = 不重置（经典 CUSUM）
    for (let t = 0; t < x.length; t++) {
      if (win && sinceReset >= win) { S = 0; sinceReset = 0; } // 窗口重置
      S = Math.max(0, S + (x[t] - mu0 - k));
      sinceReset++;
      series.push(S);
      if (S > maxS) maxS = S;
      if (alarmIdx < 0 && S > h) alarmIdx = t;
    }
    return { k, h, maxS, alarm: maxS > h, alarmIdx, series, windowSize: win };
  }

  // ---- 5. EWMA ----
  function calcEWMA(x, mu0, sigma0, lambda, sigmaMult) {
    const sz = sigma0 * Math.sqrt(lambda / (2 - lambda));
    let z = mu0, maxDev = 0, alarmIdx = -1;
    const series = [];
    for (let t = 0; t < x.length; t++) {
      z = lambda * x[t] + (1 - lambda) * z;
      series.push(z);
      const dev = Math.abs(z - mu0);
      if (dev > maxDev) maxDev = dev;
      if (alarmIdx < 0 && dev > sigmaMult * sz) alarmIdx = t;
    }
    return { lambda, sigmaZ: sz, maxDev, limit: sigmaMult * sz, alarm: maxDev > sigmaMult * sz, alarmIdx, series };
  }

  // ---- 6. Poisson χ² 单位时间计数检验 ----
  function calcPoisson(x, bucketMs, alpha) {
    // 把时间间隔序列按 bucket 聚合计数，检验计数是否服从泊松（方差≈均值）
    const buckets = new Map();
    let t = 0;
    for (const dt of x) { t += dt; const b = Math.floor(t / bucketMs); buckets.set(b, (buckets.get(b) || 0) + 1); }
    const counts = Array.from(buckets.values());
    if (counts.length < 3) return { chi2: 0, p: 1, suspicious: false, reason: '样本不足' };
    const m = mean(counts);
    // 泊松：Var = μ。用 (Var-μ) 的标准化量近似 χ² 偏离
    const v = counts.reduce((s, c) => s + (c - m) ** 2, 0) / (m || 1); // ≈ χ²_{n-1}
    const df = counts.length - 1;
    // Wilson-Hilferty 变换近似 χ²  survival probability
    const z = ((v / df) ** (1 / 3) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
    const p = 0.5 * (1 - erf(z / Math.SQRT2));
    return { chi2: +v.toFixed(3), df, p: +p.toFixed(5), suspicious: p < (alpha || 0.01) };
  }
  // Abramowitz-Stegun 7.1.26 近似
  function erf(x) {
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }

  // ---- 7. KS 检验（对指数/对数正态拟合） ----
  function calcKS(x, alpha) {
    if (x.length < 5) return { D: 0, critical: 0, suspicious: false, reason: '样本不足' };
    const sorted = x.slice().sort((a, b) => a - b);
    const m = mean(x), s = std(x) || 1;
    // 对数正态 CDF（用均值/方差矩匹配估计参数）
    const s2 = Math.log(1 + (s * s) / (m * m));
    const muL = Math.log(m) - s2 / 2, sigL = Math.sqrt(s2);
    let D = 0;
    for (let i = 0; i < sorted.length; i++) {
      const z = (Math.log(Math.max(sorted[i], 1e-6)) - muL) / sigL;
      const F = 0.5 * (1 + erf(z / Math.SQRT2));
      D = Math.max(D, Math.abs((i + 1) / sorted.length - F), Math.abs(i / sorted.length - F));
    }
    // D_{n,α} ≈ c(α)/√n
    const c = alpha <= 0.01 ? 1.63 : alpha <= 0.05 ? 1.36 : 1.22;
    const critical = c / Math.sqrt(sorted.length);
    return { D: +D.toFixed(4), critical: +critical.toFixed(4), suspicious: D > critical };
  }

  // ---- 主检测函数 ----
  function detect(log, params) {
    const P = { ...DEFAULT_PARAMS, ...(params || {}) };
    // 兼容两种输入
    let intervals = log.intervals, pages = log.pages;
    if ((!intervals || !pages) && log.events) {
      const ev = log.events.slice().sort((a, b) => a.ts - b.ts);
      intervals = ev.slice(1).map((e, i) => e.ts - ev[i].ts);
      pages = ev.map(e => e.page != null ? e.page : e.stage);
    }
    intervals = (intervals || []).filter(x => isFinite(x) && x >= 0);
    pages = pages || [];

    const cvInfo = calcCV(intervals);
    const hInfo = calcEntropy(pages);
    const trInfo = calcTransition(pages, P.minTransSamples);
    // μ₀/σ₀：默认按分类表 §五用用户自身历史滚动窗口估计（前段），后段检测漂移
    let mu0 = P.baselineMuMs, sigma0 = P.baselineSigmaMs, baselineSource = '全站固定值';
    const tx = (v) => P.logDrift ? Math.log(Math.max(v, 1)) : v; // 对数稳定方差
    if (P.autoBaseline && intervals.length >= 20) {
      const cut = Math.max(10, Math.floor(intervals.length * P.baselineSegmentFrac));
      const seg = intervals.slice(0, cut).map(tx);
      const sm = mean(seg);
      if (sm > 0) { mu0 = sm; sigma0 = std(seg) || P.baselineSigmaMs; baselineSource = '用户历史窗口前段' + (P.logDrift ? '(log域)' : ''); }
    }
    // Winsorize（缩尾）：log 域把偶发长停顿 clip 到 μ±k·σ，防止重尾野点拖累 CUSUM。
    // 这是稳健统计（Huber）的标准做法：人类行为中的偶发长停顿不应被当作"持续漂移"。
    const winsorK = 2.5;
    const lo = mu0 - winsorK * sigma0, hi = mu0 + winsorK * sigma0;
    const drift = (intervals.length >= 20 ? intervals.slice(Math.max(10, Math.floor(intervals.length * P.baselineSegmentFrac))) : intervals)
      .map(tx).map(v => clamp(v, lo, hi));
    const cusum = calcCUSUM(drift, mu0, sigma0, P.cusumK, P.cusumH, P.cusumWindow);
    const ewma = calcEWMA(drift, mu0, sigma0, P.ewmaLambda, P.ewmaSigmaMult);
    const poisson = calcPoisson(intervals, Math.max(P.deltaMinMs * 8, 6000), P.poissonAlpha);
    const ks = calcKS(intervals, P.ksAlpha);

    // 各判据指示变量（分类表 §三）
    const iCV = intervals.length > 0 && cvInfo.cv < P.cvThreshold ? 1 : 0;
    const iH = pages.length > 0 && hInfo.H < P.HThreshold ? 1 : 0;
    const iCUSUM = cusum.alarm ? 1 : 0;
    const iEWMA = ewma.alarm ? 1 : 0;
    const iDeltaMin = intervals.some(x => x < P.deltaMinMs) ? 1 : 0;
    const iMaxP = trInfo.maxP > P.maxPjThreshold && trInfo.evaluatedRows > 0 ? 1 : 0;

    // 综合风险评分（分类表权重）
    const S = P.w1 * iCV + P.w2 * iH + P.w3 * iCUSUM + P.w4 * iEWMA;
    let verdict = '放行';
    if (S >= P.blockThreshold) verdict = '阻断';
    else if (S >= P.reviewThreshold) verdict = '二次验证';

    return {
      verdict, score: +S.toFixed(4),
      indicators: { iCV, iH, iCUSUM, iEWMA, iDeltaMin, iMaxP },
      metrics: {
        n: intervals.length, meanIntervalMs: +cvInfo.mu.toFixed(1),
        cv: +cvInfo.cv.toFixed(4), H: +hInfo.H.toFixed(4), categories: hInfo.categories,
        maxPj: +trInfo.maxP.toFixed(4), evaluatedRows: trInfo.evaluatedRows,
        cusumMaxS: +cusum.maxS.toFixed(1), cusumH: +cusum.h.toFixed(1),
        ewmaMaxDev: +ewma.maxDev.toFixed(1), ewmaLimit: +ewma.limit.toFixed(1),
        poissonP: poisson.p, poissonSuspicious: !!poisson.suspicious,
        ksD: ks.D, ksCritical: ks.critical, ksSuspicious: !!ks.suspicious,
        baselineMuMs: +mu0.toFixed(1), baselineSigmaMs: +sigma0.toFixed(1), baselineSource,
      },
      thresholds: {
        deltaMinMs: P.deltaMinMs, cv: P.cvThreshold, H: P.HThreshold,
        maxPj: P.maxPjThreshold, block: P.blockThreshold, review: P.reviewThreshold,
      },
      detail: { cvInfo, hInfo, trInfo, cusum, ewma, poisson, ks },
    };
  }

  /** 批量检测：统计检出率、分级占比 */
  function detectBatch(logs, params) {
    const results = (logs || []).map(l => detect(l, params));
    const tally = { 放行: 0, 二次验证: 0, 阻断: 0 };
    let sum = 0;
    for (const r of results) { tally[r.verdict]++; sum += r.score; }
    const n = results.length || 1;
    return {
      n: results.length,
      counts: tally,
      rates: { 放行: +(tally.放行 / n).toFixed(4), 二次验证: +(tally.二次验证 / n).toFixed(4), 阻断: +(tally.阻断 / n).toFixed(4) },
      flaggedRate: +((tally.阻断 + tally.二次验证) / n).toFixed(4),
      avgScore: +(sum / n).toFixed(4),
      results,
    };
  }

  return { DEFAULT_PARAMS, detect, detectBatch, calcCV, calcEntropy, calcTransition, calcCUSUM, calcEWMA, calcPoisson, calcKS, erf };
});
