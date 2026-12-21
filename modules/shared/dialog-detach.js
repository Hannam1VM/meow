/* ============================================================
 * MEOW · 对话框拖出为独立子窗口（dialog-detach.js）
 * Agent 归属：core-agent
 *
 * 通用能力：任何模态 overlay（扫码 / 课程向导 / 字体调试 / 设置 / 环境 / 卸载）
 * 都能通过标题栏的「拖出」按钮脱离遮罩，成为可拖动、可缩放的独立子窗口；
 * 「停靠」后回到原遮罩。与 tree/editor/log 的 detachPane 机制一致。
 *
 * window.DialogDetach.init() 在 DOM 就绪后调用一次。
 * ============================================================ */
(function (root) {
  'use strict';
  var attached = [];

  // 每个 overlay -> 可拖动卡片的类名
  var CONFIG = [
    { overlay: 'qrOverlay', card: '.qr-card', titleKey: 'qr.title' },
    { overlay: 'catOverlay', card: '.cat-card', titleKey: 'cat.title' },
    { overlay: 'dbgOverlay', card: '.dbg-card', titleKey: 'dbg.title' },
    { overlay: 'settingsOverlay', card: '.settings', titleKey: 'settings.title' },
    { overlay: 'envOverlay', card: '.settings', titleKey: 'env.title' },
    { overlay: 'uninstallOverlay', card: '.settings', titleKey: 'uninstall.title' },
  ];

  function T(k) { try { return root.__i18n ? root.__i18n.t(k) : k; } catch (_) { return k; } }
  function el(id) { return document.getElementById(id); }

  function dragFloat(win, handle) {
    handle.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.fh-btn')) return;
      e.preventDefault(); handle.setPointerCapture(e.pointerId);
      var sx = e.clientX, sy = e.clientY, ox = win.offsetLeft, oy = win.offsetTop;
      function move(ev) {
        win.style.left = Math.max(0, Math.min(root.innerWidth - 60, ox + ev.clientX - sx)) + 'px';
        win.style.top = Math.max(0, Math.min(root.innerHeight - 40, oy + ev.clientY - sy)) + 'px';
      }
      function up() { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); }
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
  }
  function resizeFloat(win, rz) {
    rz.addEventListener('pointerdown', function (e) {
      e.preventDefault(); rz.setPointerCapture(e.pointerId);
      var sx = e.clientX, sy = e.clientY, ow = win.offsetWidth, oh = win.offsetHeight;
      function move(ev) { win.style.width = Math.max(260, ow + ev.clientX - sx) + 'px'; win.style.height = Math.max(200, oh + ev.clientY - sy) + 'px'; }
      function up() { rz.removeEventListener('pointermove', move); rz.removeEventListener('pointerup', up); }
      rz.addEventListener('pointermove', move); rz.addEventListener('pointerup', up);
    });
  }

  function detach(cfg) {
    var overlay = el(cfg.overlay);
    if (!overlay || overlay.dataset.detached === '1') return;
    var card = overlay.querySelector(cfg.card);
    if (!card) return;
    // 精确锚点：父节点 + 后继兄弟；停靠时原样归位，避免顺序错乱
    var anchor = { parent: card.parentNode, next: card.nextSibling };
    var rect = card.getBoundingClientRect();
    var w = Math.max(320, Math.min(rect.width || 520, root.innerWidth - 40));
    var h = Math.max(260, Math.min(rect.height || 480, root.innerHeight - 100));
    var x = Math.max(0, Math.min(root.innerWidth - w - 10, rect.left));
    var y = Math.max(0, Math.min(root.innerHeight - h - 10, rect.top));

    var win = document.createElement('div');
    win.className = 'float-win dialog-float';
    win.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;';
    win.innerHTML = '<div class="float-head"><svg class="ic sm" viewBox="0 0 24 24"><path d="M14 4h6v6M4 20l8-8"/></svg>'
      + '<span>' + T(cfg.titleKey) + '</span><span class="spacer"></span>'
      + '<span class="fh-btn" data-dock data-i18n-tip="panel.dock"><svg class="ic sm" viewBox="0 0 24 24"><path d="M10 14L4 8l6-6M4 8h9a7 7 0 0 1 7 7v5"/></svg></span>'
      + '<span class="fh-btn" data-close data-i18n-tip="panel.close">×</span></div>'
      + '<div class="float-body"></div><div class="rz"></div>';

    var layer = el('floatLayer') || document.body;
    layer.appendChild(win);
    win.querySelector('.float-body').appendChild(card);
    overlay.classList.remove('open');
    overlay.dataset.detached = '1';

    dragFloat(win, win.querySelector('.float-head'));
    resizeFloat(win, win.querySelector('.rz'));

    function restore() {
      var parent = (anchor.parent && anchor.parent.isConnected) ? anchor.parent : overlay;
      var next = (anchor.next && anchor.next.parentNode === parent) ? anchor.next : null;
      if (next) parent.insertBefore(card, next); else parent.appendChild(card);
      overlay.dataset.detached = '';
      win.remove();
    }
    function dock() { restore(); overlay.classList.add('open'); }
    function closeDialog() { restore(); overlay.classList.remove('open'); }
    win.querySelector('[data-dock]').onclick = dock;
    win.querySelector('[data-close]').onclick = closeDialog;
    try { if (root.__i18n && root.__i18n.apply) root.__i18n.apply(win); } catch (_) {}
  }

  function init() {
    CONFIG.forEach(function (cfg) {
      var overlay = el(cfg.overlay);
      if (!overlay) return;
      var card = overlay.querySelector(cfg.card);
      if (!card) return;
      // 避免重复注入
      if (card.querySelector('.dlg-detach-btn')) return;
      var head = card.querySelector('.cat-head,.dbg-head,.qr-head,.sh') || card.firstElementChild;
      if (!head) return;
      var btn = document.createElement('span');
      btn.className = 'ico-btn dlg-detach-btn';
      btn.setAttribute('data-i18n-tip', 'panel.detach');
      btn.innerHTML = '<svg class="ic sm" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-8 8M10 20H4v-6M4 20l8-8"/></svg>';
      btn.onclick = function (e) { e.stopPropagation(); detach(cfg); };
      head.appendChild(btn);
    });
  }

  root.DialogDetach = { init: init, detach: detach };
})(typeof window !== 'undefined' ? window : globalThis);
