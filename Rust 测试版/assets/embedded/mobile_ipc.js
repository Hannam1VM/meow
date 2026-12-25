/* MEOW Android 独立版：把原版 window.api 的 IPC 消息桥接到原生 WebView 运行时。
 * 在 shim.js 之前注入；ui/index.html 与 shim.js 均零改动。
 */
(function () {
  'use strict';
  window.ipc = {
    postMessage: function (msg) {
      var text = String(msg);
      if (window.AndroidMeow && typeof window.AndroidMeow.call === 'function') {
        window.AndroidMeow.call(text);
        return;
      }
      try {
        var o = JSON.parse(text);
        if (o && o.id && window.__meowResolve) {
          window.__meowResolve(o.id, { ok: false, error: 'Android 桥接尚未就绪' });
        }
      } catch (e) {}
    }
  };
})();
