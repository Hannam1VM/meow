/* MEOW Rust Beta · preload.js 兼容层
 * 在 WebView 文档创建前注入：把原版 Electron window.api 全量方法映射到 Rust 守护进程 IPC。
 * 原版 index.html / i18n.js / md-view.js / modules 零改动即可运行。
 */
(function () {
  'use strict';
  // 首次从原版 Electron 迁移分栏宽度、语言、主题等本地偏好（不覆盖用户已有设置）
  try {
    var legacy = window.__MEOW_LEGACY_STORAGE || {};
    Object.keys(legacy).forEach(function (k) {
      if (localStorage.getItem(k) === null) localStorage.setItem(k, legacy[k]);
    });
  } catch (e) {}
  var pending = Object.create(null);
  var listeners = Object.create(null);
  var seq = 1;

  window.__meowResolve = function (id, resp) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    try { p(resp); } catch (e) { console.error('__meowResolve', e); }
  };
  window.__meowEmit = function (event, payload) {
    var arr = listeners[event] || [];
    for (var i = 0; i < arr.length; i++) {
      try { arr[i](payload); } catch (e) { console.error('__meowEmit', event, e); }
    }
  };
  // 与原版 preload.js 完全一致：窗口控制方法名映射到 ipcMain 通道名
  var WINDOW_CHANNELS = {
    minimize: 'window-minimize',
    maximize: 'window-maximize',
    requestClose: 'window-request-close',
    confirmQuit: 'confirm-quit'
  };
  function invoke(method, args) {
    var channel = WINDOW_CHANNELS[method] || method;
    var id = seq++;
    return new Promise(function (resolve) {
      pending[id] = resolve;
      try {
        window.ipc.postMessage(JSON.stringify({ id: id, method: channel, args: args || [] }));
      } catch (e) {
        delete pending[id];
        resolve({ ok: false, error: String(e) });
      }
    });
  }

  // 与原版 preload.js 一一对应（共 65 个方法）
  var METHODS = [
    'launchEdge', 'setEdgeVisible', 'qrFetch', 'releaseQrTab', 'authFileInfo',
    'discoverCourses', 'planExtraction', 'fontInspect', 'fontDecode',
    'feedbackList', 'feedbackSave', 'termsStatus', 'termsSign', 'saveAuth', 'restoreAuth',
    'status', 'extract', 'listPages', 'scanCatalog', 'scanKnowledge', 'scanHomeworkExams',
    'extractOpen', 'saveFile', 'saveBatch', 'saveToBin', 'openBin', 'openExternal',
    'notify', 'minimize', 'maximize', 'requestClose', 'setTitleBarTheme', 'setLanguage',
    'envInfo', 'storageInfo', 'pickExtractDir', 'setExtractDir', 'pickBrowser',
    'setBrowserPath', 'deployDecipher', 'openAppDir', 'clearAppData', 'openUninstaller',
    'cancelExtraction', 'jobStatus', 'confirmQuit',
    'readMdFile', 'openDoc', 'pickMdFile', 'writeMdFile',
    'updateInfo', 'pickUpdatePackage', 'applyUpdate', 'restartApp', 'openUpdateDir'
  ];
  var api = {};
  METHODS.forEach(function (m) { api[m] = function () { return invoke(m, Array.prototype.slice.call(arguments)); }; });

  var EVENTS = {
    onProgress: 'progress',
    onResultStream: 'result-stream',
    onHeartbeat: 'progress-heartbeat',
    onDiscoverProgress: 'discover-progress',
    onPlanProgress: 'plan-progress',
    onAskExit: 'ask-exit'
  };
  Object.keys(EVENTS).forEach(function (fn) {
    api[fn] = function (cb) { listeners[EVENTS[fn]] = [cb]; };
  });
  window.api = api;
  function reportUi(){
    if (window.__MEOW_DEBUG) document.title = 'IPC:' + (typeof window.ipc) + ':' + (window.chrome && window.chrome.webview ? 'webview' : 'none');
    try {
      window.ipc.postMessage(JSON.stringify({id:0, method:'ui-diag', args:[{
        href: location.href, title: document.title, ready: document.readyState,
        api: !!window.api, scripts: document.querySelectorAll('script').length,
        links: document.querySelectorAll('link[rel=stylesheet]').length,
        bodyLen: (document.body ? document.body.innerText.length : 0),
        version: 'MEOW-UI-READY'
      }]}));
    } catch(e) {}
  }
  // WebView2 使用的 Chromium 159 在 scrollbar-width:thin 时会切到系统白滚动条，
  // 而原版 Electron 仍应用 ::-webkit-scrollbar 暗色样式；此处仅恢复引擎默认伪元素模式。
  document.addEventListener('DOMContentLoaded', function () {
    try {
      var compat = document.createElement('style');
      compat.id = 'meow-webview-scrollbar-compat';
      compat.textContent = '#detBody,.doc-popover{scrollbar-width:auto;}';
      document.head.appendChild(compat);
    } catch (e) {}
    // 桌面壳启动即以最大化铺满屏幕显示：同步最大化/还原按钮的初始状态与提示，
    // 点击一次即按「还原」语义切换（不改变原版 UI 任何文件）
    try {
      var wm = document.getElementById('winMax');
      if (wm) {
        wm.dataset.maxed = '1';
        if (window.__i18n && window.__i18n.t) wm.setAttribute('data-tip', window.__i18n.t('win.restore.tip'));
      }
    } catch (e) {}
  });
  document.addEventListener('DOMContentLoaded', reportUi);
  window.addEventListener('load', reportUi);

  // 无边框窗口拖动：模拟 Electron -webkit-app-region:drag
  document.addEventListener('mousedown', function (e) {
    if (e.button !== 0 || !e.target || !e.target.closest) return;
    if (!e.target.closest('.toolbar')) return;
    if (e.target.closest('button,input,label,.cfg-wrap,.sortwrap,.run-wrap,.stat,.dot,.brand,.winbtns')) return;
    try { window.ipc.postMessage(JSON.stringify({ id: 0, method: 'window-drag', args: [] })); } catch (_) {}
  }, true);
})();
