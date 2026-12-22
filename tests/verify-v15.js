/* MEOW v15 端到端验证：主界面加载 / 玫瑰图 shader / 像素猫 / 向导 / 全局停止 / 存储策略 */
'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const OUT = path.join(__dirname, 'results', 'v15-verify.json');
const result = { ok: false, errors: [], checks: {} };

function check(name, cond, detail) {
  result.checks[name] = { ok: !!cond, detail: detail || null };
  if (!cond) result.errors.push(name + (detail ? ': ' + detail : ''));
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1320, height: 860, show: false,
    webPreferences: { preload: path.resolve(__dirname, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, webSecurity: false },
  });
  const consoleErrors = [];
  win.webContents.on('console-message', (e, level, msg) => { if (level >= 2) consoleErrors.push(String(msg)); });
  win.webContents.on('did-finish-load', async () => {
    try {
      await new Promise(r => setTimeout(r, 2200));
      const data = await win.webContents.executeJavaScript(`(() => {
        const out = {};
        out.api = Object.keys(window.api || {}).sort();
        out.runtime = !!window.MeowRuntime;
        out.pixelCats = !!(window.PixelCats && document.querySelectorAll('#pxCats .pc-cat').length === 3);
        out.pixelCatsColors = [...document.querySelectorAll('#pxCats .pc-cat')].map(s => [...s.classList].find(c=>c.startsWith('pc-cat-')));
        out.wizardSteps = document.querySelectorAll('#catOverlay .cat-step').length;
        out.wizardDots = document.querySelectorAll('#catOverlay #catSteps i').length;
        out.catGirl = !!document.getElementById('catGirl');
        out.docsBtn = !!document.getElementById('ibDocs');
        out.docPopover = !!document.getElementById('docPopover');
        out.detStatus = !!document.querySelector('#detPane #btnStatus');
        out.loginCluster = !!document.querySelector('.run-cluster #btnEdge');
        out.rose = (() => {
          const c = document.querySelector('#detRose canvas');
          if (!c) return { ok:false, reason:'no canvas' };
          const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
          const v = window.__roseVitals || (window.DetPanel && window.DetPanel.getVitals && window.DetPanel.getVitals());
          return { ok:true, w:c.width, h:c.height, hasGL:!!gl, vitals:v || null, glError: gl ? gl.getError() : -1 };
        })();
        out.detachBtns = document.querySelectorAll('.dlg-detach-btn').length;
        out.i18nKeys = (window.__i18n && window.__i18n.lang) || null;
        return out;
      })()`);
      result.checks.page = data;
      check('api-bridge', data.api.includes('cancelExtraction') && data.api.includes('openDoc') && data.api.includes('storageInfo'), JSON.stringify(data.api));
      check('runtime', data.runtime);
      check('pixel-cats-3', data.pixelCats, JSON.stringify(data.pixelCatsColors));
      check('wizard-2steps', data.wizardSteps === 2 && data.wizardDots === 2, data.wizardSteps + '/' + data.wizardDots);
      check('cat-girl', data.catGirl);
      check('docs-window', data.docsBtn && data.docPopover);
      check('status-in-detection', data.detStatus);
      check('login-in-cluster', data.loginCluster);
      check('rose-canvas', data.rose && data.rose.ok, JSON.stringify(data.rose));
      check('rose-webgl', data.rose && data.rose.hasGL, JSON.stringify(data.rose));
      check('detach-buttons', data.detachBtns >= 4, String(data.detachBtns));
      // 读取玫瑰图 vitals（通过 DetPanel 暴露的实例）
      const vitals = await win.webContents.executeJavaScript(`(function(){
        try { const d = window.__detPanelRose || (window.DetPanel && window.DetPanel.__rose);
          if (d && d.getVitals) return d.getVitals();
        } catch(e){ return {error:e.message}; }
        return null;
      })()`);
      result.checks.roseVitals = vitals;
      // 独立 harness 未加载 main.js，set-titlebar-theme / set-language handler 缺失属预期；
      // webSecurity 警告打包后消失。仅统计真实运行时异常。
      const realErrors = consoleErrors.filter(m =>
        !/No handler registered for 'set-titlebar-theme'/.test(m) &&
        !/No handler registered for 'set-language'/.test(m) &&
        !/Electron Security Warning/.test(m) &&
        !/severe security risks/.test(m) &&
        !/consult/.test(m) &&
        !/app is packaged/.test(m));
      result.checks.filteredConsoleErrors = realErrors;
      check('console-errors', realErrors.length === 0, realErrors.join(' | ').slice(0,600));
      result.ok = result.errors.length === 0;
    } catch (e) { result.errors.push('exception: ' + e.message); }
    try { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); } catch (_) {}
    console.log(JSON.stringify(result, null, 2));
    app.exit(result.ok ? 0 : 1);
  });
  win.loadFile(path.resolve(__dirname, '..', 'index.html'));
});
setTimeout(() => { result.errors.push('timeout'); try { fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); } catch (_) {} console.error('TIMEOUT', JSON.stringify(result)); app.exit(2); }, 20000);
