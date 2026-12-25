/* MEOW v1.2 · pageLib（在原版只读采集基础上增强题型识别与选项兜底） */
window.__meowPageLib = (function pageLib() {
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
    const found = [...node.querySelectorAll('li,p,div')].filter((e) => /^[A-Za-z]\s*[\.\、\:：）\)]/.test(norm(e.innerText)))
      .slice(0, 8).map((e) => ({ el: e, letter: letterOf(e), text: norm(e.innerText) }));
    if (found.length) return found;
    // 兜底：部分章节/作业页把选项直接写在题干文本块里（如 "A. xxx\nB. yyy"），
    // 没有 .answerBg / radio / 单独 li，按行解析并排除答案与解析行。
    const lines = norm(node.innerText).split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const out = [];
    for (const line of lines) {
      if (/^(我的答案|正确答案|参考答案|标准答案|答案|答案解析|解析|详解|得分|分数)/.test(line)) break;
      const m = line.match(/^([A-Da-d])\s*[\.\、\:：）\)]\s*(.+)$/);
      if (m) out.push({ el: null, letter: m[1].toUpperCase(), text: norm(m[2]) });
    }
    return out;
  };

  /** 从题干文本里的【单选题】/【多选题】等标记补齐 typename 与 type（DOM 属性常缺失）。 */
  const typeFromText = (s) => {
    const m = String(s || '').match(/【\s*(不定项选择题|多项选择题|多选题|单选题|判断题|填空题|简答题|不定项选择|多项选择|单选|多选|判断|填空|简答)\s*】/);
    const label = m ? m[1].trim() : '';
    if (!label) return { label: '', type: '' };
    if (/不定项|多选/.test(label)) return { label, type: 'multi' };
    if (/判断/.test(label)) return { label, type: 'judge' };
    if (/单选/.test(label)) return { label, type: 'single' };
    return { label, type: 'text' };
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
      const rawTitle = norm((titleEl || node).innerText);
      const marked = typeFromText(rawTitle);
      const attrType = (node.getAttribute('typename') || '').trim();
      const type = isCloze ? 'text'
        : (marked.type || (opts.length
          ? (judge ? 'judge' : (attrType.includes('多选') || opts.some((o) => o._input && o._input.type === 'checkbox') ? 'multi' : 'single'))
          : 'text'));
      // 题干若与选项同处一个文本块，截到第一个 A./B. 选项行之前，避免题目与选项重复拼接
      const question = (titleEl ? rawTitle : rawTitle.split(/\n+\s*[A-Da-d]\s*[\.\、\:：）\)]/)[0]).slice(0, 1600);
      const ans = answerOf(node);
      const fields = textFields(node);
      const ue = [...node.querySelectorAll('iframe')].find((f) => /ueditor/i.test(f.id || f.className));
      return {
        index: i + 1,
        qid: (node.id || '').replace('question', ''),
        typename: attrType || marked.label,
        type,
        question,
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

  return { norm, letterOf, questionNodes, optionsOf, clozeGroupsOf, hiddenAnswer, textFields, answerOf, detectPageType, template, typeFromText, collect };
})();
