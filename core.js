'use strict';
/**
 * core.js — 学习通题目提取核心（自包含，供桌面 GUI 调用）
 * 通过 CDP 接管已登录的 Edge；只读取页面，不填写不提交。
 */
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync, spawn } = require('child_process');

/* ============ CDP 随机参数延宕注入（统一预测模型，见 算法说明.md） ============
 * 把模型的随机参数公式落到页面各项 CDP 操作上，注入"可期待的实际延宕"。
 * 由 config.defaults.json 的 cdpDelay 控制：
 *   enabled:true（默认）→ 按 7/6 定理注入延宕（总量 ≤ T0/6，总体时间 ≤ 7/6·T0），
 *                         并按心跳节拍切片。角色可用 cdpDelay.role 指定。
 *   enabled:false → 完全不改变原行为（在 config/defaults.json 中关闭）。
 */
let _delayCfg = null;
function delayCfg() {
  if (_delayCfg) return _delayCfg;
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'defaults.json'), 'utf8')).cdpDelay || {}; } catch (_) {}
  _delayCfg = {
    enabled: cfg.enabled === true,
    role: cfg.role || '中等生',
    seed: cfg.seed != null ? cfg.seed : 20261221,
    expectedOps: cfg.expectedOps || 30,
  };
  return _delayCfg;
}
/** 用延迟模型包装一个 page/frame；返回注入器（未启用返回 null） */
function attachDelay(target, waitMs, isFrame) {
  const c = delayCfg();
  if (!c.enabled) return null;
  try {
    const DM = require('./delay-model');
    const di = new DM.BudgetInjector({
      baseTotalMs: Math.max(3000, Number(waitMs) || 9000),
      expectedOps: c.expectedOps, roleName: c.role, seed: c.seed,
    });
    DM.wrapPageBudget(target, di, { isFrame: !!isFrame });
    return di;
  } catch (_) { return null; }
}

/** 异步执行 python 脚本并通过 stdin 传入 JSON（execFile 不支持 input，改用 spawn 手写 stdin） */
function runPythonStdin(py, script, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    let out = '', err = '', done = false;
    const child = spawn(py, [script], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    const timer = setTimeout(() => { if (!done) { done = true; child.kill(); reject(new Error('python timeout')); } }, timeoutMs || 30000);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    child.on('close', () => { if (!done) { done = true; clearTimeout(timer); resolve({ stdout: out, stderr: err }); } });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

const CDP = process.env.CX_CDP || 'http://127.0.0.1:9222';
// 打包成 asar 后，Python 子进程无法读取 asar 虚拟文件系统里的脚本/字体，
// 这些资源在 build.asarUnpack 中解包到 app.asar.unpacked，需把路径重定向过去。
const RES_BASE = __dirname.replace(/app\.asar([\\/]|$)/, 'app.asar.unpacked$1');
/* 登录态文件：绝不能写进 app.asar（asar 是只读虚拟文件系统，Electron fs 写入会报
 * "ENOENT, .cx-auth.json not found in ...\app.asar"）。main.js 启动时把 userData 下
 * 的可写路径注入进来；独立脚本运行时回退到环境变量 / __dirname，并在保存时自动兜底。 */
let AUTH_FILE = process.env.MEOW_AUTH_FILE || path.join(__dirname, '.cx-auth.json');
const isAsarPath = (p) => /app\.asar([\\/]|$)/i.test(String(p || ''));
function setAuthFile(p) { if (p && typeof p === 'string') AUTH_FILE = p; }
function authFile() { return AUTH_FILE; }
function userDataAuthFile() {
  try {
    const { app } = require('electron');
    if (app && app.isReady && app.isReady()) return path.join(app.getPath('userData'), '.cx-auth.json');
  } catch (_) {}
  const base = process.env.APPDATA || process.env.LOCALAPPDATA || os.homedir();
  return path.join(base, 'meow', '.cx-auth.json');
}
function legacyAuthCandidates() {
  const unpacked = __dirname.replace(/app\.asar([\\/]|$)/, 'app.asar.unpacked$1');
  return [path.join(__dirname, '.cx-auth.json'), path.join(unpacked, '.cx-auth.json')];
}
/** 把旧版写在程序目录 / asar 内的 .cx-auth.json 一次性迁移到可写目录，避免用户重扫二维码 */
function migrateLegacyAuth(extraPaths) {
  const target = isAsarPath(AUTH_FILE) ? userDataAuthFile() : AUTH_FILE;
  try {
    if (fs.existsSync(target) && fs.statSync(target).size > 2) {
      if (target !== AUTH_FILE) AUTH_FILE = target;
      return { ok: true, migrated: false, file: target };
    }
  } catch (_) {}
  const candidates = [].concat(Array.isArray(extraPaths) ? extraPaths : [], legacyAuthCandidates());
  for (const src of candidates) {
    try {
      if (!src || src === target || !fs.existsSync(src)) continue;
      const raw = fs.readFileSync(src, 'utf8');
      if (!raw || raw.length < 2) continue;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.cookies)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, raw, 'utf8');
      AUTH_FILE = target;
      return { ok: true, migrated: true, from: src, file: target, cookies: parsed.cookies.length };
    } catch (_) {}
  }
  return { ok: false, file: target };
}
const DECIPHER_PY = path.join(RES_BASE, 'resources', 'decipher', 'decipher.py'); // 字体反混淆解密器（Python 子进程要读真实文件）
const FONT_DIR = path.join(RES_BASE, 'fonts'); // 历史字体缓存（Python 子进程要读真实文件）
const normUrl = (u) => (u || '').split('#')[0].replace(/\/+$/, '');
function urlMatch(a, b) { const x = normUrl(a), y = normUrl(b); return x === y || x.includes(y) || y.includes(x); }

/* ============ 含题 payload 分类体系（章节测验 / 测验 / 小结 / 练习 / 作业 / 考试 / 例题 / 课堂活动 / 题库） ============
 * 学习通各课程模板差异大：题目可能藏在「2 章节测验」标签、「单元小结」标签、
 * 随堂练习、课堂活动、课后习题、例题解析或题库链接里。统一在此定义关键词、
 * 优先级与归属分组，供目录发现、tab 切换、嵌入式链接扫描与结果分组共用。
 */
const PAYLOAD_CLASSES = [
  { type: 'quiz',     label: '章节测验', group: 'quiz',      priority: 100, re: /章节测验|章节测试|单元测试|单元测验|随堂测验|课堂测验|随堂测试|课堂测试|章节自测|自测题|自测|测验|测试|测评|小测|摸底测|达标测/i },
  { type: 'summary',  label: '单元小结', group: 'quiz',      priority: 92,  re: /单元小结|章节小结|知识小结|本节小结|本章小结|学习小结|课堂小结|单元总结|章节总结|小结|总结/i },
  { type: 'practice', label: '随堂练习', group: 'quiz',      priority: 88,  re: /随堂练习|课堂练习|课后练习|课后习题|章节练习|专项练习|同步练习|强化练习|练习|习题|实训|训练/i },
  { type: 'homework', label: '作业',     group: 'homework',  priority: 82,  re: /课后作业|章节作业|平时作业|作业题|作业|任务点/i },
  { type: 'exam',     label: '考试',     group: 'exam',      priority: 76,  re: /期末考试|期中考试|结课考试|模拟考试|阶段考试|随堂考试|考试|试卷|真题|试题/i },
  { type: 'example',  label: '例题',     group: 'knowledge', priority: 70,  re: /典型例题|课程例题|知识点例题|例题解析|例题|案例题|案例分析/i },
  { type: 'activity', label: '课堂活动', group: 'quiz',      priority: 62,  re: /课堂活动|主题讨论|互动问答|投票|问卷|抢答|话题|讨论/i },
  { type: 'bank',     label: '题库',     group: 'quiz',      priority: 56,  re: /题库|错题集|错题本|试题库|习题库/i },
  { type: 'answer',   label: '答案',     group: 'knowledge', priority: 50,  re: /答案解析|参考答案|习题答案|试题解析|答案|解析/i },
];
const PAYLOAD_TITLE_RE = new RegExp(PAYLOAD_CLASSES.filter((c) => !['activity', 'answer'].includes(c.type)).map((c) => c.re.source).join('|'), 'i');
const PAYLOAD_TAB_RE = new RegExp(PAYLOAD_CLASSES.map((c) => c.re.source).join('|'), 'i');
// 直接指向含题内容的 URL 特征（用于扫描页面/iframe 内的嵌入式载荷链接）
const PAYLOAD_URL_RE = /(?:mooc1|mooc2(?:-ans)?|mobilelearn)\.chaoxing\.com\/(?:[^"'\s]*?)(?:studentstudy|mycourse\/stu|dowork|doHomeWorkNew|doHomework|\/work\/(?:view|task|list)|exam-ans|exam\/|reVersionPaper|selectWorkQuestion|YiPiYue|answerDetail|tiku|zujuan|question|practice|quiz|\/test\/|interaction|stuActiveList|active|discuss|survey|vote|\/cards\?)/i;

function classifyPayload(text, url) {
  const s = String(text || '');
  for (const c of PAYLOAD_CLASSES) {
    if (c.re.test(s)) return { type: c.type, label: c.label, group: c.group, priority: c.priority };
  }
  const u = String(url || '');
  if (/dowork|doHomeWork|\/work\//i.test(u)) return { type: 'homework', label: '作业', group: 'homework', priority: 82 };
  if (/exam-ans|reVersionPaper|\/exam\//i.test(u)) return { type: 'exam', label: '考试', group: 'exam', priority: 76 };
  if (/selectWorkQuestion|YiPiYue|answerDetail/i.test(u)) return { type: 'example', label: '例题', group: 'knowledge', priority: 70 };
  if (/tiku|zujuan|question|practice|quiz|\/test\//i.test(u)) return { type: 'bank', label: '题库', group: 'quiz', priority: 56 };
  if (/active|interaction|discuss|survey|vote/i.test(u)) return { type: 'activity', label: '课堂活动', group: 'quiz', priority: 62 };
  if (/studentstudy|cards\?/i.test(u)) return { type: 'quiz', label: '章节测验', group: 'quiz', priority: 100 };
  return { type: 'unknown', label: '含题页面', group: 'quiz', priority: 10 };
}

/* ============ 注入页面执行的工具库（序列化后 eval） ============ */
function pageLib() {
  const norm = (s) => (s || '').replace(/\u00a0/g, ' ').replace(/\r/g, '').replace(/\s+/g, ' ').trim();

  const letterOf = (el) => {
    if (!el) return '';
    const d = el.getAttribute && (el.getAttribute('data') || el.getAttribute('data-letter'));
    if (d && /^[A-Za-z]$/.test(d.trim())) return d.trim().toUpperCase();
    const t = norm(el.innerText);
    let m = t.match(/^([A-Za-z])\s*[\.\、\:：\)\）]/) || t.match(/^([A-Za-z])\s/);
    if (m) return m[1].toUpperCase();
    if (/^[A-Za-z]$/.test(t)) return t.toUpperCase();
    return t ? t.charAt(0).toUpperCase() : '';
  };

  const questionNodes = () => {
    const sel = '.questionLi, .TiMu, div[id^="question"][typename], .questionItem, .question-item, '
      + 'div[class*="TiMu"], .zy-question, .tiku-question, li[data-questionid], li[data-qid], '
      + '.exam_question, .test_question, .practice-question, .question_box, .questionBox, '
      + '.question-main, .question-content, [data-question-id], [class*=questionLi], [class*=question_item]';
    let nodes = [...document.querySelectorAll(sel)];
    nodes = nodes.filter((n) => {
      const t = norm(n.innerText);
      if (t.length < 6 || t.length > 3000) return false;
      if (n.querySelector('.answerBg,input[type=radio],input[type=checkbox],textarea,input[type=text],[contenteditable=true],iframe[id^=ueditor]')) return true;
      if (n.querySelector('.rightAnswerContent,.stuAnswerContent,[class*=rightAnswer],[class*=stuAnswer],[class*=analysis],[class*=jieda]')) return true;
      if (/\/view|YiPiYue|selectWorkQuestion|answerDetail|studentstudy/.test(location.href)) return true;
      if (/[?？]|\(\s*\)|（\s*）|【\s*】/.test(t) && t.length < 1600) return true;
      return false;
    });
    // 兜底：章节页/题库页常无标准 class，按"1.【单选题】..."题号文本识别最小容器
    if (!nodes.length) {
      nodes = [...document.querySelectorAll('div,li,section,article')].filter((n) => {
        const t = norm(n.innerText);
        return /^\d+\s*[.、．]\s*【?\s*(单选题|多选题|判断题|填空题|简答题|不定项选择题|多项选择)/.test(t) && t.length < 2000;
      });
    }
    nodes = nodes.filter((n) => !nodes.some((o) => o !== n && n.contains(o)));
    return nodes;
  };

  // 完形填空（gestalt）：选项不在 .answerBg / input 里，而在 .mark_gestalt > dl.gestalt_row
  // 每组 dt=(1) / dd=A. word B. word ...；必须单独解析，否则导出只有答案字母没有单词。
  const clozeGroupsOf = (node) => {
    const rows = [...node.querySelectorAll('.mark_gestalt dl, dl.gestalt_row')];
    if (!rows.length) return [];
    const out = [];
    rows.forEach((dl) => {
      const label = norm((dl.querySelector('dt') || {}).innerText || '').slice(0, 20);
      // 只认 (1)/(2) 这类题号行，排除「我的答案 / 正确答案」同样用 dl 展示的区块
      if (!/^\(\d+\)$/.test(label)) return;
      const opts = [...dl.querySelectorAll('dd')].map((dd) => {
        const t = norm(dd.innerText || '').replace(/^[A-Da-d]\s*[\.\、\:：）\)]\s*/, '');
        const m = norm(dd.innerText || '').match(/^([A-Da-d])\s*[\.\、\:：）\)]/);
        return { letter: (m ? m[1] : '').toUpperCase(), text: t };
      }).filter((o) => o.text);
      if (opts.length) out.push({ label, options: opts });
    });
    return out;
  };

  const optionsOf = (node) => {
    if (node.querySelector('.answerBg')) {
      return [...node.querySelectorAll('.answerBg')].map((o) => {
        const num = o.querySelector('.num_option, .num_option_dx');
        const body = o.querySelector('.answer_p') || o;
        return { el: o, letter: letterOf(num) || letterOf(o), text: norm(body.innerText) };
      });
    }
    const ins = [...node.querySelectorAll('input[type=radio],input[type=checkbox]')];
    if (ins.length) {
      return ins.map((inp) => {
        const box = inp.closest('li') || inp.closest('label') || inp.parentElement;
        return { el: inp, letter: letterOf(box), text: norm(box && box.innerText), _input: inp };
      });
    }
    return [...node.querySelectorAll('li,p,div')].filter((e) => /^[A-Za-z]\s*[\.\、\:：）\)]/.test(norm(e.innerText)))
      .slice(0, 8).map((e) => ({ el: e, letter: letterOf(e), text: norm(e.innerText) }));
  };

  const hiddenAnswer = (node) => {
    const qid = (node.id || '').replace('question', '');
    const el = node.querySelector('input#answer' + qid) || node.querySelector('input[name="answer' + qid + '"]');
    return el ? (el.value || '') : '';
  };

  const textFields = (node) => [...node.querySelectorAll('textarea,input[type=text],[contenteditable=true]')]
    .filter((e) => !e.disabled && e.type !== 'hidden');

  // 把"我的答案：A ✓ 25.0 分" / "正确答案：A" 清洗成纯答案
  // 关键：只有"整个答案本身就是字母选项"时才提取字母；填空/简答的文本答案必须原样保留，
  // 绝不能用 [A-Da-d] 全局匹配——否则像 "A bald eagle ..." 会被拼成 BAABBAAA... 乱码串。
  const cleanAns = (s) => {
    if (!s) return '';
    let t = norm(s).replace(/^(我的答案|正确答案|标准答案|参考答案|答案)\s*[:：]?\s*/, '');
    // 去掉尾部得分："A  25.0 分" / "confess ✓ 5分"
    t = t.replace(/\s*[√×✓✗]?\s*\d+(?:\.\d+)?\s*分\s*$/, '').trim();
    t = t.replace(/\s*[√×✓✗]\s*$/, '').trim();
    if (!t) return '';
    // 判断题符号
    if (/^[√×对错]{1,4}$/.test(t)) return t;
    // 纯字母选项（去掉分隔符后仅由 A-D 组成，长度 1-8）：A / AB / CAC / A,B
    const compact = t.replace(/[\s,，、\/|]+/g, '');
    if (/^[A-Da-d]{1,8}$/.test(compact)) return compact.toUpperCase();
    // 其余是文本答案（填空/简答/英文句子/中文），原样保留，绝不逐字母提取
    return t.slice(0, 300);
  };

  const answerOf = (node) => {
    const pick = (sel) => { const e = node.querySelector(sel); return e ? norm(e.innerText) : ''; };
    let right = cleanAns(pick('.rightAnswerContent, .rightAnswer, .correctAnswer, [class*=rightAnswer]'));
    let mine = cleanAns(pick('.stuAnswerContent, .myAnswer, [class*=stuAnswer], [class*=myAnswer]'));
    let analysis = pick('.analyzeContent, .analysisContent, .answerAnalysis, [class*=analysis], [class*=jieda], [class*=ji_da]');
    let score = pick('.totalScore, [class*=totalScore]').replace(/分$/, '').trim();
    const src = [];
    if (right) src.push('page-right');
    if (mine) src.push('page-stu');
    if (analysis) src.push('page-analysis');

    const correctMarks = [];
    [...node.querySelectorAll('.answerBg, li, [class*=option], [class*=Option]')].forEach((o) => {
      const cls = (typeof o.className === 'string' ? o.className : '') + ' ' + (o.getAttribute('data-correct') || '');
      const label = o.querySelector('.num_option, .num_option_dx') || o;
      const letter = letterOf(label);
      const looksRight = /\b(right|correct|true|dui)\b/i.test(cls) || o.getAttribute('data-correct') === 'true';
      if (looksRight && letter) correctMarks.push(letter);
    });
    if (!right && correctMarks.length) { right = correctMarks.join(''); src.push('option-mark'); }

    const full = norm(node.innerText);
    // 我的答案：截图里是"我的答案：C"，可能带得分"25.0 分"
    if (!mine) {
      const m = full.match(/我的答案\s*[:：]\s*([^\n\r，。；]{1,120})/);
      if (m) { mine = cleanAns(m[1]); src.push('inline-mine'); }
    }
    if (!right) {
      const m = full.match(/(?:正确答案|参考答案|标准答案|答案)\s*[:：]?\s*([^\n\r，。；]{1,120})/);
      if (m) { right = cleanAns(m[1]); src.push('inline-text'); }
    }
    // 若题目带"我的答案"且标记正确（绿色对勾/正确），可推断正确答案=我的答案
    if (!right && mine && /正确|√|对/.test(full) && !/错误|×|错/.test(full)) {
      right = mine; src.push('inferred-from-mine-correct');
    }
    if (!analysis) {
      const m = full.match(/(?:答案解析|解析|详解|点拨)\s*[:：]?\s*(.{4,600})/);
      if (m) { analysis = m[1]; src.push('inline-analysis'); }
    }
    const hidden = hiddenAnswer(node);
    if (!right && hidden) { right = hidden.toUpperCase(); src.push('hidden-field'); }

    return {
      right: right || null, mine: mine || null, analysis: analysis || null,
      score: score || null, source: [...new Set(src)].join('+') || 'none',
    };
  };

  const detectPageType = () => {
    const url = location.href;
    const text = (document.body.innerText || '').slice(0, 2000);
    const nodes = questionNodes();
    let answerNodes = 0;
    nodes.forEach((n) => { if (n.querySelector('.rightAnswerContent,[class*=rightAnswer],.stuAnswerContent')) answerNodes++; });
    if (/\/work\/view|YiPiYue|selectWorkQuestion|answerDetail/.test(url) || answerNodes > 0 || /正确答案|我的答案|答案解析/.test(text)) return 'review';
    if (/dowork|doHomeWorkNew|doHomework/.test(url)) return 'do';
    if (/题库|tiku|zujuan|练习|practice|question/.test(url)) return 'bank';
    if (nodes.length) return 'unknown-with-questions';
    return 'unknown';
  };

  const template = () => (document.querySelector('.questionLi') ? 'mooc2' : (document.querySelector('.TiMu') ? 'legacy' : 'generic'));

  const collect = () => {
    const nodes = questionNodes();
    const qs = nodes.map((node, i) => {
      const titleEl = node.querySelector('h3, h2, .mark_name, .Zy_TItle, .Cy_TItle, .qtContent, .TiMuTitle, .questionTitle, [class*=title]');
      const opts = optionsOf(node);
      const clozeGroups = clozeGroupsOf(node);
      if (clozeGroups.length && !opts.length) {
        // 完形填空：把每组选项展开成 A/B/C/D 供字体解密与「仅带答案」判断覆盖到单词
        clozeGroups.forEach((g) => g.options.forEach((o) => opts.push(o)));
      }
      const optTexts = opts.map((o) => o.text);
      const judge = optTexts.length === 2 && optTexts.every((t) => /^(正确|错误|对|错|√|×|true|false|是|否)$/i.test(t.replace(/^[A-Da-d]\s*[\.\、\:：）\)]\s*/, '')));
      const isCloze = clozeGroups.length > 0;
      const type = isCloze ? 'text' : (opts.length
        ? (judge ? 'judge' : ((node.getAttribute('typename') || '').includes('多选') || opts.some((o) => o._input && o._input.type === 'checkbox') ? 'multi' : 'single'))
        : 'text');
      const ans = answerOf(node);
      const fields = textFields(node);
      const ue = [...node.querySelectorAll('iframe')].find((f) => /ueditor/i.test(f.id || f.className));
      return {
        index: i + 1,
        qid: (node.id || '').replace('question', ''),
        typename: (node.getAttribute('typename') || '').trim(),
        type,
        question: norm((titleEl || node).innerText).slice(0, 1600),
        options: opts.map((o) => ({ letter: o.letter, text: o.text })),
        clozeGroups,
        texts: fields.map((e) => (e.isContentEditable ? norm(e.innerText) : e.value || '')),
        editorText: ue && ue.contentDocument && ue.contentDocument.body ? norm(ue.contentDocument.body.innerText) : null,
        answer: ans.right || ans.mine || ans.analysis || ans.score ? ans : null,
        needsAnswer: !ans.right,
      };
    });
    const withAnswer = qs.filter((q) => q.answer);
    return {
      url: location.href, title: document.title, pageType: detectPageType(), template: template(),
      count: qs.length, answerCount: withAnswer.length,
      answerSources: [...new Set(withAnswer.map((q) => q.answer.source).filter(Boolean))],
      error: /长时间没有操作|没有此页面访问权限|重新进入课程|3003/.test((document.body.innerText || '').slice(0, 800))
        ? 'NO_PERMISSION_3003（会话超时或无访问权限：请在 Edge 重新进入课程后重试）'
        : (/3004/.test((document.body.innerText || '').slice(0, 500)) ? 'NO_PERMISSION_3004（链接可能缺 enc 或已失效）' : null),
      questions: qs,
    };
  };

  return { norm, letterOf, questionNodes, optionsOf, clozeGroupsOf, hiddenAnswer, textFields, answerOf, detectPageType, template, collect };
}

async function connect() {
  const browser = await chromium.connectOverCDP(CDP);
  const ctx = browser.contexts()[0];
  if (!ctx) throw new Error('CDP 连接无可用 context');
  return { browser, ctx };
}

/** 在后台创建标签页（不激活、不抢焦点），避免提取时不断跳出干扰用户正常使用。
 *  用 CDP 的 Target.createTarget + background:true；失败则降级为普通 newPage。 */
async function newBackgroundPage(ctx) {
  try {
    const browser = ctx.browser();
    if (!browser || !browser.newBrowserCDPSession) return await ctx.newPage();
    const before = new Set(ctx.pages());
    const cdp = await browser.newBrowserCDPSession();
    let targetId = null;
    try {
      const r = await cdp.send('Target.createTarget', { url: 'about:blank', background: true });
      targetId = r.targetId;
    } finally {
      await cdp.detach().catch(() => {});
    }
    if (!targetId) return await ctx.newPage();
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const added = ctx.pages().find((p) => !before.has(p));
      if (added) return added;
      await new Promise((r) => setTimeout(r, 120));
    }
    try {
      const cdp2 = await browser.newBrowserCDPSession();
      await cdp2.send('Target.closeTarget', { targetId });
      await cdp2.detach().catch(() => {});
    } catch (_) {}
  } catch (_) {}
  return await ctx.newPage();
}

/** 保存当前浏览器登录态（含会话 cookie），下次启动可直接注入，避免重复扫码 */
async function saveAuth() {
  try {
    const { browser, ctx } = await connect();
    const state = await ctx.storageState();
    const payload = JSON.stringify(state);
    let target = isAsarPath(AUTH_FILE) ? userDataAuthFile() : AUTH_FILE;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      fs.writeFileSync(target, payload, 'utf8');
    } catch (e) {
      // asar 只读 / 安装目录无写权限时自动回退到 userData，绝不让「记住登录」失败
      const fallback = userDataAuthFile();
      if (fallback !== target && /ENOENT|EACCES|EPERM|EROFS/.test(e.message || '')) {
        fs.mkdirSync(path.dirname(fallback), { recursive: true });
        fs.writeFileSync(fallback, payload, 'utf8');
        target = fallback;
      } else throw e;
    }
    AUTH_FILE = target;
    await browser.close().catch(() => {});
    return { ok: true, cookies: (state.cookies || []).length, file: target };
  } catch (e) { return { ok: false, error: e.message }; }
}

/** 把已保存的登录态注入当前浏览器 context */
async function restoreAuth() {
  try {
    let file = AUTH_FILE;
    if (!fs.existsSync(file)) {
      const m = migrateLegacyAuth();
      if (m.ok) file = m.file;
    }
    if (!fs.existsSync(file)) return { ok: false, error: '尚无已保存的登录态' };
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { browser, ctx } = await connect();
    const cookies = (state.cookies || []).filter((c) => /chaoxing\.com$/.test(c.domain));
    if (cookies.length) await ctx.addCookies(cookies);
    await browser.close().catch(() => {});
    return { ok: true, cookies: cookies.length, file };
  } catch (e) { return { ok: false, error: e.message }; }
}

/** 给页面挂上自动关闭 alert/confirm 的监听（detect 多终端提示是 alert，会卡住提取）
 *  options.accept=true 时点「确认」而不是取消——用于"重新进入课程/访问权限"这类需要确认的提示。 */
function silenceDialogs(page, options) {
  const opt = options || {};
  const handler = async (d) => {
    try {
      // 显式指定优先；否则 confirm 默认点「确认」，alert/beforeunload 关闭
      const accept = typeof opt.accept === 'boolean' ? opt.accept : (d.type() === 'confirm');
      if (accept) await d.accept();
      else await d.dismiss();
    } catch (_) {}
  };
  page.on('dialog', handler);
  return () => page.off('dialog', handler);
}

/** 检测学习通"长时间没有操作 / 没有访问权限 [3003]"拦截页 */
function permissionErrorFromText(text) {
  const t = String(text || '').slice(0, 800);
  if (/长时间没有操作/.test(t) || /没有此页面访问权限/.test(t) || /重新进入课程/.test(t) || /\[?3003\]?/.test(t)) {
    return 'NO_PERMISSION_3003（会话超时或无访问权限：请在 Edge 重新进入课程 / 重新登录后重试）';
  }
  if (/3004/.test(t)) return 'NO_PERMISSION_3004（链接可能缺 enc 或已失效）';
  return null;
}

/* ============ 字体反混淆（学习通用自定义字体把汉字码位换成生僻字） ============
 * 检测页面里的 font-cxsecret 内嵌字体，调 decipher.py 用字形比对拿到
 * 乱码字->真实字映射，再把结果对象里所有文本替换回来。每套字体映射随机，
 * 因此按当前页面字体动态解密。无 Python 环境或解密失败时静默跳过（返回原文）。
 */
function findPython() {
  const cands = [
    process.env.CX_PYTHON,
    path.join(process.env.LOCALAPPDATA || '', '..', '..', '.workbuddy', 'binaries', 'python', 'versions'),
  ].filter(Boolean);
  // 1) 环境变量指定
  if (process.env.CX_PYTHON && fs.existsSync(process.env.CX_PYTHON)) return process.env.CX_PYTHON;
  // 2) 扫描 WorkBuddy 内置 python
  try {
    const base = path.join(process.env.USERPROFILE || process.env.HOME || '', '.workbuddy', 'binaries', 'python', 'versions');
    if (fs.existsSync(base)) {
      for (const d of fs.readdirSync(base).sort().reverse()) {
        for (const name of ['python.exe', 'python3.exe']) {
          const p = path.join(base, d, name);
          if (fs.existsSync(p)) return p;
        }
      }
    }
  } catch (_) {}
  // 3) PATH 里的 python / py 启动器（其他终端配置不全时最常见的入口）
  for (const name of ['python', 'python3', 'py']) {
    try {
      const out = execFileSync(name, ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8', timeout: 5000, windowsHide: true }).trim();
      if (out) return name;
    } catch (_) {}
  }
  // 4) 常见安装路径兜底
  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Python'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Python'),
    'C:\\Python313', 'C:\\Python312', 'C:\\Python311', 'C:\\Python310', 'C:\\Python39',
  ].filter(Boolean);
  for (const root of roots) {
    try {
      for (const d of (fs.existsSync(root) ? fs.readdirSync(root) : []).sort().reverse()) {
        for (const name of ['python.exe', 'pythonw.exe']) {
          const p = path.join(root, d, name);
          if (fs.existsSync(p)) return p;
        }
      }
    } catch (_) {}
  }
  return null;
}

let _pyCache;
function pyBin() { if (_pyCache === undefined) _pyCache = findPython(); return _pyCache; }

/** 从页面所有 frame 里找所有可疑字体（内嵌 base64 或远程 ttf/woff URL） */
async function findCipherFonts(page) {
  const out = [];
  for (const f of page.frames()) {
    try {
      const found = await f.evaluate(async () => {
        let all = '';
        document.querySelectorAll('style').forEach((s) => { all += '\n' + (s.textContent || ''); });
        try {
          for (const sh of document.styleSheets) {
            let rs; try { rs = sh.cssRules; } catch (_) { continue; }
            for (const ru of rs) { try { all += '\n' + (ru.cssText || ''); } catch (_) {} }
          }
        } catch (_) {}
        const b64s = [];
        // 1) 所有内嵌 base64 字体（不依赖 font-family 名字，避免页面改名导致漏抓）
        const re = /base64,\s*(AAEAAA[A-Za-z0-9+/=\s]*?)(?:['")]|;|\s*$)/gi;
        let m;
        while ((m = re.exec(all))) {
          const b64 = m[1].replace(/\s+/g, '');
          if (b64.length > 3000) b64s.push(b64);
        }
        // 2) 远程字体：@font-face 里带 cxsecret 或 data 的 src URL
        const urls = [];
        for (const block of (all.match(/@font-face\s*\{[^}]*\}/gi) || [])) {
          const u = block.match(/url\(['"]?([^'")]+)['"]?\)/i);
          if (!u) continue;
          if (!/cxsecret|data:/i.test(block)) continue;
          if (!urls.includes(u[1])) urls.push(u[1]);
        }
        for (const u of urls) {
          try {
            const r = await fetch(u, { credentials: 'include' });
            if (!r.ok) continue;
            const buf = await r.arrayBuffer();
            let s = '';
            const bytes = new Uint8Array(buf);
            for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
            const b64 = btoa(s);
            if (b64.length > 3000) b64s.push(b64);
          } catch (_) {}
        }
        return [...new Set(b64s)];
      });
      for (const b64 of (found || [])) if (!out.includes(b64)) out.push(b64);
    } catch (_) {}
  }
  return out;
}

/** 兼容旧调用：取第一个字体 */
async function findCipherFont(page) {
  const list = await findCipherFonts(page);
  return list[0] || null;
}

/** 调 decipher.py 得到映射（带缓存：同一 base64 只解一次；异步，避免阻塞主进程） */
const _mapCache = {};
const _mapPending = {};
async function decipherMap(fontBase64) {
  if (_mapCache[fontBase64]) return _mapCache[fontBase64];
  if (_mapPending[fontBase64]) return _mapPending[fontBase64];
  const py = pyBin();
  if (!py || !fs.existsSync(DECIPHER_PY)) return null;
  _mapPending[fontBase64] = (async () => {
    try {
      const { stdout } = await runPythonStdin(py, DECIPHER_PY, { font_base64: fontBase64 }, 30000);
      const r = JSON.parse(String(stdout).trim().split('\n').pop());
      if (r && r.ok && r.map) { _mapCache[fontBase64] = r.map; return r.map; }
    } catch (e) { /* 解密失败保留原文 */ }
    return null;
  })();
  try { return await _mapPending[fontBase64]; }
  finally { delete _mapPending[fontBase64]; }
}

/** 列出 fonts/ 里历史抓到的字体（base64），按修改时间倒序 */
let _cachedFontCache;
function cachedFontB64s() {
  if (_cachedFontCache !== undefined) return _cachedFontCache;
  const out = [];
  try {
    if (fs.existsSync(FONT_DIR)) {
      for (const name of fs.readdirSync(FONT_DIR).filter((n) => /\.ttf$/i.test(n))) {
        const p = path.join(FONT_DIR, name);
        try { out.push({ name, b64: fs.readFileSync(p).toString('base64') }); } catch (_) {}
      }
    }
  } catch (_) {}
  _cachedFontCache = out;
  return out;
}

/** 直接读取 fonts/*.map.json 的映射（无需 Python / PIL / numpy，配置不全的终端也能解密已知字体） */
let _cachedMapCache;
function cachedMaps() {
  if (_cachedMapCache !== undefined) return _cachedMapCache;
  const out = [];
  try {
    if (fs.existsSync(FONT_DIR)) {
      for (const name of fs.readdirSync(FONT_DIR).filter((n) => /\.map\.json$/i.test(n))) {
        try {
          const map = JSON.parse(fs.readFileSync(path.join(FONT_DIR, name), 'utf8'));
          if (map && Object.keys(map).length) out.push({ name, map });
        } catch (_) {}
      }
    }
  } catch (_) {}
  _cachedMapCache = out;
  return out;
}

/** 常用汉字表（readability 与 looksGarbled 共用） */
const COMMON_CJK = '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞系确率利息数据时间系统处理正确错误答案选下列一个可以进行因为所以如果操作系统进程内存文件设备磁盘调度算法缓冲是否';

/** 文本里出现的乱码候选字符集合（学习通加密字散落在 CJK 各区，放宽到全部 CJK） */
function garbledChars(str) {
  return [...new Set((String(str || '').match(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g) || []))];
}

/** 简单可读度评分：常见汉字/词出现越多，越可能解密正确 */
function readability(str) {
  const common = COMMON_CJK;
  let n = 0;
  for (const c of common) if (str.includes(c)) n++;
  return n;
}

/**
 * 为样本挑最佳解密映射：优先当前页在线字体；失败时用 fonts/ 缓存字体逐个试，
 * 按“覆盖的乱码字符数 + 还原后可读度”打分，避免用错字体把正常文字也改坏。
 */
async function chooseDecipherMap(sample, liveB64) {
  const garbled = garbledChars(sample);
  if (!garbled.length) return null;
  const liveList = Array.isArray(liveB64) ? liveB64 : (liveB64 ? [liveB64] : []);
  const candidates = [];
  for (const b64 of liveList) candidates.push({ b64, live: true });
  for (const c of cachedFontB64s()) candidates.push({ ...c, live: false });
  // 字体映射缓存可直接用，无需 Python；配置不全的终端也能解密已知字体
  for (const c of cachedMaps()) candidates.push({ name: c.name, map: c.map, cacheOnly: true, live: false });
  // 并行解多个候选字体（限并发 3，避免同时起太多 python），显著缩短后台耗时
  const maps = new Array(candidates.length).fill(null);
  for (let i = 0; i < candidates.length; i += 3) {
    const batch = candidates.slice(i, i + 3);
    const got = await Promise.all(batch.map((c) => (c.cacheOnly ? Promise.resolve(c.map) : decipherMap(c.b64))));
    got.forEach((m, j) => { maps[i + j] = m; });
  }
  let best = null, bestScore = -1;
  candidates.forEach((c, i) => {
    const map = maps[i];
    if (!map) return;
    const covered = garbled.filter((ch) => map[ch]).length;
    if (covered < 2) return;
    const decoded = String(sample).replace(/[\s\S]/g, (ch) => map[ch] || ch);
    const score = covered * 100 + readability(decoded);
    if (score > bestScore) { bestScore = score; best = { map, covered, live: c.live, b64: c.b64 }; }
  });
  return best;
}

/** 把在线抓到的新字体存入 fonts/，供以后离线兜底（异步，不阻塞主进程） */
async function rememberFont(b64, chapterId) {
  try {
    if (!fs.existsSync(FONT_DIR)) fs.mkdirSync(FONT_DIR, { recursive: true });
    const h = require('crypto').createHash('md5').update(b64).digest('hex').slice(0, 8);
    const name = `cx_${chapterId || 'page'}_${h}.ttf`;
    const p = path.join(FONT_DIR, name);
    if (!fs.existsSync(p)) fs.writeFileSync(p, Buffer.from(b64, 'base64'));
    const map = await decipherMap(b64);
    if (map) fs.writeFileSync(p + '.map.json', JSON.stringify(map, null, 2), 'utf8');
    _cachedFontCache = undefined;
    _cachedMapCache = undefined;
  } catch (_) {}
}

/** 递归替换对象里所有字符串字段中的乱码字 */
function applyMapDeep(obj, map) {
  if (!map || !Object.keys(map).length) return obj;
  const repl = (s) => (typeof s === 'string' ? s.replace(/[\s\S]/g, (c) => map[c] || c) : s);
  const walk = (v) => {
    if (typeof v === 'string') return repl(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v)) o[k] = walk(v[k]);
      return o;
    }
    return v;
  };
  return walk(obj);
}

/** 粗略判断字符串是否含乱码：CJK 字里"常用字表之外的生僻字"达 2 个以上即认为需要解密。
 *  学习通把真实汉字码位随机替换成生僻字，这些生僻字散落在 CJK 各区（含 0x53xx/0x54xx/0x7dxx 等），
 *  旧版只盯几个固定码位段会漏判，导致字体解密根本不触发。 */
function looksGarbled(str) {
  if (typeof str !== 'string' || str.length < 4) return false;
  const cjk = String(str).match(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g) || [];
  if (cjk.length < 3) return false;
  let rare = 0;
  for (const c of new Set(cjk)) if (!COMMON_CJK.includes(c)) rare++;
  return rare >= 2;
}

/** 在单个 frame 里执行 collect；失败返回 null */
async function collectFrame(frame) {
  try {
    return await frame.evaluate((s) => {
      const h = eval('(' + s + ')')();
      return h.collect();
    }, pageLib.toString());
  } catch (_) { return null; } // 跨域/未加载完的 frame 跳过
}

/** 统计某 page 所有 frame（含 iframe）的题目总数 */
async function framesQuestionCount(page) {
  let total = 0;
  for (const f of page.frames()) {
    try {
      const n = await f.evaluate((s) => { try { return eval('(' + s + ')')().questionNodes().length; } catch { return 0; } }, pageLib.toString()).catch(() => 0);
      total += n || 0;
    } catch (_) {}
  }
  return total;
}

/** 遍历页面及所有 iframe，合并题目（章节页题目在 iframe 里） */
async function collectAllFrames(page) {
  const parts = [];
  for (const f of page.frames()) {
    const r = await collectFrame(f);
    if (r && r.count > 0) parts.push({ frameUrl: f.url(), ...r });
  }
  let result;
  if (!parts.length) {
    // 没有任何 frame 抓到题：返回主文档结果（含诊断信息）
    result = await collectFrame(page.mainFrame());
    result = result || { url: page.url(), title: '', pageType: 'unknown', template: 'generic', count: 0, answerCount: 0, answerSources: [], questions: [] };
  } else {
    // 只取有题目且题目最多的 frame（章节页会同时有目录 iframe，选题目多的那个）
    parts.sort((a, b) => b.count - a.count);
    const best = parts[0];
    const title = await page.title().catch(() => best.title);
    result = {
      url: page.url(),
      title: title || best.title,
      pageType: best.pageType,
      template: best.template,
      count: parts.reduce((s, p) => s + p.count, 0),
      answerCount: parts.reduce((s, p) => s + p.answerCount, 0),
      answerSources: [...new Set(parts.flatMap((p) => p.answerSources || []))],
      error: parts.find((p) => p.error)?.error || null,
      framesWithQuestions: parts.map((p) => p.frameUrl),
      questions: parts.flatMap((p) => p.questions).map((q, i) => ({ ...q, index: i + 1 })),
    };
  }
  // 字体反混淆：若题目文本疑似乱码，优先用当前页字体；失败则用 fonts/ 缓存字体兜底
  try {
    const sample = (result.questions || []).map((q) => [q.question, q.typename, ...(q.options || []).map((o) => o.text), q.answer && q.answer.right, q.answer && q.answer.mine, q.answer && q.answer.analysis].filter(Boolean).join(' ')).join(' ');
    if (looksGarbled(sample)) {
      const fontList = await findCipherFonts(page);
      const best = await chooseDecipherMap(sample, fontList);
      if (best) {
        result = applyMapDeep(result, best.map);
        result.deciphered = true;
        result.decipherCount = Object.keys(best.map).length;
        result.decipherFrom = best.live ? 'live' : 'cache';
        if (best.live) await rememberFont(best.b64, (page.url().match(/chapterId=(\d+)/) || [])[1]);
      } else {
        result.decipherFailed = true;
      }
    }
  } catch (_) {}
  // 会话/权限拦截页兜底：即使某 frame 抓到零星内容也优先报明确错误
  if (!result.error) {
    const txt = await page.evaluate(() => (document.body && document.body.innerText || '').slice(0, 800)).catch(() => '');
    const pe = permissionErrorFromText(txt);
    if (pe) result.error = pe;
  }
  return result;
}

async function checkStatus() {
  const { browser, ctx } = await connect();
  let offDialog = () => {};
  try {
    // 优先挑已登录的chaoxing页，避免后台登录页 / 过期标签挡住扫码成功判定
    const pages = ctx.pages();
    const page = pages.find((p) => /chaoxing|dowork|doHomeWorkNew|\/work\/|studentstudy/.test(p.url()) && !/passport|fanyalogin|\/login/i.test(p.url()))
      || pages.find((p) => /chaoxing|dowork|doHomeWorkNew|\/work\/|studentstudy/.test(p.url()))
      || pages[pages.length - 1];
    if (!page) return { loggedIn: false, message: 'Edge 中没有可用页面' };
    offDialog = silenceDialogs(page);
    const info = await page.evaluate((s) => {
      const h = eval('(' + s + ')')();
      return {
        url: location.href, title: document.title,
        loggedIn: !/passport|login/i.test(location.href) && !!document.querySelector('.space-header, .header, [class*=user], [class*=avatar], #ulTopNav'),
        pageType: h.detectPageType(), template: h.template(), questionCount: h.questionNodes().length,
      };
    }, pageLib.toString()).catch(() => null);
    if (!info) return { loggedIn: false, message: '页面读取失败' };
    info.iframeQuestionCount = await framesQuestionCount(page);
    // 兜底：cookie 里有 UID/_uid 即视为可能已登录
    if (!info.loggedIn) {
      try {
        const cs = await ctx.cookies();
        info.loggedIn = cs.some((c) => /^(UID|_uid|vc3)$/.test(c.name) && /chaoxing\.com$/.test(c.domain));
        info.byCookie = true;
      } catch (_) {}
    }
    if (info.loggedIn) {
      const saved = await saveAuth();
      info.authSaved = !!saved.ok;
      if (!saved.ok) info.authError = saved.error || '登录态保存失败';
    }
    return info;
  } finally { offDialog(); await browser.close().catch(() => {}); }
}

/** 判断当前页面是否已加载真正的题目载荷（排除讨论帖/导航项的误判） */
async function hasQuestionPayload(page) {
  if (await framesQuestionCount(page) <= 0) return false;
  try {
    const r = await collectAllFrames(page);
    return (r.questions || []).some((q) =>
      (q.options && q.options.length >= 2)
      || !!(q.answer && (q.answer.right || q.answer.mine || q.answer.analysis))
      || /单选题|多选题|判断题|填空题|简答题|不定项选择题|正确答案|我的答案/.test(q.question || '')
    );
  } catch (_) { return false; }
}

/**
 * 章节页自动切换 tab：从全部含题 payload 入口（章节测验、测验、小结、随堂练习、
 * 作业、考试、例题、课堂活动、题库等）按优先级依次尝试，直到出现真正的题目。
 * 只做点击切换 tab，不填写、不提交任何表单。
 */
async function huntTabsForQuestions(page, waitMs) {
  const rules = PAYLOAD_CLASSES.map((c) => ({ type: c.type, priority: c.priority, re: c.re.source }));
  const candidates = [];
  const tried = new Set();
  // 收集每个 frame 里的候选按钮/标签（含 iframe 内）
  for (const f of page.frames()) {
    let list = [];
    try {
      list = await f.evaluate((rs) => {
        const RULES = rs.map((r) => ({ type: r.type, priority: r.priority, re: new RegExp(r.re, 'i') }));
        const txt = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim();
        const out = [];
        const nodes = [...document.querySelectorAll('a,button,li,span,div,[role=tab],[class*=tab],[onclick]')];
        for (const el of nodes) {
          const t = txt(el);
          // 允许「2 章节测验」「3 单元小结」这类数字前缀标签
          if (!t || t.length > 24) continue;
          const hit = RULES.filter((r) => r.re.test(t)).sort((a, b) => b.priority - a.priority)[0];
          if (!hit) continue;
          // 跳过明显不是切换入口的超长容器
          if (el.children.length > 4) continue;
          const cls = typeof el.className === 'string' ? el.className : '';
          if (/disable|gray/.test(cls)) continue;
          // 同一段文本若同时有子元素也匹配，优先取最内层可点击元素
          if ([...el.children].some((ch) => txt(ch) === t)) continue;
          out.push({ text: t, type: hit.type, priority: hit.priority });
        }
        const seen = new Set();
        return out.filter((o) => !seen.has(o.text) && seen.add(o.text))
          .sort((a, b) => b.priority - a.priority)
          .slice(0, 40);
      }, rules);
    } catch (_) { continue; }
    candidates.push({ frame: f, list });
  }
  // 跨 frame 合并排序：测验 > 小结 > 练习 > 作业 > 考试 > 例题 > 课堂活动 > 题库 > 答案
  const flat = [];
  for (const { frame, list } of candidates) for (const c of list) flat.push({ frame, ...c });
  flat.sort((a, b) => b.priority - a.priority);

  for (const c of flat) {
    const key = c.text + '|' + (c.frame.url().split('?')[0] || '');
    if (tried.has(key)) continue;
    tried.add(key);
    try {
      const clicked = await c.frame.evaluate((txt) => {
        const nodes = [...document.querySelectorAll('a,button,li,span,div,[role=tab],[class*=tab],[onclick]')];
        const el = nodes.find((e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === txt
          && ![...e.children].some((ch) => (ch.innerText || '').replace(/\s+/g, ' ').trim() === txt));
        if (!el) return false;
        const a = el.closest('a') || el;
        (a.click ? a : el).click();
        return true;
      }, c.text);
      if (!clicked) continue;
      await page.waitForTimeout(900);
      if (await hasQuestionPayload(page)) return true;
    } catch (_) {}
  }
  return false;
}

/** 提取单个链接（新建标签页打开，提取后关闭，不影响用户其它标签）
 *  options.mode = 'knowledge' 时不点击测验 tab——避免"每节课例题"被跳到章节测验页。
 */
async function extractOne(ctx, url, waitMs, options) {
  options = options || {};
  const page = await newBackgroundPage(ctx); // 后台静默打开，不跳出干扰用户
  const _delay = attachDelay(page, waitMs, false); // CDP 操作注入模型延宕（默认启用，见 config.cdpDelay）
  let offDialog = () => {};
  try {
    offDialog = silenceDialogs(page, { accept: !!options.acceptDialog }); // detect/权限提示自动处理，不阻塞
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    // 学习通 3003 拦截页：刷新一次（相当于"重新进入课程"）再读，仍失败则报明确错误
    let text0 = await page.evaluate(() => (document.body && document.body.innerText || '').slice(0, 800)).catch(() => '');
    if (permissionErrorFromText(text0)) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await page.waitForTimeout(1200);
      text0 = await page.evaluate(() => (document.body && document.body.innerText || '').slice(0, 800)).catch(() => '');
    }
    const deadline = Date.now() + Math.max(3000, Number(waitMs) || 12000);
    while (Date.now() < deadline) {
      // 全局停止原则：暂停键对任何入口都立即生效（≤800ms 内中断）
      if (options.shouldStop && options.shouldStop()) throw new Error('__MEOW_STOPPED__');
      if (await framesQuestionCount(page) > 0) break;
      await page.waitForTimeout(800);
    }
    // 章节页停在"单元小结"这类默认 tab 时，自动点击作业/测验 tab 找题
    // 知识点模式例外：例题在已批阅 iframe 里，点测验 tab 会跳到无答案的作答页
    let switched = false;
    if (options.mode !== 'knowledge' && await framesQuestionCount(page) === 0
      && /studentstudy|mycourse|course|chapter|dowork|doHomeWork|\/work\/|exam|tiku|zujuan|question|practice|quiz|interaction|active|cards/i.test(url)) {
      switched = await huntTabsForQuestions(page, waitMs);
      if (switched) {
        const d2 = Date.now() + Math.min(6000, Math.max(3000, Number(waitMs) || 12000));
        while (Date.now() < d2) {
          if (await framesQuestionCount(page) > 0) break;
          await page.waitForTimeout(700);
        }
      }
    }
    const data = await collectAllFrames(page);
    if (/passport|fanyalogin|\/login/i.test(data.url || page.url())) {
      throw new Error('登录态已失效（页面跳到登录页），请在 Edge 重新登录并点「记住登录」后重试');
    }
    if (switched) data.tabSwitched = true;
    if (_delay) data.delayModel = _delay.summary(); // 附带延宕注入小结（7/6 上限校验）
    return data;
  } finally {
    offDialog();
    await page.close().catch(() => {});
  }
}

/**
 * 从课程主页"章节"视图(mycourse/stu)的 iframe 里读章节目录树。
 * 旧版目录项 div[id^=cur] 的 onclick=toOld(courseId, chapterId, clazzId)，toOld 内含 enc/cpi；
 * 新版目录项 span.posCatalog_name 的 onclick=getTeacherAjax(courseId, clazzId, chapterId)，
 * 用当前页 URL 的 cpi/enc 构造 studentstudy 直达链接（已实测可提取带答案例题）。
 * 返回 [{title, chapterId, url}]。
 */
async function readMycourseChapterTree(seedPage) {
  // 先切回"章节"视图：作业/考试扫描会把左侧导航切走，导致 iframe 不再是章节目录
  try {
    await seedPage.evaluate(() => {
      const li = [...document.querySelectorAll('li')].find((e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === '章节');
      if (li) (li.querySelector('a') || li).click();
    });
    await seedPage.waitForTimeout(1500);
  } catch (_) {}
  const seedUrl = seedPage.url();
  const q0 = new URL(seedUrl).searchParams;
  const out = [];
  for (const f of seedPage.frames()) {
    let furl = '';
    try { furl = f.url(); } catch (_) { continue; }
    if (!/studentcourse|mycourse|chapter|content/i.test(furl)) continue;
    try {
      const got = await f.evaluate(() => {
        const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
        const clean = (s) => s.slice(0, 60).replace(/\s*(已完成|未完成|待批阅|进行中|未开始)$/, '').trim();
        const oldNodes = [...document.querySelectorAll('div[id^="cur"][onclick*="toOld"]')];
        let enc = '', cpi = '';
        try {
          const src = window.toOld ? window.toOld.toString() : '';
          enc = (src.match(/var\s+enc\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '';
          cpi = (src.match(/var\s+cpi\s*=\s*['"]?(\d+)/) || [])[1] || '';
        } catch (_) {}
        if (oldNodes.length) {
          const items = oldNodes.map((e) => {
            const oc = e.getAttribute('onclick') || '';
            const m = oc.match(/toOld\(\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]/);
            if (!m) return null;
            return { title: clean(txt(e)), chapterId: m[2], courseId: m[1], clazzid: m[3] };
          }).filter((x) => x && x.title && x.chapterId);
          return { items, enc, cpi, kind: 'toOld' };
        }
        // 新版：span.posCatalog_name onclick=getTeacherAjax(courseId, clazzId, chapterId)
        const nodes = [...document.querySelectorAll('.posCatalog_name[onclick*="getTeacherAjax"]')];
        const items = nodes.map((e) => {
          const m = (e.getAttribute('onclick') || '').match(/getTeacherAjax\(\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]/);
          if (!m) return null;
          return { title: clean(txt(e)), chapterId: m[3], courseId: m[1], clazzid: m[2] };
        }).filter((x) => x && x.title && x.chapterId);
        return { items, enc, cpi, kind: 'getTeacherAjax' };
      });
      if (!got || !got.items.length) continue;
      for (const it of got.items) {
        const cu = new URL('https://mooc1.chaoxing.com/mycourse/studentstudy');
        cu.searchParams.set('chapterId', it.chapterId);
        cu.searchParams.set('courseId', it.courseId || q0.get('courseId') || '');
        cu.searchParams.set('clazzid', it.clazzid || q0.get('clazzid') || '');
        cu.searchParams.set('cpi', got.cpi || q0.get('cpi') || '');
        cu.searchParams.set('enc', got.enc || q0.get('enc') || '');
        cu.searchParams.set('mooc2', '1');
        cu.searchParams.set('hidetype', '0');
        cu.searchParams.set('fanyaVersion', '0');
        out.push({ title: it.title, chapterId: it.chapterId, url: cu.toString() });
      }
      if (out.length) break;
    } catch (_) {}
  }
  return out;
}

/**
 * 从新版章节学习页(studentstudy)目录读全部课时链接。
 * 新版目录里每个课时名都不含"测验/测试"字样，但每节详情页都有「2 章节测验」标签，
 * 题目在该标签的 iframe 中；提取时由 huntTabsForQuestions 自动切入。
 * 返回 [{title, chapterId, url, hasQuizLabel}]。
 */
/** 扫描页面及所有 iframe 中出现的含题 tab 标签（章节测验 / 单元小结 / 随堂练习 / 作业…） */
async function detectPayloadLabels(page) {
  const rules = PAYLOAD_CLASSES.map((c) => ({ type: c.type, label: c.label, priority: c.priority, re: c.re.source }));
  const out = new Map();
  for (const f of page.frames()) {
    let list = [];
    try {
      list = await f.evaluate((rs) => {
        const RULES = rs.map((r) => ({ ...r, re: new RegExp(r.re, 'i') }));
        const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
        const NOISE = /AI生成|仅供参考|解析中|解析失败|暂无|待完成任务点|学习进度|返回课程|课程门户|章节详情|知识点[:：]|我的|全部|未开始|已完成|待批阅/;
        const res = [];
        for (const el of document.querySelectorAll('a,button,li,span,div,[role=tab],[class*=tab],[onclick]')) {
          const t = txt(el);
          if (!t || t.length > 14 || NOISE.test(t) || el.children.length > 4) continue;
          const hit = RULES.filter((r) => r.re.test(t)).sort((a, b) => b.priority - a.priority)[0];
          if (!hit) continue;
          if ([...el.children].some((ch) => txt(ch) === t)) continue;
          res.push({ text: t, type: hit.type, label: hit.label, priority: hit.priority });
        }
        return res;
      }, rules);
    } catch (_) { continue; }
    for (const x of list) if (!out.has(x.type)) out.set(x.type, x);
  }
  return [...out.values()].sort((a, b) => b.priority - a.priority);
}

/** 从页面内挑选最贴近「章节内含题标签」的提示（排除课程级导航「作业/考试」） */
function chapterTabHint(labels) {
  return labels.find((x) => x.type === 'quiz')
    || labels.find((x) => x.type === 'summary')
    || labels.find((x) => x.type === 'practice')
    || labels.find((x) => x.type === 'example')
    || null;
}

async function readStudentstudyCatalog(seedPage) {
  const seedUrl = seedPage.url();
  // 章节自动切节时目录会短暂重绘，等目录节点就绪再读（最多 ~2.4s）
  try {
    await seedPage.waitForSelector('.posCatalog_name[onclick*="getTeacherAjax"]', { timeout: 2400, state: 'attached' });
  } catch (_) {}
  const labels = await detectPayloadLabels(seedPage);
  const hint = chapterTabHint(labels);
  const info = await seedPage.evaluate(() => {
    const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
    const nodes = [...document.querySelectorAll('.posCatalog_name[onclick*="getTeacherAjax"]')];
    const out = [], seen = new Set();
    for (const el of nodes) {
      const m = (el.getAttribute('onclick') || '').match(/getTeacherAjax\(\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]\s*,\s*['"](\d+)['"]/);
      if (!m) continue;
      const title = txt(el).slice(0, 60);
      if (!title || seen.has(m[3])) continue;
      seen.add(m[3]);
      out.push({ title, chapterId: m[3], courseId: m[1], clazzid: m[2] });
    }
    return { items: out };
  });
  return info.items.map((it) => {
    const q = new URL(seedUrl);
    q.searchParams.set('chapterId', it.chapterId);
    if (it.courseId) q.searchParams.set('courseId', it.courseId);
    if (it.clazzid) q.searchParams.set('clazzid', it.clazzid);
    return { title: it.title, chapterId: it.chapterId, url: q.toString(), hasQuizLabel: !!hint, tabHint: hint };
  });
}

/**
 * 从课程页目录扫描所有可能含题的章节链接（章节测验 / 测验 / 小结 / 练习 / 作业 / 考试 / 例题）。
 * 新版目录标题不含"测验"字样，题目藏在每节详情页的「2 章节测验」「单元小结」等标签里；
 * 提取时由 huntTabsForQuestions 按优先级自动切换。
 * 返回 [{title, url, chapterId, payloadType, group}]。
 */
async function scanCatalogQuizzes(seedPage, waitMs) {
  const seedUrl = seedPage.url();
  if (/passport|fanyalogin|\/login/i.test(seedUrl)) return { ok: false, error: '当前是登录页，请先在 Edge 里登录学习通并打开章节页', items: [] };
  const labels = await detectPayloadLabels(seedPage);
  let hint = chapterTabHint(labels);
  const decorate = (x) => {
    const own = PAYLOAD_CLASSES.filter((c) => c.re.test(x.title || '')).sort((a, b) => b.priority - a.priority)[0];
    const cls = own || (hint ? PAYLOAD_CLASSES.find((c) => c.type === hint.type) : null);
    const title = own || !hint ? x.title : x.title + ' · ' + hint.label;
    return {
      ...x, title,
      payloadType: cls ? cls.type : 'quiz',
      payloadLabel: cls ? cls.label : '章节测验',
      group: cls ? cls.group : 'quiz',
    };
  };
  // 课程主页"章节"视图（mycourse/stu）：目录在 iframe 内，用 toOld / getTeacherAjax 构造链接
  if (/mycourse\/stu/.test(seedUrl)) {
    const tree = await readMycourseChapterTree(seedPage);
    if (!hint && tree.length) {
      // 主页看不到章节详情 tab：静默探测首节详情页一次，识别「2 章节测验 / 单元小结 / 随堂练习」
      let probe = null;
      try {
        probe = await newBackgroundPage(seedPage.context());
        await probe.goto(tree[0].url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await probe.waitForTimeout(2400);
        hint = chapterTabHint(await detectPayloadLabels(probe)) || hint;
      } catch (_) {}
      finally { try { if (probe) await probe.close(); } catch (_) {} }
    }
    const tabMode = !!hint;
    const items = tree.filter((x) => x.title && x.title.length <= 60 && (PAYLOAD_TITLE_RE.test(x.title) || tabMode))
      .map(decorate);
    const seen = new Set();
    const out = items.filter((x) => !seen.has(x.chapterId) && seen.add(x.chapterId));
    return { ok: true, items: out, mode: tabMode ? 'quizTab' : 'title', labels };
  }
  if (!/studentstudy/.test(seedUrl)) return { ok: false, error: '请先打开一个章节学习页(studentstudy)或课程主页章节视图作为种子', items: [] };
  // 新版章节学习页：目录标题均为课时名，题目藏在每节详情页的标签里
  const catalog = await readStudentstudyCatalog(seedPage).catch(() => []);
  if (catalog.length) {
    const tabMode = catalog.some((x) => x.hasQuizLabel);
    const items = catalog
      .filter((x) => x.title && x.title.length <= 60)
      .map(decorate)
      .filter((x) => tabMode || PAYLOAD_TITLE_RE.test(x.title));
    return { ok: true, items, mode: tabMode ? 'quizTab' : 'title', labels };
  }
  // 旧版兜底：按目录标题筛选所有含题关键词
  const info = await seedPage.evaluate((titleReSrc) => {
    const RE = new RegExp(titleReSrc, 'i');
    const items = [];
    document.querySelectorAll('.posCatalog_name').forEach((el) => {
      const title = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (!title || !RE.test(title) || title.length > 60) return;
      const parent = el.closest('div[id^="cur"]');
      const chapterId = parent ? parent.id.replace('cur', '') : '';
      const onclick = el.getAttribute('onclick') || '';
      const m = onclick.match(/getTeacherAjax\(['"](\d+)['"],\s*['"](\d+)[']/);
      const cur = location.href.match(/courseId=(\d+)/i);
      const clazz = location.href.match(/clazzid=(\d+)/i);
      items.push({ title, chapterId, courseId: m ? m[1] : (cur && cur[1]) || '', clazzid: m && m[2] || (clazz && clazz[1]) || '' });
    });
    const seen = new Set();
    return { items: items.filter((o) => o.chapterId && !seen.has(o.chapterId) && seen.add(o.chapterId)) };
  }, PAYLOAD_TITLE_RE.source);
  const { items } = info;
  const mCourse = seedUrl.match(/courseId=(\d+)/i);
  const mClazz = seedUrl.match(/clazzid=(\d+)/i);
  const out = items.map((it) => {
    const courseId = it.courseId || (mCourse && mCourse[1]) || '';
    const clazzid = it.clazzid || (mClazz && mClazz[1]) || '';
    const url = seedUrl
      .replace(/chapterId=\d+/i, 'chapterId=' + it.chapterId)
      .replace(/courseId=\d+/i, 'courseId=' + courseId)
      .replace(/clazzid=\d+/i, 'clazzid=' + clazzid);
    return decorate({ title: it.title, url, chapterId: it.chapterId });
  });
  return { ok: true, items: out, mode: 'title', labels };
}

/**
 * 扫描目录里所有"知识点/课时"（如"3.2 进程状态及转换"），生成链接。
 * 每个知识点页内会加载已批阅的小测验(selectWorkQuestionYiPiYue)，带正确答案——
 * 这是"每节课下方例题"的可靠答案来源。排除纯"章节测试/测验/考试"汇总项。
 * 返回 [{title, url, chapterId}]。
 */
async function scanCatalogKnowledge(seedPage) {
  const seedUrl = seedPage.url();
  if (/passport|fanyalogin|\/login/i.test(seedUrl)) return { ok: false, error: '当前是登录页，请先在 Edge 里登录学习通并打开章节页', items: [] };
  // 课程主页"章节"视图（mycourse/stu）：目录在 iframe 内，用 toOld 构造链接
  if (/mycourse\/stu/.test(seedUrl)) {
    const tree = await readMycourseChapterTree(seedPage);
    const EXCLUDE = /(章节测试|章节测验|单元测试|结课考试|期末考试|综合测试|作业|习题|练习|试卷)$|(^|\s)测验$|测试$/;
    const items = tree.filter((x) => x.title && x.title.length <= 40 && !EXCLUDE.test(x.title));
    const seen = new Set();
    const out = items.filter((x) => !seen.has(x.chapterId) && seen.add(x.chapterId));
    return { ok: true, items: out };
  }
  if (!/studentstudy/.test(seedUrl)) return { ok: false, error: '请先打开一个章节学习页(studentstudy)或课程主页章节视图作为种子', items: [] };
  const info = await seedPage.evaluate(() => {
    const items = [];
    const EXCLUDE = /^(章节测试|章节测验|单元测试|结课考试|期末考试|综合测试|作业)$|测验$|测试$/;
    document.querySelectorAll('.posCatalog_name').forEach((el) => {
      const title = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (!title || title.length > 40 || EXCLUDE.test(title)) return;
      const parent = el.closest('div[id^="cur"]');
      const chapterId = parent ? parent.id.replace('cur', '') : '';
      if (!chapterId) return;
      items.push({ title, chapterId });
    });
    const seen = new Set();
    return { items: items.filter((o) => !seen.has(o.chapterId) && seen.add(o.chapterId)) };
  });
  const out = info.items.map((it) => ({
    title: it.title,
    chapterId: it.chapterId,
    url: seedUrl.replace(/chapterId=\d+/i, 'chapterId=' + it.chapterId),
  }));
  return { ok: true, items: out };
}

/**
 * 扫描课程主页里的"作业"和"考试"列表，生成详情页链接（带正确答案）。
 * 新版课程页 mycourse/stu 左侧导航含"作业""考试"，内容在 iframe：
 *   - 作业：mooc2/work/list 里的 li[data] 即 work/task 详情链接（打开后跳 work/view）
 *   - 考试：exam-list 里的 div[onclick*=viewExamAnswer(examId,answerId)]，
 *           构造 reVersionPaperMarkContentNew?id=answerId 批改页（带答案）
 * 会临时切换左侧导航到"作业""考试"以加载对应 iframe，完成后恢复原 tab。
 * 返回 { ok, items:[{kind,title,url}], homework, exams }。
 */
async function scanHomeworkExams(seedPage, waitMs) {
  const seedUrl = seedPage.url();
  if (/passport|fanyalogin|\/login/i.test(seedUrl)) return { ok: false, error: '当前是登录页，请先登录学习通', items: [] };
  if (!/mycourse\/stu|studentstudy/.test(seedUrl)) return { ok: false, error: '请先在 Edge 打开课程主页（网址含 mycourse/stu 或 studentstudy）', items: [] };
  const wait = Math.max(1500, Math.min(6000, Number(waitMs) || 3000));
  const items = [];
  const cM = seedUrl.match(/courseId=(\d+)/i) || seedUrl.match(/courseid=(\d+)/i);
  const lM = seedUrl.match(/classId=(\d+)/i) || seedUrl.match(/clazzid=(\d+)/i);
  const cpiM = seedUrl.match(/cpi=(\d+)/i);
  const courseId = cM && cM[1], classId = lM && lM[1], cpi = cpiM && cpiM[1];

  const clickNav = async (label) => seedPage.evaluate((lb) => {
    const li = [...document.querySelectorAll('li')].find((e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === lb);
    if (!li) return false;
    (li.querySelector('a') || li).click();
    return true;
  }, label).catch(() => false);

  // 找含指定 URL 特征的 frame，读列表项
  const readFrame = async (re, fn) => {
    for (const f of seedPage.frames()) {
      if (!re.test(f.url())) continue;
      try { return await f.evaluate(fn); } catch (_) { return null; }
    }
    return null;
  };

  // 1) 作业：work/list 的 li[data]
  await clickNav('作业'); await seedPage.waitForTimeout(wait);
  const hw = await readFrame(/work\/list/, () => {
    return [...document.querySelectorAll('li[data]')].map((e) => {
      const data = e.getAttribute('data') || '';
      if (!/work\/(task|view)/.test(data)) return null;
      const label = (e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      // "未开始"的作业会跳到 dowork 作答页，没有答案；只有已完成/待批阅才有批阅页答案
      const noAnswer = /未开始/.test(label);
      let title = label.split(/\s*;\s*/)[0].trim() || (e.innerText || '').replace(/\s+/g, ' ').trim().split(/\s+(未开始|已完成|待批阅)/)[0];
      return { title, url: data, noAnswer };
    }).filter(Boolean);
  });
  let skippedHomework = 0;
  if (hw) {
    const seen = new Set();
    for (const h of hw) {
      if (h.noAnswer) { skippedHomework++; continue; } // 未开始的作业无答案，跳过
      const key = (h.url.match(/workId=(\d+)/) || [])[1] || h.url;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ kind: '作业', title: h.title || '作业', url: h.url });
    }
  }

  // 2) 考试：exam-list 的 viewExamAnswer(examId,answerId)
  await clickNav('考试'); await seedPage.waitForTimeout(wait);
  const ex = await readFrame(/exam-list/, () => {
    return [...document.querySelectorAll('[onclick*="viewExamAnswer"]')].map((e) => {
      const oc = e.getAttribute('onclick') || '';
      const m = oc.match(/viewExamAnswer\(['"](\d+)['"],\s*['"](\d+)['"]\)/);
      if (!m) return null;
      const title = (e.innerText || '').replace(/\s+/g, ' ').trim().replace(/\s*(已完成|未完成|待批阅|智能分析)/g, '').trim();
      return { title, examId: m[1], answerId: m[2] };
    }).filter(Boolean);
  });
  let skippedExams = 0;
  if (ex) {
    // 重新读一次带状态的信息（含"待批阅"标记），待批阅的试卷不允许查看，跳过
    const exWithStatus = await readFrame(/exam-list/, () => {
      return [...document.querySelectorAll('[onclick*="viewExamAnswer"]')].map((e) => {
        const oc = e.getAttribute('onclick') || '';
        const m = oc.match(/viewExamAnswer\(['"](\d+)['"],\s*['"](\d+)['"]\)/);
        if (!m) return null;
        const li = e.closest('li');
        const status = (li && li.innerText || e.innerText || '').replace(/\s+/g, ' ');
        return { answerId: m[2], examId: m[1], pending: /待批阅/.test(status) };
      }).filter(Boolean);
    }) || ex.map((e) => ({ ...e, pending: false }));
    const seen = new Set();
    for (const e of ex) {
      if (seen.has(e.answerId)) continue;
      seen.add(e.answerId);
      const st = exWithStatus.find((x) => x.answerId === e.answerId);
      if (st && st.pending) { skippedExams++; continue; } // 待批阅不允许查看
      if (!courseId || !classId) continue;
      // 新版泛雅/学习通：直接访问批改页会因缺少 openc 令牌报「没有访问权限[3004]」，
      // 必须经 mycourse/transfer 中转，由服务器动态签发 openc 才能打开带答案的考试详情。
      // refer 里编码真正的批改页地址（id=answerId），实测可正常打开并带出题目/得分/正确答案。
      const detailPath = `/exam-ans/exam/test/reVersionPaperMarkContentNew?courseId=${courseId}&classId=${classId}&p=1&id=${e.answerId}&ut=s&newMooc=true&qbanksystem=1${cpi ? '&cpi=' + cpi : ''}`;
      const url = `https://mooc1.chaoxing.com/exam-ans/mycourse/transfer?moocId=${courseId}&clazzid=${classId}&ut=s&refer=${encodeURIComponent(detailPath)}`;
      items.push({ kind: '考试', title: e.title || '考试', url, examId: e.examId, answerId: e.answerId });
    }
  }

  // 恢复到原 tab（作业）
  await clickNav('作业').catch(() => {});
  return {
    ok: true, items,
    homework: items.filter((x) => x.kind === '作业').length,
    exams: items.filter((x) => x.kind === '考试').length,
    skippedHomework, skippedExams,
  };
}

/**
 * 扫描课程页及所有 iframe 内嵌的直接含题链接（作业列表、考试批改、课堂活动、题库、错题集…）
 */
async function scanEmbeddedPayloads(page) {
  const out = [], seen = new Set();
  const homeUrl = normUrl(page.url());
  for (const f of page.frames()) {
    let base = ''; try { base = f.url(); } catch (_) { continue; }
    if (!base || base === 'about:blank' || !/chaoxing\.com/i.test(base)) continue;
    let list = [];
    try {
      list = await f.evaluate((reSrc) => {
        const URL_RE = new RegExp(reSrc, 'i');
        const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
        const res = [];
        for (const el of document.querySelectorAll('a[href],a[data-url],li[data],[onclick]')) {
          const label = txt(el).slice(0, 80);
          const href = el.getAttribute('href') || '';
          const data = el.getAttribute('data') || '';
          const dataUrl = el.getAttribute('data-url') || '';
          const oc = el.getAttribute('onclick') || '';
          let raw = '';
          if (/^https?:\/\//i.test(data)) raw = data;
          else if (dataUrl) raw = dataUrl;
          else if (/^https?:\/\//i.test(href)) raw = href;
          if (!raw && oc) {
            const m = oc.match(/['"](https?:\/\/[^'"]+)['"]/);
            if (m) raw = m[1];
          }
          if (!raw || !URL_RE.test(raw)) continue;
          if (/\.(mp4|pdf|png|jpg|jpeg|gif|css|js)(\?|$)/i.test(raw)) continue;
          if (/javascript:|void\(0\)/i.test(raw)) continue;
          res.push({ url: raw, title: label, hint: href + ' ' + oc });
        }
        return res;
      }, PAYLOAD_URL_RE.source);
    } catch (_) { continue; }
    for (const x of list) {
      let abs = '';
      try { abs = new URL(x.url, base).toString(); } catch (_) { continue; }
      if (/i\.chaoxing\.com\/base|passport|fanyalogin/i.test(abs)) continue;
      if (normUrl(abs) === homeUrl) continue;
      // 列表容器不是题目页，具体条目由 scanHomeworkExams / 目录扫描展开
      if (/\/work\/list|exam-list|stuActiveList|topic\/topicList|wrongque\/page/i.test(abs)) continue;
      const key = abs.replace(/[?&]t=\d+/g, '').replace(/&?$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      const cls = classifyPayload((x.title || '') + ' ' + x.hint, abs);
      out.push({ title: x.title || cls.label, url: abs, payloadType: cls.type, payloadLabel: cls.label, group: cls.group, source: 'embedded' });
      if (out.length >= 120) return out;
    }
  }
  return out;
}

/**
 * 汇总课程内一切可能含题的 payload：
 * 目录章节（章节测验 / 测验 / 小结 / 练习 / 例题）、作业、考试、以及页面内嵌活动/题库链接。
 * opts.kinds 为向导复选框键集合：quiz / homework / exam / knowledge。
 * 返回 { ok, items:[{title,url,kind,label,payloadType,payloadLabel,group,source}], errors, stats }
 */
async function scanQuestionPayloads(seedPage, opts) {
  opts = opts || {};
  const kinds = new Set(opts.kinds || ['quiz', 'homework', 'exam', 'knowledge']);
  const wait = opts.waitMs || 3500;
  const items = [], errors = [], stats = {};
  const push = (list, source) => {
    for (const x of (list || [])) {
      if (!x || !x.url) continue;
      const cls = classifyPayload(x.payloadLabel || x.kind || x.title, x.url);
      const group = x.group || cls.group;
      const checkKey = group === 'homework' ? 'homework' : group === 'exam' ? 'exam' : group === 'knowledge' ? 'knowledge' : 'quiz';
      if (!kinds.has(checkKey)) continue;
      const kind = checkKey === 'homework' ? '作业' : checkKey === 'exam' ? '考试' : checkKey === 'knowledge' ? '课程例题' : '章节测试';
      items.push({
        title: x.title || cls.label,
        url: x.url,
        chapterId: x.chapterId || '',
        kind,
        label: x.payloadLabel || cls.label,
        checkKey,
        payloadType: x.payloadType || cls.type,
        payloadLabel: x.payloadLabel || cls.label,
        group,
        source: x.source || source,
      });
    }
  };
  if (kinds.has('quiz') || kinds.has('knowledge')) {
    const quiz = await scanCatalogQuizzes(seedPage, wait).catch((e) => ({ ok: false, error: e.message }));
    if (quiz.ok) { push(quiz.items, 'catalog'); stats.catalog = quiz.items.length; stats.mode = quiz.mode; }
    else errors.push('目录扫描: ' + quiz.error);
    const know = await scanCatalogKnowledge(seedPage).catch(() => ({ ok: false }));
    if (know.ok && kinds.has('knowledge')) {
      push((know.items || []).map((x) => ({ ...x, group: 'knowledge', payloadType: 'example', payloadLabel: '课程例题' })), 'knowledge');
      stats.knowledge = know.items.length;
    }
  }
  if (kinds.has('homework') || kinds.has('exam')) {
    const he = await scanHomeworkExams(seedPage, wait).catch((e) => ({ ok: false, error: e.message }));
    if (he.ok) { push(he.items, 'homework-exam'); stats.homework = he.homework; stats.exams = he.exams; }
    else errors.push('作业/考试扫描: ' + he.error);
  }
  const embedded = await scanEmbeddedPayloads(seedPage).catch(() => []);
  push(embedded, 'embedded');
  stats.embedded = embedded.length;

  const seen = new Set();
  const unique = items.filter((x) => {
    const key = (x.chapterId && x.payloadType && x.payloadType !== 'unknown' && x.source === 'catalog')
      ? x.chapterId + '|' + x.payloadType
      : x.url.replace(/[?&]t=\d+/g, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { ok: true, items: unique, errors, stats };
}

/**
 * 列出 Edge 当前打开的学习通标签页（标题 + URL），供 GUI 勾选，免去手动粘贴链接。
 */
async function listOpenPages() {
  const { browser, ctx } = await connect();
  try {
    const out = [];
    for (const p of ctx.pages()) {
      const url = p.url();
      if (!/chaoxing\.com/i.test(url)) continue;
      let title = '';
      try { title = await p.title(); } catch (_) {}
      out.push({ url, title: title || '（无标题）', index: out.length });
    }
    return out;
  } finally { await browser.close().catch(() => {}); }
}

/**
 * 直接从已打开的标签页读取题目（不重新 goto，避免 enc 失效 / 触发风控 / 重复登录）。
 * pages: 指定要读的 {url,title} 列表；不传则读当前所有含题目的学习通页。
 * 返回 [{input, ok, data?, error?}, ...]，与 extractBatch 同构。
 */
async function extractOpenPages(pages, waitMs, onProgress) {
  const { browser, ctx } = await connect();
  const results = [];
  try {
    let targets = [];
    if (Array.isArray(pages) && pages.length) {
      const normUrl = (u) => (u || '').split('#')[0].replace(/\/+$/, '');
      for (const sel of pages) {
        const p = ctx.pages().find((x) => normUrl(x.url()) === normUrl(sel.url)) || ctx.pages().find((x) => x.url() === sel.url);
        if (p) targets.push(p);
      }
    } else {
      targets = ctx.pages().filter((p) => /studentstudy|dowork|doHomeWork|\/work\/|tiku|question|练习|测验|chapter/i.test(p.url()));
    }
    if (!targets.length) targets = ctx.pages().filter((p) => /chaoxing\.com/i.test(p.url()));
    for (let i = 0; i < targets.length; i++) {
      const p = targets[i];
      let offDialog = () => {};
      try {
        offDialog = silenceDialogs(p);
        let n = await framesQuestionCount(p);
        const deadline = Date.now() + Math.max(3000, Number(waitMs) || 8000);
        while (n === 0 && Date.now() < deadline) {
          await p.waitForTimeout(700);
          n = await framesQuestionCount(p);
        }
        if (n === 0 && /studentstudy|mycourse|chapter|course/i.test(p.url())) {
          if (await huntTabsForQuestions(p, waitMs)) n = await framesQuestionCount(p);
        }
        const data = await collectAllFrames(p);
        if (/passport|fanyalogin|\/login/i.test(data.url || p.url())) {
          throw new Error('该页面是登录页，请先登录学习通');
        }
        data.title = (await p.title().catch(() => '')) || data.title;
        results.push({ input: p.url(), ok: true, data });
      } catch (e) {
        results.push({ input: p.url(), ok: false, error: e.message || String(e) });
      } finally {
        offDialog();
        if (onProgress) onProgress(i + 1, targets.length, p.url());
      }
    }
  } finally { await browser.close().catch(() => {}); }
  return results;
}

/**
 * 批量提取。urls: string[]；onProgress(done,total,label) 回调。
 * 返回 [{input, ok, data?, error?}, ...]
 */
async function extractBatch(urls, options, onProgress) {
  options = options || {};
  const { browser, ctx } = await connect();
  const results = [];
  const seen = new Set(); // 按"实际落地页 + 首题"去重，避免同一测验被抓十几遍
  const list = urls.map((u) => String(u).trim()).filter(Boolean);
  let stopped = false;
  try {
    for (let i = 0; i < list.length; i++) {
      // 全局停止原则：任何提取入口都能被暂停键中断
      if (options.shouldStop && options.shouldStop()) { stopped = true; break; }
      const url = list[i];
      try {
        const itemOpts = typeof options.mode === 'function'
          ? { ...options, mode: options.mode(url) }
          : options;
        const data = await extractOne(ctx, url, options.waitMs || 12000, itemOpts);
        const sig = (data.url || '') + '|' + ((data.questions && data.questions[0] && data.questions[0].question) || '').slice(0, 80);
        if (seen.has(sig)) {
          if (onProgress) onProgress(i + 1, list.length, url);
          continue; // 完全相同的页面不再重复输出
        }
        seen.add(sig);
        results.push({ input: url, ok: true, data });
        if (options.onResult) options.onResult(results[results.length - 1], i + 1, list.length);
      } catch (e) {
        // 停止信号本身不作为错误回报
        if (e && e.message === '__MEOW_STOPPED__') { stopped = true; break; }
        results.push({ input: url, ok: false, error: e.message || String(e) });
        if (options.onResult) options.onResult(results[results.length - 1], i + 1, list.length);
      }
      if (onProgress) onProgress(i + 1, list.length, url);
    }
  } finally { await browser.close().catch(() => {}); }
  if (stopped) results.stopped = true;
  return results;
}

function toMarkdown(result, opts) {
  opts = opts || {};
  const typeName = { single: '单选', multi: '多选', judge: '判断', text: '填空/简答' };
  const questions = opts.onlyAnswers
    ? (result.questions || []).filter((q) => q.answer && q.answer.right)
    : (result.questions || []);
  const L = [`# 学习通题目提取结果`, '', `- 页面：${result.url}`, `- 标题：${result.title || ''}`, `- 类型：${result.pageType} / ${result.template}`, `- 题数：${result.count}，页面含答案：${result.answerCount}`, opts.onlyAnswers ? `- 导出：仅含正确答案的题目（${questions.length}/${result.count}）` : '', result.answerSources && result.answerSources.length ? `- 答案来源：${result.answerSources.join('、')}` : '', '---', ''];
  if (result.error) L.push(`> ${result.error}`, '');
  questions.forEach((q) => {
    L.push(`## ${q.index}. [${typeName[q.type] || q.type}] ${q.question || '(题干为空)'}`, '');
    if (q.clozeGroups && q.clozeGroups.length) {
      // 完形填空：逐空列出选项单词，而不是只给字母答案
      q.clozeGroups.forEach((g) => {
        L.push(`- ${g.label || '选项'}：` + g.options.map((o) => `${o.letter}. ${o.text}`).join('　'));
      });
      L.push('');
    } else {
      q.options.forEach((o) => L.push(`- ${o.letter}. ${o.text}`));
      if (q.options.length) L.push('');
    }
    if (q.texts && q.texts.some(Boolean)) L.push(`- 已填文本：${q.texts.filter(Boolean).join(' / ')}`, '');
    if (q.editorText) L.push(`- 编辑器内容：${q.editorText}`, '');
    if (q.answer) {
      if (q.answer.right) L.push(`- 正确答案：**${q.answer.right}**`);
      if (q.answer.mine) L.push(`- 我的答案：${q.answer.mine}`);
      if (q.answer.score) L.push(`- 得分：${q.answer.score}`);
      if (q.answer.analysis) L.push(`- 解析：${q.answer.analysis}`);
      L.push(`- 来源：${q.answer.source}`, '');
    } else L.push(`- 页面无答案（needsAnswer）`, '');
  });
  const todo = questions.filter((q) => q.needsAnswer).map((q) => q.index);
  if (todo.length) L.push('---', '', `**待作答（页面无答案）：** 第 ${todo.join('、')} 题`);
  return L.join('\n');
}

module.exports = { pageLib, connect, newBackgroundPage, checkStatus, extractOne, extractBatch, listOpenPages, extractOpenPages, scanCatalogQuizzes, scanCatalogKnowledge, scanHomeworkExams, scanQuestionPayloads, scanEmbeddedPayloads, detectPayloadLabels, classifyPayload, PAYLOAD_CLASSES, readMycourseChapterTree, readStudentstudyCatalog, toMarkdown, collectAllFrames, framesQuestionCount, setAuthFile, authFile, migrateLegacyAuth, saveAuth, restoreAuth, huntTabsForQuestions, hasQuestionPayload, silenceDialogs, decipherMap, applyMapDeep, findCipherFont, findCipherFonts, chooseDecipherMap, garbledChars, readability, looksGarbled, delayCfg, attachDelay, pythonBin: pyBin, CDP };
