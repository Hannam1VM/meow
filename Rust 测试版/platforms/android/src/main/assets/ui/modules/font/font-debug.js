'use strict';
/**
 * font-debug.js — 学习通 hash 字体加密调试台（主进程）
 *
 * 方法参考 https://shakaianee.top/archives/558/ ：
 * 1. 题目页 SSR 内联 @font-face（.font-cxsecret），字体 base64 随页面下发；
 * 2. 密文 Unicode 与字形一一对应，密钥每次页面加载随机变化；
 * 3. 取 TTF 字形坐标做 SHA256，和思源黑体字形的 hash 对照得到 密文→原文 map；
 * 4. 逐字替换解密；页面抽取流程已在 core.js 中自动走这条链路。
 *
 * 本模块提供「拾取当前页字体 / 解密输入文本 / 环境自检」的可视调试入口。
 * Agent 归属：font-agent
 */
const { chromium } = require('playwright-core');
const core = require('../../core');
const CDP = process.env.CX_CDP || 'http://127.0.0.1:9222';

async function inspect() {
  let browser = null;
  try {
    browser = await chromium.connectOverCDP(CDP);
    const ctx = browser.contexts()[0];
    const pages = ctx.pages().filter((p) => /chaoxing\.com/i.test(p.url()));
    const page = pages.find((p) => /studentstudy|mycourse|exam|work|test/.test(p.url())) || pages[0];
    if (!page) return { ok: false, error: 'Edge 中没有打开学习通题目页' };
    const fonts = await core.findCipherFonts(page).catch(() => []);
    const sample = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[class*=font-cxsecret],.question,.tiMu,.clearfix')]
        .map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim())
        .filter((s) => s.length > 8 && s.length < 260);
      return nodes.slice(0, 3).join(' ');
    }).catch(() => '');
    return {
      ok: true, url: page.url(), fonts: fonts.length,
      fontNames: fonts.map((f, i) => 'font#' + (i + 1) + ' (' + String(f).length + ' chars)'),
      sample, garbled: core.looksGarbled(sample),
    };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  } finally { if (browser) await browser.close().catch(() => {}); }
}

async function decode(text, fonts) {
  try {
    const sample = String(text || '');
    if (!sample) return { ok: false, error: '请输入待解密文本' };
    const best = await core.chooseDecipherMap(sample, fonts || []);
    if (!best) return { ok: false, error: '未找到匹配的字体映射（可先点「拾取当前页字体」或一键配置环境）', decoded: sample };
    const map = best.map;
    const decoded = sample.replace(/[\s\S]/g, (ch) => map[ch] || ch);
    return {
      ok: true, decoded, covered: best.covered, mapSize: Object.keys(map).length,
      from: best.live ? '当前页字体' : '缓存字体',
    };
  } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
}

module.exports = { inspect, decode, REFERENCE: 'https://shakaianee.top/archives/558/' };
