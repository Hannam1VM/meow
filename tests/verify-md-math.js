/* MEOW 回归验证：内置文档公式（离线 KaTeX）与徽章/图片渲染 */
'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');
require('../main.js');

const OUT = path.join(__dirname, 'results', 'md-math-verify.json');
const result = { ok: false, errors: [], checks: {} };
function check(name, cond, detail) {
  result.checks[name] = { ok: !!cond, detail: detail == null ? null : String(detail).slice(0, 400) };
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
    let p = finishLoad();
    await js("localStorage.setItem('meow.termsAccepted.v1','1'); localStorage.setItem('meow.termsAccepted.v1.1','1'); location.reload(); true");
    await p; await sleep(1800);

    const katexReady = await js("!!(window.katex && typeof window.katex.renderToString === 'function')");
    check('katex-offline-loaded', katexReady);

    const algo = await js(`(async () => {
      const rd = await window.api.openDoc('algorithm');
      const html = window.__mdview.render(rd.viewContent || '');
      const div = document.createElement('div'); div.innerHTML = html;
      return {
        katexCount: div.querySelectorAll('.katex').length,
        blockCount: div.querySelectorAll('.mv-math-block').length,
        inlineCount: div.querySelectorAll('.mv-math-inline').length,
        errorCount: div.querySelectorAll('.katex-error').length,
        hasRawDollar: html.includes('$$'),
        hasRawFrac: /\\\\frac\\{/.test(div.textContent || ''),
        imgCount: div.querySelectorAll('img.mv-img').length,
        brokenImg: [...div.querySelectorAll('img.mv-img')].filter(i => !/^(data:|https?:)/i.test(i.getAttribute('src') || '')).map(i => i.getAttribute('src')),
      };
    })()`);
    result.checks.algorithm = algo;
    check('algorithm-renders-katex', algo.katexCount >= 100 && algo.blockCount >= 30 && algo.inlineCount >= 100, JSON.stringify(algo));
    check('algorithm-no-raw-tex', !algo.hasRawDollar && !algo.hasRawFrac && algo.errorCount === 0, JSON.stringify(algo));
    check('algorithm-images-inlined', algo.imgCount >= 4 && algo.brokenImg.length === 0, JSON.stringify(algo));

    const readme = await js(`(async () => {
      const rd = await window.api.openDoc('readme');
      const html = window.__mdview.render(rd.viewContent || '');
      const div = document.createElement('div'); div.innerHTML = html;
      return {
        badges: div.querySelectorAll('img.mv-badge').length,
        linkedBadges: div.querySelectorAll('a img.mv-badge').length,
        strayBracket: /\\]\\(#优势\\)|\\]\\(LICENSE\\)/.test(div.textContent || ''),
        strayOpenBracket: /\\[\\s*\\n/.test(div.textContent || ''),
        logo: !!div.querySelector('img[alt="MEOW"][src^="data:image/png"]'),
      };
    })()`);
    result.checks.readme = readme;
    check('readme-badges-clean', readme.badges === 5 && readme.linkedBadges === 5 && !readme.strayBracket && !readme.strayOpenBracket, JSON.stringify(readme));
    check('readme-logo-rendered', readme.logo, JSON.stringify(readme));

    const cases = await js(`(() => {
      const tex = 'f(x;\\\\mu,\\\\sigma,lo,hi)=\\\\frac{\\\\dfrac{1}{\\\\sigma}\\\\varphi\\\\!\\\\left(\\\\dfrac{x-\\\\mu}{\\\\sigma}\\\\right)}{\\\\Phi\\\\!\\\\left(\\\\dfrac{hi-\\\\mu}{\\\\sigma}\\\\right)-\\\\Phi\\\\!\\\\left(\\\\dfrac{lo-\\\\mu}{\\\\sigma}\\\\right)},\\\\quad x\\\\in[lo,hi]';
      const html = window.__mdview.render('$$\\n' + tex + '\\n$$');
      const div = document.createElement('div'); div.innerHTML = html;
      return { katex: div.querySelectorAll('.katex').length, err: div.querySelectorAll('.katex-error').length, raw: html.includes('$$') };
    })()`);
    result.checks.screenshotFormula = cases;
    check('screenshot-formula-rendered', cases.katex === 1 && cases.err === 0 && !cases.raw, JSON.stringify(cases));

    const codeMath = await js(`(() => {
      const html = window.__mdview.render('价格 \u0060$10\u0060 与行内 $x\\\\sim N(\\\\mu,\\\\sigma^2)$。');
      const div = document.createElement('div'); div.innerHTML = html;
      return { code: div.querySelectorAll('code').length, katex: div.querySelectorAll('.katex').length, codeText: (div.querySelector('code')||{}).textContent };
    })()`);
    result.checks.codeMath = codeMath;
    check('code-span-protected', codeMath.code === 1 && codeMath.codeText === '$10' && codeMath.katex === 1, JSON.stringify(codeMath));

    const sweep = await js(`(async () => {
      const keys = ['readme','params','aesthetic','index','module','algorithm','flow','rose','planning','requirements','terms','privacy','security','features','manual'];
      const bad = [];
      let totalImg = 0, totalMath = 0;
      for (const k of keys) {
        const rd = await window.api.openDoc(k);
        if (!rd || !rd.ok) { bad.push(k + ':open-fail'); continue; }
        const html = window.__mdview.render(rd.viewContent || '');
        const div = document.createElement('div'); div.innerHTML = html;
        const txt = div.textContent || '';
        if (html.includes('$$') || /\\\\frac\\{/.test(txt) || /!\\[[^\\]]*\\]\\([^)]+\\)/.test(txt)) bad.push(k + ':raw-markup');
        if (div.querySelectorAll('.katex-error').length) bad.push(k + ':katex-error');
        for (const im of div.querySelectorAll('img.mv-img')) {
          totalImg++;
          const s = im.getAttribute('src') || '';
          if (!/^(data:image\\/|https?:|app\\.png)/i.test(s)) bad.push(k + ':broken-img:' + s.slice(0, 40));
        }
        totalMath += div.querySelectorAll('.katex').length;
      }
      return { checked: keys.length, totalImg, totalMath, bad };
    })()`);
    result.checks.docSweep = sweep;
    check('all-docs-clean', sweep.bad.length === 0 && sweep.totalMath >= 180 && sweep.totalImg >= 20, JSON.stringify(sweep));

    result.ok = result.errors.length === 0;
  } catch (e) {
    result.errors.push('exception: ' + (e && e.stack || e));
  } finally {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
    console.log('MD_MATH_VERIFY ' + JSON.stringify(result));
    app.exit(result.ok ? 0 : 1);
  }
});
