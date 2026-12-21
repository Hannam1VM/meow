/* ============================================================
 * MEOW · 像素小猫提取动画（pixel-cats.js）
 * Agent 归属：aesthetic-agent
 *
 * 参考用户提供的三色像素猫图：绿 / 白 / 黑三只独立小猫，黄色瞳孔，
 * 按不同速率上下来回蹦跳，直到所有提取完成才开始停止。
 * 作为独立美术资产，可被进度条、空态、完成弹窗复用。
 *
 * window.PixelCats = {
 *   svg(color)        -> 一只猫的内联 SVG（color: green|white|black）
 *   mount(host, opts) -> 挂载三只猫，返回 { start, stop, destroy }
 * }
 * ============================================================ */
(function (root) {
  'use strict';

  // 16×16 像素猫：耳朵 + 脸 + 黄瞳 + 腮红/胡须。用 crispEdges 保持颗粒感。
  // 每只猫仅配色不同，形状一致，保证「三只独立但同源」的视觉统一。
  var PALETTE = {
    green: { body: '#00d992', shade: '#00a873', line: '#101010', cheek: '#ff9db0' },
    white: { body: '#f2f2f2', shade: '#cfd6da', line: '#101010', cheek: '#ff9db0' },
    black: { body: '#2b2b2b', shade: '#151515', line: '#101010', cheek: '#ff9db0' },
  };

  function svg(color) {
    var p = PALETTE[color] || PALETTE.green;
    // viewBox 16x16，逐像素 path；眼睛为黑色描边内嵌黄色瞳孔
    return '<svg viewBox="0 0 16 16" class="pc-cat pc-cat-' + color + '" aria-hidden="true" shape-rendering="crispEdges">'
      // 耳朵（尖角）
      + '<path fill="' + p.line + '" d="M1 1h3v1H2v2H1z M12 1h3v4h-1V2h-2z"/>'
      + '<path fill="' + p.body + '" d="M2 2h2v4H2z M12 2h2v4h-2z"/>'
      // 脸主体（带圆角缺口）
      + '<path fill="' + p.line + '" d="M1 3h14v10H1z"/>'
      + '<path fill="' + p.body + '" d="M2 4h12v8H2z"/>'
      // 底部阴影层（立体感）
      + '<path fill="' + p.shade + '" d="M2 10h12v2H2z"/>'
      // 眼睛：黑眶 + 黄色瞳孔（用户要求黄色瞳孔）
      + '<path fill="' + p.line + '" d="M4 6h3v3H4z M9 6h3v3H9z"/>'
      + '<path fill="#ffc83d" d="M5 7h1v1H5z M10 7h1v1h-1z"/>'
      // 腮红 + 鼻子
      + '<path fill="' + p.cheek + '" d="M2 9h2v1H2z M12 9h2v1h-2z"/>'
      + '<path fill="' + p.line + '" d="M7 9h2v1H7z"/>'
      // 胡须
      + '<path fill="' + p.shade + '" d="M1 8h1v1H1z M14 8h1v1h-1z"/>'
      + '</svg>';
  }

  // 三只猫按不同速率蹦跳（快/中/慢），错相位，视觉上更活泼
  var CATS = [
    { color: 'green', dur: 0.62, delay: 0.00 },
    { color: 'white', dur: 0.78, delay: -0.21 },
    { color: 'black', dur: 0.94, delay: -0.43 },
  ];

  function mount(host, opts) {
    opts = opts || {};
    var size = opts.size || 24;
    if (!host) return { start: function () {}, stop: function () {}, destroy: function () {} };
    host.innerHTML = '<div class="pixel-cats">' + CATS.map(function (c) {
      return '<span class="pc-slot" style="--pc-dur:' + c.dur + 's;--pc-delay:' + c.delay + 's;width:' + size + 'px;height:' + size + 'px">' + svg(c.color) + '</span>';
    }).join('') + '</div>';
    function start() { host.classList.add('hopping'); }
    function stop() { host.classList.remove('hopping'); }
    return { start: start, stop: stop, destroy: function () { host.innerHTML = ''; } };
  }

  root.PixelCats = { svg: svg, mount: mount, PALETTE: PALETTE };
})(typeof window !== 'undefined' ? window : globalThis);
