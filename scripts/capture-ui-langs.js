/* MEOW 实机 UI 截图：连接真实 Electron 窗口（CDP），逐语言切换并截图。
 * 需要先启动应用：electron . --remote-debugging-port=9222
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const OUT = path.resolve(__dirname, '..', 'docs', 'screenshots');
const CDP = process.env.MEOW_CDP || 'http://127.0.0.1:9222';
const LANGS = [
  { code: 'zh-CN', name: '简体中文' },
  { code: 'zh-TW', name: '繁體中文' },
  { code: 'en',    name: 'English' },
  { code: 'ja',    name: '日本語' },
  { code: 'ko',    name: '한국어' },
  { code: 'fr',    name: 'Français' },
  { code: 'de',    name: 'Deutsch' },
  { code: 'es',    name: 'Español' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let browser;
  for (let attempt = 0; attempt < 30 && !browser; attempt++) {
    try { browser = await chromium.connectOverCDP(CDP); }
    catch (e) { await sleep(1000); }
  }
  if (!browser) throw new Error('无法连接 Electron CDP: ' + CDP);

  const contexts = browser.contexts();
  let page = null;
  for (const ctx of contexts) {
    for (const p of ctx.pages()) {
      if (/index\.html/.test(p.url())) { page = p; break; }
    }
    if (page) break;
  }
  if (!page) throw new Error('CDP 中未找到 index.html 页面，当前页面: ' +
    contexts.flatMap((c) => c.pages()).map((p) => p.url()).join(', '));

  // 重新加载以应用最新 UI，等主窗口完成启动动画（splash 900ms）并渲染完毕
  await page.reload({ waitUntil: 'load' });
  await sleep(2200);
  const info = await page.evaluate(() => ({
    ua: navigator.userAgent,
    size: [window.innerWidth, window.innerHeight],
    lang: window.__i18n ? 'ok' : 'missing',
  }));
  console.log('页面就绪:', JSON.stringify(info));

  const manifest = [];
  for (const lang of LANGS) {
    await page.evaluate((code) => {
      localStorage.setItem('meow_lang', code);
      if (window.__i18n) window.__i18n.setLang(code);
    }, lang.code);
    await page.mouse.move(1300, 800); // 移开鼠标，避免工具栏 tooltip 入镜
    await sleep(1200); // 让图标入场/扫描/粒子动画稳定在一帧好看的状态

    const probe = await page.evaluate(() => ({
      title: document.querySelector('[data-i18n="md.openTitle"]')?.textContent?.trim(),
      open:  document.querySelector('#btnOpenMd span')?.textContent?.trim(),
      hero:  document.querySelector('[data-i18n="welcome.title"]')?.textContent?.trim(),
      tag:   document.querySelector('[data-i18n="welcome.tag"]')?.textContent?.trim(),
      heroAnim: !!document.querySelector('.md-hero .stage'),
    }));
    const file = path.join(OUT, `ui-${lang.code}.png`);
    await page.screenshot({ path: file, animations: 'allow' });
    manifest.push({ code: lang.code, name: lang.name, file: path.basename(file), ...probe });
    console.log(`${lang.code.padEnd(6)} ${lang.name.padEnd(10)} -> ${path.basename(file)}  ${JSON.stringify(probe)}`);
  }

  // 恢复中文，避免影响用户后续使用
  await page.evaluate(() => {
    localStorage.setItem('meow_lang', 'zh-CN');
    if (window.__i18n) window.__i18n.setLang('zh-CN');
  });

  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({
    capturedAt: new Date().toISOString(), cdp: CDP, page: info, screenshots: manifest,
  }, null, 2), 'utf8');
  console.log('截图完成:', OUT);
  await browser.close();
})().catch((e) => { console.error('截图失败:', e.message); process.exit(1); });
