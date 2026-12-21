/* ============================================================
 * MEOW · 像素小猫提取动画（pixel-cats.js）
 * Agent 归属：aesthetic-agent
 *
 * 三只猫严格使用用户提供的参考图 1:1 素材（仅换色/原图配色）：
 *   cat-blue.png  浅蓝款
 *   cat-yellow.png 浅黄款
 *   cat-pink.png  白粉款（含原图闪光）
 * 素材已去除近白背景、补齐脸部白色，透明底可直接叠在进度条上。
 *
 * window.PixelCats = {
 *   svg(color)        -> 一只猫的 <img>（blue|yellow|pink）
 *   mount(host, opts) -> 挂载三只猫，返回 { start, stop, destroy }
 * }
 * ============================================================ */
(function (root) {
  'use strict';

  var FILES = {
    blue: 'modules/assets/animations/cat-blue.png',
    yellow: 'modules/assets/animations/cat-yellow.png',
    pink: 'modules/assets/animations/cat-pink.png',
  };

  function svg(color) {
    var c = FILES[color] ? color : 'blue';
    return '<img class="pc-cat pc-cat-' + c + '" src="' + FILES[c] + '" alt="" draggable="false">';
  }

  // 三只猫不同速率、不同相位、不同跳跃高度，形成错落的三拍节奏
  var CATS = [
    { color: 'blue', dur: 0.32, delay: 0.00, hop: 7 },
    { color: 'yellow', dur: 0.42, delay: -0.14, hop: 11 },
    { color: 'pink', dur: 0.52, delay: -0.29, hop: 15 },
  ];

  function mount(host, opts) {
    opts = opts || {};
    var size = opts.size || 22;
    if (!host) return { start: function () {}, stop: function () {}, destroy: function () {} };
    host.innerHTML = '<div class="pixel-cats">' + CATS.map(function (c) {
      return '<span class="pc-slot" style="--pc-dur:' + c.dur + 's;--pc-delay:' + c.delay + 's;--pc-hop:' + c.hop + 'px;height:' + size + 'px">'
        + svg(c.color) + '</span>';
    }).join('') + '</div>';
    function start() { host.classList.add('hopping'); }
    function stop() { host.classList.remove('hopping'); }
    return { start: start, stop: stop, destroy: function () { host.innerHTML = ''; } };
  }

  root.PixelCats = { svg: svg, mount: mount, FILES: FILES };
})(typeof window !== 'undefined' ? window : globalThis);
