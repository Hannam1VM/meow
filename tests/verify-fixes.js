/* MEOW 回归验证：MD 图片内联 / HTML 渲染 / 语言残留 / 监测日志拖出 / 条款先读后签 */
'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');
require('../main.js'); // 注册 IPC 与主窗口

const OUT = path.join(__dirname, 'results', 'fixes-verify.json');
const result = { ok: false, errors: [], checks: {} };
function check(name, cond, detail) {
  result.checks[name] = { ok: !!cond, detail: detail == null ? null : String(detail).slice(0, 300) };
  if (!cond) result.errors.push(name + (detail ? ': ' + detail : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let win = null;

async function js(code) { return await win.webContents.executeJavaScript(code); }

app.whenReady().then(async () => {
  try {
    await sleep(2600);
    win = BrowserWindow.getAllWindows().find((w) => {
      try { return w.webContents && /index\.html$/.test(w.webContents.getURL()); } catch (_) { return false; }
    });
    if (!win) throw new Error('main window not found');
    const finishLoad = () => new Promise((r) => win.webContents.once('did-finish-load', r));

    // 跳过首次条款，先验证主功能
    let p = finishLoad();
    await js("localStorage.setItem('meow.termsAccepted.v1','1'); localStorage.setItem('meow.termsAccepted.v1.1','1'); location.reload(); true");
    await p; await sleep(1800);

    const docs = await js(`(async () => {
      const o = {};
      const md = await window.api.openDoc('manual');
      o.manualOk = !!(md.ok && /data:image\\/png;base64/.test(md.viewContent || '') && !(md.viewContent || '').includes('](../screenshots/'));
      o.manualImgCount = ((md.viewContent || '').match(/data:image\\/png;base64/g) || []).length;
      const rd = await window.api.openDoc('readme');
      const html = window.__mdview.render(rd.viewContent || '');
      o.readmeHtml = html.includes('<p align') && !html.includes('&lt;p');
      o.clock = /^\\d{2}:\\d{2}:\\d{2}$/.test(window.clockText ? window.clockText() : '');
      return o;
    })()`);
    result.checks.docs = docs;
    check('manual-images-inlined', docs.manualOk, JSON.stringify(docs));
    check('manual-image-count', docs.manualImgCount >= 5, docs.manualImgCount);
    check('readme-html-rendered', docs.readmeHtml, JSON.stringify(docs));
    check('clock-fixed-format', docs.clock);

    // 监测日志独立拖出 / 停靠往返
    await js("document.querySelector('[data-detach=\"detlog\"]').click(); true");
    await sleep(200);
    const afterDetach = await js(`({
      float: !!document.querySelector('.float-win[data-pane="detlog"]'),
      moved: !!document.querySelector('.float-win[data-pane="detlog"] #detLogCol'),
      stubOn: document.getElementById('stubDetLog').classList.contains('on')
    })`);
    await js("document.querySelector('.float-win[data-pane=\"detlog\"] [data-dock]').click(); true");
    await sleep(200);
    const afterDock = await js(`({
      float: !!document.querySelector('.float-win[data-pane="detlog"]'),
      home: !!document.querySelector('.logsplit > #detLogCol'),
      stubOff: !document.getElementById('stubDetLog').classList.contains('on')
    })`);
    result.checks.detlog = { afterDetach, afterDock };
    check('detlog-detach', afterDetach.float && afterDetach.moved && afterDetach.stubOn, JSON.stringify(afterDetach));
    check('detlog-dock', !afterDock.float && afterDock.home && afterDock.stubOff, JSON.stringify(afterDock));

    // 语言残留：切到韩语写一条，再切回简中，旧语言历史应被清掉
    await js("window.__i18n.setLang('ko'); true");
    await js("window.MeowLogs.detection('[ko-test] 허용', 'info'); true");
    await js("window.__i18n.setLang('zh-CN'); true");
    await sleep(300);
    const lang = await js(`({
      log: document.getElementById('detLog').textContent || '',
      tip: (document.querySelector('#detParamLegend [data-i18n-tip="det.sem.cvThreshold"]') || {}).getAttribute ? document.querySelector('#detParamLegend [data-i18n-tip="det.sem.cvThreshold"]').getAttribute('data-tip') : '',
      times: [...document.querySelectorAll('#detLog .t')].map(e => e.textContent)
    })`);
    result.checks.language = { log: lang.log.slice(0, 200), tip: lang.tip, times: lang.times };
    check('detlog-language-reset', !/허용|모니터|인터페이스/.test(lang.log) && lang.log.includes('界面语言已切换'), lang.log.slice(0, 200));
    check('detlog-time-format', lang.times.length > 0 && lang.times.every((t) => /^\d{2}:\d{2}:\d{2}$/.test(t)), JSON.stringify(lang.times));
    check('legend-tip-localized', lang.tip.includes('操作间隔'), lang.tip);

    // 无双注释：任何带自定义提示的元素都不能同时有原生 title（否则出现两个气泡）
    const dup = await js(`(() => {
      const bad = [];
      document.querySelectorAll('[data-tip],[data-i18n-tip]').forEach(el => {
        if (el.hasAttribute('title') && (el.getAttribute('title') || '').trim()) {
          bad.push((el.id || el.className || el.tagName) + '|' + el.getAttribute('title'));
        }
      });
      return bad;
    })()`);
    check('no-double-tooltip', Array.isArray(dup) && dup.length === 0, JSON.stringify(dup));

    // 条款先读后签：清空签署状态重载，检查初始锁定与滚动解锁
    p = finishLoad();
    await js("localStorage.removeItem('meow.termsAccepted.v1'); localStorage.removeItem('meow.termsAccepted.v1.1'); location.reload(); true");
    await p; await sleep(1600);
    const locked = await js(`({
      open: document.getElementById('termsOverlay').classList.contains('open'),
      agree: document.getElementById('termsAgree').disabled,
      sig: document.getElementById('termsSignature').disabled,
      confirm: document.getElementById('termsConfirm').disabled,
      full: (document.getElementById('termsFullBody') || {}).textContent || ''
    })`);
    result.checks.termsLocked = { open: locked.open, agree: locked.agree, sig: locked.sig, confirm: locked.confirm, bodyLen: locked.full.length };
    check('terms-initially-locked', locked.open && locked.agree && locked.sig && locked.confirm, JSON.stringify(result.checks.termsLocked));
    check('terms-full-text-loaded', locked.full.length > 300, locked.full.length);
    const unlocked = await js(`(() => {
      const b = document.getElementById('termsFullBody');
      if (!b) return null;
      b.scrollTop = b.scrollHeight;
      b.dispatchEvent(new Event('scroll'));
      return {
        agree: document.getElementById('termsAgree').disabled,
        sig: document.getElementById('termsSignature').disabled,
        confirm: document.getElementById('termsConfirm').disabled,
        pct: document.getElementById('termsReadPct').textContent
      };
    })()`);
    result.checks.termsUnlocked = unlocked;
    check('terms-unlocked-after-read', unlocked && !unlocked.agree && !unlocked.sig && !unlocked.confirm, JSON.stringify(unlocked));

    // 首次解码环境配置向导：三步状态 + 下载 Python + 重新检测 + 多语言文案
    const setup = await js(`({
      steps: document.querySelectorAll('#firstSetupSteps .setup-step').length,
      pyBtn: document.querySelectorAll('.py-site-btn').length,
      recheck: !!document.getElementById('btnFirstRecheck'),
      t: window.__i18n ? window.__i18n.t('setup.step.py') : ''
    })`);
    result.checks.setupWizard = setup;
    check('setup-wizard', setup.steps === 3 && setup.pyBtn >= 2 && setup.recheck && setup.t.length > 0 && setup.t !== 'setup.step.py', JSON.stringify(setup));

    // 全量含题 payload 扫描体系
    const core = require(path.resolve(__dirname, '..', 'core.js'));
    const types = (core.PAYLOAD_CLASSES || []).map((c) => c.type);
    const needed = ['quiz', 'summary', 'practice', 'homework', 'exam', 'example', 'activity', 'bank'];
    const cls = [
      core.classifyPayload('2.4 跨境电商 · 章节测验', '').type,
      core.classifyPayload('第3章 单元小结', '').type,
      core.classifyPayload('随堂练习', '').type,
      core.classifyPayload('', 'https://mooc1.chaoxing.com/exam-ans/mooc2/exam/exam-list').type,
    ];
    const planSrc = fs.readFileSync(path.resolve(__dirname, '..', 'modules', 'catalog', 'catalog-discovery.js'), 'utf8');
    const payloadCheck = {
      types,
      cls,
      aggregator: typeof core.scanQuestionPayloads === 'function' && typeof core.scanEmbeddedPayloads === 'function',
      planWired: planSrc.includes('scanQuestionPayloads'),
      modeSplit: fs.readFileSync(path.resolve(__dirname, '..', 'main.js'), 'utf8').includes("opts.source === 'catalog'"),
    };
    result.checks.payloadScan = payloadCheck;
    check('payload-taxonomy', needed.every((t) => types.includes(t)), JSON.stringify(types));
    check('payload-classify', cls[0] === 'quiz' && cls[1] === 'summary' && cls[2] === 'practice' && cls[3] === 'exam', JSON.stringify(cls));
    check('payload-wiring', payloadCheck.aggregator && payloadCheck.planWired && payloadCheck.modeSplit, JSON.stringify(payloadCheck));

    result.ok = result.errors.length === 0;
  } catch (e) {
    result.errors.push('exception: ' + (e && e.stack ? e.stack : String(e)));
  }
  try { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); } catch (_) {}
  console.log(JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
setTimeout(() => {
  result.errors.push('timeout');
  try { fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); } catch (_) {}
  console.error('TIMEOUT', JSON.stringify(result));
  app.exit(2);
}, 30000);
