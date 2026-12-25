/* ============================================================
 * MEOW · 渲染进程运行时协调器（meow-runtime.js）
 * Agent 归属：core-agent
 *
 * 面向对象统一：把「停止信号 / 进度 / 最小等待心跳 / 已生成即展示」
 * 收拢到一个单例，所有插件（旧扫描、课程发现、批量提取）都通过它协作，
 * 避免按钮触发器冗余与互相矛盾。
 *
 * window.MeowRuntime = {
 *   busy, source, subscribe(fn), setState(patch), requestStop(),
 *   progress(payload), heartbeat(payload), streamResult(payload)
 * }
 * ============================================================ */
(function (root) {
  'use strict';
  var state = { busy: false, source: null, done: 0, total: 0, label: '', heartbeat: '', streamCount: 0 };
  var subs = [];
  function emit() { subs.slice().forEach(function (f) { try { f(state); } catch (_) {} }); }
  function setState(patch) { Object.keys(patch || {}).forEach(function (k) { state[k] = patch[k]; }); emit(); }
  function subscribe(fn) { if (typeof fn === 'function') { subs.push(fn); fn(state); } return function () { subs = subs.filter(function (f) { return f !== fn; }); }; }

  function requestStop(reason) {
    try { if (root.api && root.api.cancelExtraction) root.api.cancelExtraction(); } catch (_) {}
    setState({ busy: false, label: reason || '' });
  }
  function progress(p) {
    var done = p.done || 0, total = p.total || 0;
    setState({ busy: true, done: done, total: total, label: p.label || state.label, heartbeat: '' });
  }
  function heartbeat(p) {
    // 最小等待原则：把「正在做什么 + 已用时」持续显示出来
    setState({ heartbeat: (p.label || '') + (p.elapsed ? '  ' + Math.round(p.elapsed / 1000) + 's' : '') });
  }
  function streamResult(p) {
    state.streamCount++;
    emit();
  }

  root.MeowRuntime = {
    state: state,
    subscribe: subscribe,
    setState: setState,
    requestStop: requestStop,
    progress: progress,
    heartbeat: heartbeat,
    streamResult: streamResult,
  };
})(typeof window !== 'undefined' ? window : globalThis);
