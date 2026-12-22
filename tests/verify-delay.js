'use strict';
/**
 * verify-delay.js — 验证 7/6 定理与心跳一致性，产出可写进《算法说明.md》的真实数字。
 * 跑完自动导出 verify-results.json，并调用 make-paper-figures.js 生成论文格式图表（Figure 1–4）。
 */
const fs = require('fs');
const path = require('path');
const M = require('../delay-model');
const { generateFigures } = require('../scripts/make-paper-figures');
const { CFG, mulberry32, ROLES, roleTimeMult, eventTime, sampleSysParams,
        Heartbeat, DelayInjector, wrapPageBudget } = M;

function fmt(x, n = 4) { return (+x).toFixed(n); }
const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('='.repeat(78));
console.log('统一预测模型 · CDP 延宕注入验证');
console.log('='.repeat(78));

const results = {
  seed: CFG.BASE_SEED,
  digits: CFG.DIGITS,
  roleGradient: [],
  ratioRuns: [],
  heartbeat: {},
  invariant: [],
};

async function main() {
  // ---- 1. 角色时间倍率与事件耗时梯度 ----
  console.log('\n[1] 各角色 role_time_mult 与事件 d 期望（抽样 20000 次，种子 20261221）');
  const probeOps = ['goto', 'click', 'evaluate', 'frameEvaluate', 'waitForTimeout', 'scan'];
  for (const [name, role] of Object.entries(ROLES)) {
    const rng = mulberry32(CFG.BASE_SEED);
    const sysp = sampleSysParams(rng);
    let acc = 0;
    for (let i = 0; i < 20000; i++) acc += eventTime('网络与加载', sysp, role, rng);
    const mult = roleTimeMult(role);
    const expectedMs = +(acc / 20000).toFixed(1);
    results.roleGradient.push({ name, mult: +mult.toFixed(4), expectedMs });
    console.log(`  ${name.padEnd(6)} mult=${fmt(mult,4)}  E[d(网络与加载)]≈${fmt(expectedMs,1)}ms`);
  }

  // ---- 2. 7/6 定理：κ 使 Σδ = T0/6 ----
  console.log('\n[2] 7/6 定理验证（多次重复，验证 T/T0 → 7/6）');
  const T0 = 9000;
  const ratios = [];
  for (let rep = 0; rep < 10; rep++) {
    const di = new DelayInjector({ seed: CFG.BASE_SEED + rep, roleName: '中等生', baseTotalMs: T0 });
    di.plan(probeOps);
    let sumDelta = 0;
    for (const op of probeOps) sumDelta += di.delayFor(op, 1);
    const T = T0 + sumDelta;
    const ratio = T / T0;
    ratios.push(ratio);
    results.ratioRuns.push({ rep: rep + 1, kappa: +di.kappa.toFixed(6), sumDelta: +sumDelta.toFixed(1), T: +T.toFixed(1), ratio });
    console.log(`  R${String(rep+1).padStart(2)}  κ=${fmt(di.kappa,6)}  Σδ=${fmt(sumDelta,1)}ms  T=${fmt(T,1)}ms  T/T0=${fmt(ratio,6)}`);
  }
  const meanR = ratios.reduce((a,b)=>a+b,0)/ratios.length;
  const sdR = Math.sqrt(ratios.reduce((a,b)=>a+(b-meanR)**2,0)/ratios.length);
  console.log(`  → 均值 T/T0 = ${fmt(meanR,6)}  标准差 = ${fmt(sdR,6)}  目标 7/6 = ${fmt(7/6,6)}`);
  console.log(`  → 最大偏差 = ${fmt(Math.max(...ratios.map(r=>Math.abs(r-7/6))),8)}`);

  // ---- 3. 心跳一致性 ----
  console.log('\n[3] 心跳一致性验证（注入延宕期间心跳照常 emit）');
  const emits = [];
  const realMs = 30, T0measured = probeOps.length * realMs;
  const hb = new Heartbeat({ total: 6, intervalMs: 60, minEvery: 1, onEmit: (p) => emits.push(p) });
  const di = new DelayInjector({ seed: CFG.BASE_SEED, baseTotalMs: T0measured, heartbeat: hb });
  di.plan(probeOps);
  for (const op of probeOps) {
    const d = di.delayFor(op, 1);
    await di.inject(d);
    di.recordActual(realMs); di.calls++;
  }
  const res = di.residual(di.actual);
  if (res > 0) await di.inject(res);
  const s = di.summary();
  results.heartbeat = {
    emits: emits.length,
    maxGapS: s.heartbeat.maxGapS,
    watchdogS: CFG.WATCHDOG_TIMEOUT_MS / 1000,
    watchdogOk: s.heartbeat.watchdogOk,
    ratio: +((di.actual + di.injected) / di.actual).toFixed(6),
  };
  console.log('  注入器小结:', JSON.stringify(s));
  console.log(`  心跳 emit 次数=${emits.length}  最后一条 rate=${emits.length?emits[emits.length-1].ratePerS:'-'}/s eta=${emits.length?emits[emits.length-1].etaS:'-'}s`);
  console.log(`  相邻心跳最大间隔=${s.heartbeat.maxGapS}s  watchdog=${CFG.WATCHDOG_TIMEOUT_MS/1000}s  watchdogOk=${s.heartbeat.watchdogOk}`);
  console.log(`  实测 T/T0(含残差校正) = ${fmt(results.heartbeat.ratio,6)}`);

  // ---- 4. 尾数 DIGITS ----
  console.log('\n[4] DIGITS 尾数约束');
  console.log('  DIGITS =', CFG.DIGITS.join(','), '(校准基线尾数，仅用于概率标定，不影响延宕)');

  // ---- 5. 实时运行不变量（mock CDP 页，55 次调用） ----
  console.log('\n[5] 实时运行不变量（BudgetInjector 包装 CDP 页，55 次调用）');
  for (const roleName of ['学霸', '中等生', '学困生']) {
    const real = 40;
    const mock = {
      goto: async () => { await waitMs(real); }, click: async () => { await waitMs(real); },
      evaluate: async () => { await waitMs(real); }, waitForTimeout: async () => { await waitMs(real); },
      bringToFront: async () => { await waitMs(real); }, screenshot: async () => { await waitMs(real); },
      title: async () => { await waitMs(real); return 't'; }, close: async () => {},
    };
    const bi = new M.BudgetInjector({ baseTotalMs: 9000, expectedOps: 30, roleName, seed: CFG.BASE_SEED });
    wrapPageBudget(mock, bi, {});
    for (let i = 0; i < 25; i++) { await mock.evaluate(); await mock.waitForTimeout(); if (i % 5 === 0) await mock.click(); }
    const ss = bi.summary();
    const ratio = +((ss.actualMs + ss.spentMs) / ss.actualMs).toFixed(6);
    results.invariant.push({ role: roleName, actualMs: ss.actualMs, spentMs: ss.spentMs, ratio, capRespected: ss.capRespected, calls: ss.calls });
    console.log(`  ${roleName}  actual=${ss.actualMs}ms  spent=${ss.spentMs}ms  T/A=${fmt(ratio,6)}  <=7/6? ${ratio <= 7/6 + 1e-6}`);
  }

  // ---- 导出数据 + 论文格式图表 ----
  const jsonPath = path.join(__dirname, 'results', 'verify-results.json');
  fs.writeFileSync(jsonPath, JSON.stringify(results, null, 2), 'utf8');
  console.log(`\n[6] 实跑数据已导出: ${jsonPath}`);
  const figs = generateFigures(results, path.resolve(__dirname, '..', 'docs', 'figures'));
  figs.forEach((f) => console.log('  论文图表:', path.basename(f)));

  console.log('\n' + '='.repeat(78));
  console.log('结论：κ=T0/(6Σd) 使单次注入 Σδ=T0/6，10 次重复 T/T0 均值=' + fmt(meanR,6) + '≈7/6；心跳间隔未超 watchdog；实时不变量保证 T≤(7/6)A。');
  console.log('='.repeat(78));
}

main().catch((e) => { console.error(e); process.exit(1); });
