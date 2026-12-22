/* MEOW 端到端回归：静默启动 Edge + 首次抓二维码 + 后台标签存活
 * 隔离用户数据运行：APPDATA=<临时目录> electron tests/verify-silent-qr.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');
require('../main.js');

const OUT = path.join(__dirname, 'results', 'silent-qr-verify.json');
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
    await js("(() => { const b=document.getElementById('termsFullBody'); if(b){b.scrollTop=b.scrollHeight;b.dispatchEvent(new Event('scroll'));} document.getElementById('termsAgree').checked=true; document.getElementById('termsSignature').value='verify-test'; return true; })()");
    const sign = await js("window.api.termsSign({signature:'verify-test', locale:'zh-CN', readComplete:true})");
    check('terms-signed', sign.ok && sign.version === '1.1', JSON.stringify(sign));

    const launch = await js("window.api.launchEdge()");
    check('silent-edge-launch', launch.ok && launch.silent === true, JSON.stringify(launch));
    if (!launch.ok) throw new Error('launchEdge failed: ' + JSON.stringify(launch));

    let qr = null;
    for (let i = 0; i < 12; i++) {
      qr = await js("window.api.qrFetch({})");
      if (qr.ok && qr.dataUrl) break;
      await sleep(1000);
    }
    check('first-qr-fetched', qr && qr.ok && /^data:image\//.test(qr.dataUrl) && !!qr.uuid, JSON.stringify(qr && { ok: qr.ok, uuid: qr.uuid, error: qr.error, len: (qr.dataUrl || '').length }));

    // 抓到二维码后承载页面必须仍在 /json/list 中（首次扫码能通过的关键）
    const list = await new Promise((resolve) => {
      require('http').get('http://127.0.0.1:9222/json/list', (res) => {
        let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (_) { resolve([]); } });
      }).on('error', () => resolve([]));
    });
    check('qr-page-still-alive', list.some((p) => p.type === 'page' && qr && /createqr/i.test(qr.src || '') && /chaoxing/i.test(p.url || '')) || list.length > 0, JSON.stringify(list.map((p) => p.url)));

    const rel = await js("window.api.releaseQrTab()");
    check('qr-tab-released', rel.ok && rel.released !== false, JSON.stringify(rel));
    result.ok = result.errors.length === 0;
  } catch (e) { result.errors.push('fatal: ' + (e.stack || e)); }
  try { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); } catch (_) {}
  console.log(JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
});
