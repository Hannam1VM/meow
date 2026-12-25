'use strict';
/* ============================================================
 * MEOW · 主进程统一任务控制（job-control.js）
 * Agent 归属：core-agent
 *
 * 【全局原则】任何会等待/抓取的插件（runScan / catalog.extract /
 * discover / plan）都必须经过这里领取一张「任务票」，并在每个可中断点
 * 调用 ticket.shouldStop()。这样右上角的暂停键对任何入口都生效，
 * 不再出现「新插件启动后旧暂停键失效」的按钮冲突。
 *
 * 【最小等待原则】所有等待至少 260ms 才更新一次可见进度，避免长等待
 * 期间界面像卡死；心跳由 main.js 的定时器发出，不修改核心脚本语义。
 * ============================================================ */
const MIN_VISIBLE_MS = 260;
const HEARTBEAT_MS = 700;

let active = null; // { id, source, cancelled, startedAt, phase }

function begin(source) {
  active = {
    id: ++idSeq,
    source: source || 'unknown',
    cancelled: false,
    startedAt: Date.now(),
    phase: startPhase,
  };
  return ticket(active.id);
}
function ticket(id) {
  return {
    id,
    get cancelled() { return !active || active.id !== id || active.cancelled; },
    shouldStop() { return !active || active.id !== id || active.cancelled; },
    phase(p) { if (active && active.id === id) active.phase = p; },
  };
}
let idSeq = 0;
let startPhase = '准备中';

function stop() {
  if (!active || active.cancelled) return { ok: false, already: true };
  active.cancelled = true;
  return { ok: true, source: active.source };
}
function reset() { active = null; }
function current() {
  if (!active) return null;
  return {
    id: active.id, source: active.source, cancelled: active.cancelled,
    phase: active.phase, elapsedMs: Date.now() - active.startedAt,
  };
}
function isCancelled(id) { return !active || active.id !== id || active.cancelled; }

module.exports = {
  begin, stop, reset, current, isCancelled,
  MIN_VISIBLE_MS, HEARTBEAT_MS,
};
