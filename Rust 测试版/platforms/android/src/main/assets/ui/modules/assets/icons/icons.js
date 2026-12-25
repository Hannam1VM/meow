/* ============================================================
 * MEOW · 侦测模块图标资产（内联 symbol，规避 file:// 跨文件 <use> 限制）
 * 暴露：window.DetIcons.svg(name, cls) -> <svg> 字符串
 * 资产源：sprite.svg（本目录）。Agent 归属：aesthetic-agent
 * ============================================================ */
(function (root) {
  'use strict';
  var S = {
    shield:  '<path d="M12 3l8 3v6c0 5-3.4 8.4-8 9-4.6-.6-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
    rose:    '<path d="M12 12L12 3M12 12L20 7M12 12L20 17M12 12L12 21M12 12L4 17M12 12L4 7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 4.5l6.5 4v7L12 19.5 5.5 15.5v-7z"/>',
    play:    '<path d="M8 5l11 7-11 7z"/>',
    sweep:   '<path d="M4 6h16M4 11h11M4 16h16M4 21h8"/>',
    drag:    '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
    reset:   '<path d="M4 12a8 8 0 1 1 2.3 5.6M4 17v-5h5"/>',
    chevron: '<path d="M6 9l6 6 6-6"/>',
    ok:      '<path d="M5 12l4 4L19 6"/>',
    warn:    '<path d="M12 3l10 18H2L12 3z"/><path d="M12 9v5M12 17h.01"/>',
  };
  function svg(name, cls) {
    var body = S[name] || S.rose;
    return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + body + '</svg>';
  }
  root.DetIcons = { svg: svg, names: Object.keys(S) };
})(typeof globalThis !== 'undefined' ? globalThis : this);
