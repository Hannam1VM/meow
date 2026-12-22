/* MEOW 实机回归：提取结果保存路径与日志文案一致
 * 建议隔离用户数据运行：APPDATA=<临时目录> electron tests/verify-extract-dir.js --remote-debugging-port=9360
 */
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');
require('../main.js');

const OUT = path.join(__dirname, 'results', 'extract-dir-verify.json');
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

    const initial = await js("window.api.storageInfo()");
    check('storage-info-ok', initial.ok && initial.dir && !/app\.asar/i.test(initial.dir), JSON.stringify(initial));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-extract-'));
    const setRes = await js(`window.api.setExtractDir(${JSON.stringify(tmpDir)})`);
    check('set-extract-dir', setRes.ok && setRes.dir === tmpDir, JSON.stringify(setRes));

    // 不改配置、不重启，直接走渲染层「手动导出」完整链路
    const out = await js(`(async () => {
      const before = document.getElementById('log').childNodes.length;
      results = [{
        ok: true, kind: '章节测试', label: '路径验证题', input: 'https://example.com/demo',
        data: { title: '路径验证题', questions: [{ answer: { right: 'A' } }] }
      }];
      await saveNow(T('log.manualExport'));
      const lines = Array.from(document.getElementById('log').childNodes).slice(before).map(n => n.textContent);
      return { lines, info: await window.api.storageInfo() };
    })()`);
    const last = (out.lines || []).slice(-1)[0] || '';
    check('log-shows-real-dir', last.includes(tmpDir) && !/bin\//.test(last), last);
    check('log-no-hardcoded-bin', !/bin\//.test(JSON.stringify(out.lines)), JSON.stringify(out.lines));

    const files = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else files.push(p);
      }
    })(tmpDir);
    check('files-written-to-configured-dir', files.length === 1 && files[0].startsWith(tmpDir), JSON.stringify(files));

    const binPath = await js("window.api.openBin()");
    check('open-bin-uses-extract-dir', binPath.ok && binPath.filePath === tmpDir, JSON.stringify(binPath));

    // 恢复原配置，避免污染
    await js(`window.api.setExtractDir(${JSON.stringify(initial.dir)})`);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}

    result.ok = result.errors.length === 0;
  } catch (e) {
    result.errors.push('exception: ' + (e && e.stack || e));
  } finally {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
    console.log(JSON.stringify(result, null, 2));
    app.exit(result.ok ? 0 : 1);
  }
});
