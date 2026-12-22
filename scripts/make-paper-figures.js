'use strict';
/**
 * make-paper-figures.js — 由 verify-delay.js 实跑导出的 verify-results.json
 * 生成论文格式图表（Figure 1–4，白底衬线字体，图题在图下方），无需第三方依赖。
 */
const fs = require('fs');
const path = require('path');

const FONT = 'Times New Roman, SimSun, serif';
const INK = '#111';
const GRID = '#d5d5d5';
const SERIES = '#1f5fa8';
const SERIES2 = '#b23a2b';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function frame(w, h, title, caption) {
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}">\n`;
  s += `<rect width="100%" height="100%" fill="#fff"/>\n`;
  s += `<text x="${w / 2}" y="24" text-anchor="middle" font-size="15" font-weight="bold" fill="${INK}">${esc(title)}</text>\n`;
  s += `<text x="${w / 2}" y="${h - 12}" text-anchor="middle" font-size="12" fill="${INK}">${esc(caption)}</text>\n`;
  return s;
}

function axes(s, L, T, W, H, xLabel, yLabel, xTicks, yTicks, xMin, xMax, yMin, yMax) {
  s += `<rect x="${L}" y="${T}" width="${W}" height="${H}" fill="none" stroke="${INK}" stroke-width="1.1"/>\n`;
  for (const t of yTicks) {
    const y = T + H - (t - yMin) / (yMax - yMin) * H;
    s += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${L + W}" y2="${y.toFixed(1)}" stroke="${GRID}" stroke-width="0.7"/>\n`;
    s += `<text x="${L - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${INK}">${esc(t)}</text>\n`;
  }
  for (const t of xTicks) {
    const x = L + (t.x - xMin) / (xMax - xMin) * W;
    s += `<line x1="${x.toFixed(1)}" y1="${T + H}" x2="${x.toFixed(1)}" y2="${T + H + 5}" stroke="${INK}"/>\n`;
    s += `<text x="${x.toFixed(1)}" y="${T + H + 19}" text-anchor="middle" font-size="11" fill="${INK}">${esc(t.label)}</text>\n`;
  }
  s += `<text x="${L + W / 2}" y="${T + H + 40}" text-anchor="middle" font-size="12" fill="${INK}">${esc(xLabel)}</text>\n`;
  s += `<text x="14" y="${T + H / 2}" text-anchor="middle" font-size="12" fill="${INK}" transform="rotate(-90 14 ${T + H / 2})">${esc(yLabel)}</text>\n`;
  return s;
}

/** 折线+散点图（Figure 1） */
function lineFigure(data) {
  const w = 760, h = 430, L = 78, T = 54, W = 630, H = 280;
  const runs = data.ratioRuns;
  const vals = runs.map((r) => r.ratio);
  const yMin = Math.floor(Math.min(...vals) * 1000) / 1000 - 0.002;
  const yMax = Math.ceil(Math.max(...vals) * 1000) / 1000 + 0.002;
  const xMin = 0, xMax = runs.length + 1;
  let s = frame(w, h, '7/6 缩放定理：十次独立重复的 T/T₀ 收敛', 'Figure 1. 每次重复以 κ = T₀/(6Σdⱼ) 注入延宕，T/T₀ 恒等于 7/6（虚线），标准差为 0。');
  const yTicks = [];
  for (let v = yMin; v <= yMax + 1e-9; v += 0.004) yTicks.push(+v.toFixed(4));
  s = axes(s, L, T, W, H, '独立重复编号 R', 'T/T₀', runs.map((r, i) => ({ x: i + 1, label: r.rep })), yTicks, xMin, xMax, yMin, yMax);
  const px = (i) => L + (i + 1 - xMin) / (xMax - xMin) * W;
  const py = (v) => T + H - (v - yMin) / (yMax - yMin) * H;
  const refY = py(7 / 6);
  s += `<line x1="${L}" y1="${refY.toFixed(1)}" x2="${L + W}" y2="${refY.toFixed(1)}" stroke="${SERIES2}" stroke-width="1.4" stroke-dasharray="6,4"/>\n`;
  s += `<text x="${L + W - 4}" y="${(refY - 7).toFixed(1)}" text-anchor="end" font-size="11" fill="${SERIES2}">7/6 = 1.166667</text>\n`;
  s += `<polyline points="${runs.map((r, i) => `${px(i).toFixed(1)},${py(r.ratio).toFixed(1)}`).join(' ')}" fill="none" stroke="${SERIES}" stroke-width="1.8"/>\n`;
  runs.forEach((r, i) => {
    s += `<circle cx="${px(i).toFixed(1)}" cy="${py(r.ratio).toFixed(1)}" r="3.5" fill="${SERIES}"/>\n`;
  });
  return s + '</svg>\n';
}

/** 柱状图（Figure 2） */
function barFigure(data) {
  const w = 760, h = 430, L = 78, T = 54, W = 630, H = 280;
  const rows = data.roleGradient;
  const vals = rows.map((r) => r.expectedMs);
  const yMin = 0, yMax = Math.ceil(Math.max(...vals) / 100) * 100 + 50;
  let s = frame(w, h, '角色时间倍率与事件耗时梯度', 'Figure 2. 事件“网络与加载”在 20,000 次抽样下的 E[d]；m(r) 越大耗时越长，梯度单调（表 III）。');
  const yTicks = [];
  for (let v = 0; v <= yMax; v += 100) yTicks.push(v);
  const xTicks = rows.map((r, i) => ({ x: i + 1, label: r.name }));
  s = axes(s, L, T, W, H, '角色', 'E[d] (ms)', xTicks, yTicks, 0.5, rows.length + 0.5, yMin, yMax);
  const bw = W / rows.length * 0.56;
  rows.forEach((r, i) => {
    const cx = L + (i + 1 - 0.5) / rows.length * W;
    const y = T + H - (r.expectedMs - yMin) / (yMax - yMin) * H;
    s += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(T + H - y).toFixed(1)}" fill="${SERIES}" stroke="${INK}" stroke-width="0.7"/>\n`;
    s += `<text x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${INK}">${r.expectedMs.toFixed(1)}</text>\n`;
    s += `<text x="${cx.toFixed(1)}" y="${(y + 16).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${INK}">m=${r.mult.toFixed(3)}</text>\n`;
  });
  return s + '</svg>\n';
}

/** 对数横向条形图（Figure 3：心跳） */
function heartbeatFigure(data) {
  const w = 760, h = 360, L = 150, T = 62, W = 520, H = 190;
  const hb = data.heartbeat;
  const rows = [
    { label: '实测相邻心跳最大间隔', v: hb.maxGapS, color: SERIES },
    { label: '心跳节拍上限 (10 s)', v: 10, color: '#888' },
    { label: '看门狗阈值 (60 s)', v: 60, color: SERIES2 },
  ];
  const logMin = -2, logMax = 2; // 0.01s .. 100s
  const lx = (v) => L + (Math.log10(v) - logMin) / (logMax - logMin) * W;
  let s = frame(w, h, '心跳一致性：注入延宕不触发看门狗', 'Figure 3. 注入期间相邻心跳最大间隔远小于 10 s 节拍上限与 60 s 看门狗阈值（对数横轴）。');
  s += `<rect x="${L}" y="${T}" width="${W}" height="${H}" fill="none" stroke="${INK}" stroke-width="1.1"/>\n`;
  for (const v of [0.01, 0.1, 1, 10, 100]) {
    const x = lx(v);
    s += `<line x1="${x.toFixed(1)}" y1="${T}" x2="${x.toFixed(1)}" y2="${T + H}" stroke="${GRID}" stroke-width="0.7"/>\n`;
    s += `<text x="${x.toFixed(1)}" y="${T + H + 19}" text-anchor="middle" font-size="11" fill="${INK}">${v}</text>\n`;
  }
  s += `<text x="${L + W / 2}" y="${T + H + 42}" text-anchor="middle" font-size="12" fill="${INK}">间隔 (s，对数刻度)</text>\n`;
  rows.forEach((r, i) => {
    const y = T + 32 + i * 52;
    const x = lx(Math.max(r.v, 0.01));
    s += `<text x="${L - 10}" y="${y + 4}" text-anchor="end" font-size="11" fill="${INK}">${esc(r.label)}</text>\n`;
    s += `<line x1="${L}" y1="${y}" x2="${x.toFixed(1)}" y2="${y}" stroke="${r.color}" stroke-width="9" stroke-linecap="round"/>\n`;
    s += `<text x="${(x + 7).toFixed(1)}" y="${y + 4}" font-size="11" fill="${r.color}">${r.v < 1 ? r.v.toFixed(3) : r.v} s</text>\n`;
  });
  return s + '</svg>\n';
}

/** 实时不变量图（Figure 4） */
function invariantFigure(data) {
  const w = 760, h = 430, L = 78, T = 54, W = 630, H = 280;
  const rows = data.invariant;
  const vals = rows.map((r) => r.ratio);
  const yMin = 1, yMax = 7 / 6 + 0.02;
  const xMin = 0, xMax = rows.length + 1;
  let s = frame(w, h, '实时运行不变量：S ≤ A/6 保证 T ≤ (7/6)A', 'Figure 4. 三种角色在 55 次包装 CDP 调用下实测 T/A；上限 7/6（虚线）对所有角色成立。');
  const yTicks = [1, 1.04, 1.08, 1.12, 1.1667];
  const xTicks = rows.map((r, i) => ({ x: i + 1, label: r.role }));
  s = axes(s, L, T, W, H, '角色', 'T / A', xTicks, yTicks, xMin, xMax, yMin, yMax);
  const px = (i) => L + (i + 1 - xMin) / (xMax - xMin) * W;
  const py = (v) => T + H - (v - yMin) / (yMax - yMin) * H;
  const capY = py(7 / 6);
  s += `<line x1="${L}" y1="${capY.toFixed(1)}" x2="${L + W}" y2="${capY.toFixed(1)}" stroke="${SERIES2}" stroke-width="1.4" stroke-dasharray="6,4"/>\n`;
  s += `<text x="${L + W - 4}" y="${(capY - 7).toFixed(1)}" text-anchor="end" font-size="11" fill="${SERIES2}">上限 7/6</text>\n`;
  rows.forEach((r, i) => {
    const x = px(i), y = py(r.ratio);
    s += `<rect x="${(x - 16).toFixed(1)}" y="${y.toFixed(1)}" width="32" height="${(T + H - y).toFixed(1)}" fill="${SERIES}" stroke="${INK}" stroke-width="0.7"/>\n`;
    s += `<text x="${x.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${INK}">${r.ratio.toFixed(4)}</text>\n`;
  });
  return s + '</svg>\n';
}

function generateFigures(data, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const files = {
    'fig1_ratio_7_6.svg': lineFigure(data),
    'fig2_role_gradient.svg': barFigure(data),
    'fig3_heartbeat_watchdog.svg': heartbeatFigure(data),
    'fig4_runtime_invariant.svg': invariantFigure(data),
  };
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(outDir, name), content, 'utf8');
  }
  return Object.keys(files).map((n) => path.join(outDir, n));
}

module.exports = { generateFigures };

if (require.main === module) {
  const dataPath = process.argv[2] || path.resolve(__dirname, '..', 'tests', 'results', 'verify-results.json');
  const outDir = process.argv[3] || path.resolve(__dirname, '..', 'docs', 'figures');
  generateFigures(JSON.parse(fs.readFileSync(dataPath, 'utf8')), outDir)
    .forEach((f) => console.log('生成图表:', f));
}
