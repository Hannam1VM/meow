'use strict';
/**
 * catalog-discovery.js — 从学习通首页「课程」进入，递归文件夹发现全部课程，
 * 并对每门课抽取章节测试 / 作业 / 考试 / 知识点例题等所有含题页面。
 *
 * 实测 DOM（2026-12）：
 *   课程入口：i.chaoxing.com/base 左侧 li[div name="课程"] 的 dataurl
 *   = https://mooc2-ans.chaoxing.com/visit/interaction?s=...
 *   课程卡片：#courseList .course[id^="c_"]，.course-name，a[href*=stucoursemiddle]
 *   文件夹：li[id^="folder_"]，点击调用 intoFolder(fileid)
 *   课程主页会 302 到 mycourse/stu?courseid=...&clazzid=...&cpi=...&enc=...
 *
 * Agent 归属：catalog-agent
 */
const { chromium } = require('playwright-core');
const core = require('../../core');

const CDP = process.env.CX_CDP || 'http://127.0.0.1:9222';
const FALLBACK_COURSE_URL = 'https://mooc2-ans.chaoxing.com/visit/interaction?s=a548613618fbf98e50ba4d24fc8a744b';

const READ_COURSES = `(() => {
  const txt = (e) => (e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim();
  const courses = [...document.querySelectorAll('#courseList .course[id^="c_"]')].map((el) => {
    const link = [...el.querySelectorAll('a[href*="stucoursemiddle"]')][0];
    const href = link ? link.href : '';
    const q = new URL(href || location.href);
    return {
      id: el.id.replace('c_', ''),
      name: txt(el.querySelector('.course-name') || el) || '未命名课程',
      clazzid: q.searchParams.get('clazzid') || (el.className.match(/stu_(\\d+)/) || [])[1] || '',
      cpi: q.searchParams.get('cpi') || '',
      homeUrl: href,
    };
  }).filter((c) => c.id && c.homeUrl);
  const folders = [...document.querySelectorAll('li[id^="folder_"]')].map((el) => ({
    id: el.id.replace('folder_', ''),
    name: txt(el.querySelector('.file-name') || el.querySelector('.name-box') || el).slice(0, 40),
  })).filter((f) => f.id && f.name && !/重命名|删除/.test(f.name));
  return { courses, folders };
})()`;

async function courseEntryUrl(page) {
  try {
    await page.goto('https://i.chaoxing.com/base', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(1400);
    const url = await page.evaluate(() => {
      const items = [...document.querySelectorAll('li [name="课程"],li [name="課程"]')];
      for (const el of items) {
        const u = el.getAttribute('dataurl') || el.dataset.url || '';
        if (/interaction|course/i.test(u)) return u;
      }
      return '';
    });
    return url || FALLBACK_COURSE_URL;
  } catch (_) { return FALLBACK_COURSE_URL; }
}

async function collectCourses(page, entry, opts) {
  opts = opts || {};
  const out = [];
  const seen = new Set();
  // 全局停止 + 最小等待：发现过程中持续报告进度，用户对「正在做什么」始终可见
  const report = (label) => { if (opts.onProgress) opts.onProgress(out.length, 0, label); };
  const guard = () => {
    if (opts.shouldStop && opts.shouldStop()) {
      if (opts.shouldStopThrow) throw new Error('__MEOW_STOPPED__');
      return true;
    }
    return false;
  };
  // 等待拆成小步，既满足可见性，又能及时响应停止信号
  async function visibleWait(ms) {
    const step = 200;
    for (let waited = 0; waited < ms; waited += step) {
      if (guard()) return;
      await page.waitForTimeout(Math.min(step, ms - waited));
    }
  }
  const visitedFolders = new Set();   // 全局按 folder id 去重，防止同一文件夹在各层重复递归
  const MAX_FOLDERS = 24;             // 安全上限：避免异常 DOM 导致无限展开
  async function walk(folderIds, pathNames, depth) {
    if (depth > 4 || guard() || visitedFolders.size >= MAX_FOLDERS) return;
    report(pathNames.length ? pathNames.join(' / ') : '课程首页');
    await page.goto(entry, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await visibleWait(1200);
    if (guard()) return;
    for (const fid of folderIds) {
      await page.evaluate((id) => { try { window.intoFolder(id); } catch (_) {} }, fid);
      await visibleWait(500);
      if (guard()) return;
    }
    const snap = await page.evaluate(READ_COURSES).catch(() => ({ courses: [], folders: [] }));
    snap.courses.forEach((c) => {
      const key = c.id + '|' + c.clazzid;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ ...c, folder: pathNames.join(' / ') || '' });
    });
    report('已发现 ' + out.length + ' 门课程');
    if (opts.onCourses) opts.onCourses(out.slice());
    for (const f of snap.folders) {
      if (visitedFolders.has(f.id)) continue;   // 同一文件夹只进一次
      visitedFolders.add(f.id);
      await walk(folderIds.concat(f.id), pathNames.concat(f.name), depth + 1);
    }
  }
  await walk([], [], 0);
  return out;
}

async function discover(opts) {
  opts = opts || {};
  let browser = null, page = null;
  try {
    browser = await chromium.connectOverCDP(CDP);
    const ctx = browser.contexts()[0];
    if (!ctx) return { ok: false, error: 'CDP 无可用 context，请先启动 Edge' };
    page = await ctx.newPage();
    const status = await core.checkStatus().catch(() => ({ loggedIn: false }));
    if (!status.loggedIn) return { ok: false, error: '尚未登录学习通，请先扫码登录', courses: [] };
    const entry = await courseEntryUrl(page);
    const courses = await collectCourses(page, entry, opts);
    // 不再输出无意义的「大一上 / 大一下」分组，仅保留扁平课程选项
    const folders = [...new Set(courses.map((c) => c.folder).filter(Boolean))];
    return { ok: true, courses, folders, total: courses.length, entry };
  } catch (e) {
    const stopped = e && e.message === '__MEOW_STOPPED__';
    return { ok: false, stopped, error: stopped ? '' : ((e && e.message) || String(e)), courses: [] };
  } finally {
    try { if (page) await page.close(); } catch (_) {}
    try { if (browser) await browser.close(); } catch (_) {}
  }
}

async function plan(opts) {
  opts = opts || {};
  const ids = new Set(opts.courseIds || []);
  const kinds = new Set(opts.kinds || ['quiz', 'homework', 'exam', 'knowledge']);
  let browser = null, page = null;
  const items = [], errors = [];
  const total = [...ids].length;
  const guard = () => {
    if (opts.shouldStop && opts.shouldStop()) {
      if (opts.shouldStopThrow) throw new Error('__MEOW_STOPPED__');
      return true;
    }
    return false;
  };
  try {
    browser = await chromium.connectOverCDP(CDP);
    const ctx = browser.contexts()[0];
    page = await ctx.newPage();
    const courses = opts.courses || [];
    let i = 0;
    for (const c of courses) {
      if (!ids.has(c.id)) continue;
      i++;
      if (guard()) break;
      if (opts.onProgress) opts.onProgress(i, total, c.name);
      try {
        await page.goto(c.homeUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(3200);
        const off = core.silenceDialogs(page);
        const add = (list, kind) => {
          (list || []).forEach((x) => {
            if (!x || !x.url) return;
            items.push({
              courseId: c.id, course: c.name, folder: c.folder || '',
              kind, title: x.title || kind, url: x.url,
            });
          });
        };
        if (kinds.has('quiz') || kinds.has('knowledge')) {
          const quiz = await core.scanCatalogQuizzes(page, 3500).catch(() => ({ ok: false }));
          if (quiz.ok) add(quiz.items.filter((x) => /测验|考试|测试|小结|作业|习题|练习|试卷|测评|自测/.test(x.title || '')), '章节测试');
          const know = await core.scanCatalogKnowledge(page).catch(() => ({ ok: false }));
          if (know.ok && kinds.has('knowledge')) add(know.items, '课程例题');
        }
        if (kinds.has('homework') || kinds.has('exam')) {
          const he = await core.scanHomeworkExams(page, 3500).catch(() => ({ ok: false }));
          if (he.ok) {
            if (kinds.has('homework')) add(he.items.filter((x) => x.kind === '作业'), '作业');
            if (kinds.has('exam')) add(he.items.filter((x) => x.kind === '考试'), '考试');
          }
        }
        off();
      } catch (e) {
        errors.push(c.name + ': ' + ((e && e.message) || e));
      }
    }
    const seen = new Set();
    const unique = items.filter((x) => {
      const k = x.url; if (seen.has(k)) return false; seen.add(k); return true;
    });
    return { ok: true, items: unique, errors, total: unique.length };
  } catch (e) {
    const stopped = e && e.message === '__MEOW_STOPPED__';
    return { ok: false, stopped, error: stopped ? '' : ((e && e.message) || String(e)), items, errors };
  } finally {
    try { if (page) await page.close(); } catch (_) {}
    try { if (browser) await browser.close(); } catch (_) {}
  }
}

module.exports = { discover, plan, FALLBACK_COURSE_URL };
