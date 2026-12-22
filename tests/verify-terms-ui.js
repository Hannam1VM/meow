/* MEOW 实机回归：条款弹窗 v1.1 / 主进程闸门 / 登录态可写路径
 * 建议隔离用户数据运行：APPDATA=<临时目录> electron tests/verify-terms-ui.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');
require('../main.js');

const OUT = path.join(__dirname, 'results', 'terms-ui-verify.json');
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

    const info = await js("window.api.authFileInfo()");
    check('auth-file-writable', info.ok && info.data && !/app\.asar/i.test(info.data.file) && /\.cx-auth\.json$/i.test(info.data.file), JSON.stringify(info));

    const before = await js("window.api.termsStatus()");
    check('terms-initially-unsigned', before.ok && before.data && before.data.accepted === false && before.data.version === '1.1', JSON.stringify(before));

    const gate = await js("window.api.launchEdge()");
    check('terms-gate-blocks-launch', gate.ok === false && gate.code === 'TERMS_REQUIRED', JSON.stringify(gate));

    const locked = await js(`({
      open: document.getElementById('termsOverlay').classList.contains('open'),
      agree: document.getElementById('termsAgree').disabled,
      sig: document.getElementById('termsSignature').disabled,
      confirm: document.getElementById('termsConfirm').disabled,
      len: (document.getElementById('termsFullBody') || {}).textContent || '',
      reopen: !!document.getElementById('docTermsReopen'),
      edgeVisible: !!document.getElementById('qrEdgeVisible'),
    })`);
    check('terms-popup-open-and-locked', locked.open && locked.agree && locked.sig && locked.confirm && locked.len.length > 300, JSON.stringify({ ...locked, len: locked.len.length }));
    check('terms-reopen-and-edge-visible-ui', locked.reopen && locked.edgeVisible);

    await js("(() => { const b = document.getElementById('termsFullBody'); b.scrollTop = b.scrollHeight; b.dispatchEvent(new Event('scroll')); return true; })()");
    const unlocked = await js("!document.getElementById('termsAgree').disabled && !document.getElementById('termsSignature').disabled && !document.getElementById('termsConfirm').disabled");
    check('terms-unlocked-after-read', unlocked);

    const signed = await js(`(async () => {
      document.getElementById('termsAgree').checked = true;
      document.getElementById('termsSignature').value = 'verify-test';
      const r = await window.api.termsSign({ signature: 'verify-test', locale: 'zh-CN', readComplete: true });
      const st = await window.api.termsStatus();
      return { r, st };
    })()`);
    check('terms-sign-v1.1', signed.r.ok && signed.r.version === '1.1' && signed.st.data.accepted === true, JSON.stringify(signed));

    const reopen = await js("(() => { window.MeowTerms.open(true); return { open: window.MeowTerms.isOpen(), agree: document.getElementById('termsAgree').disabled }; })()");
    check('terms-reopen-entry', reopen.open && reopen.agree === true, JSON.stringify(reopen));

    result.ok = result.errors.length === 0;
  } catch (e) {
    result.errors.push('fatal: ' + (e.stack || e));
  }
  try { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); } catch (_) {}
  console.log(JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
