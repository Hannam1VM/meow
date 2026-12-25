/* MEOW · 结果 Markdown 生成（无 emoji，纯文字标签 + 可选 i18n）
 * 暴露 window.__md(result, opts) -> Markdown 字符串 */
(function () {
  function T(key) {
    try { if (window.__i18n) return window.__i18n.t(key); } catch (_) {}
    return ({
      'md.right':'正确答案','md.mine':'我的答案','md.score':'得分','md.analysis':'解析','md.source':'来源',
      'md.page':'页面','md.title':'标题','md.type':'类型','md.count':'题数','md.answerCount':'页面含答案',
      'md.only':'导出：仅含正确答案的题目','md.answerSources':'答案来源','md.decipherOk':'乱码还原：成功',
      'md.decipherFail':'乱码还原：失败','md.decipherLive':'当前页字体','md.decipherCache':'缓存字体',
      'md.decipherChars':'字','md.decipherFailTip':'未能自动还原（可先打开该页再用「读取已打开页面」）',
      'md.error':'提取失败','md.reason':'原因','md.todo':'待作答（页面无答案）：第','md.todoSuffix':'题',
      'md.noAnswer':'页面无答案','md.filled':'已填文本','md.editor':'编辑器内容','md.options':'选项',
      'type.single':'单选','type.multi':'多选','type.judge':'判断','type.text':'填空/简答'
    })[key] || key;
  }
  function md(result, opts) {
    opts = opts || {};
    var typeName = { single: T('type.single'), multi: T('type.multi'), judge: T('type.judge'), text: T('type.text') };
    var questions = opts.onlyAnswers
      ? (result.questions || []).filter((q) => q.answer && q.answer.right)
      : (result.questions || []);
    var L = [
      '# 学习通题目提取结果', '',
      '- ' + T('md.page') + '：' + result.url,
      '- ' + T('md.title') + '：' + (result.title || ''),
      '- ' + T('md.type') + '：' + result.pageType + ' / ' + result.template,
      '- ' + T('md.count') + '：' + result.count + '，' + T('md.answerCount') + '：' + result.answerCount,
      opts.onlyAnswers ? '- ' + T('md.only') + '（' + questions.length + '/' + result.count + '）' : '',
      (result.answerSources && result.answerSources.length) ? '- ' + T('md.answerSources') + '：' + result.answerSources.join('、') : '',
      result.deciphered ? '- ' + T('md.decipherOk') + '（' + (result.decipherFrom === 'live' ? T('md.decipherLive') : T('md.decipherCache')) + '，' + T('md.decipherChars') + ' ' + result.decipherCount + '）' : '',
      result.decipherFailed ? '- ' + T('md.decipherFail') + '（' + T('md.decipherFailTip') + '）' : '',
      '---', '',
    ];
    if (result.error) L.push('> ' + T('md.error') + '：' + result.error, '');
    questions.forEach((q) => {
      L.push('## ' + q.index + '. [' + (typeName[q.type] || q.type) + '] ' + (q.question || '(题干为空)'), '');
      if (q.clozeGroups && q.clozeGroups.length) {
        q.clozeGroups.forEach((g) => {
          L.push('- ' + (g.label || T('md.options')) + '：' + (g.options || []).map((o) => o.letter + '. ' + o.text).join('　'));
        });
        L.push('');
      } else {
        (q.options || []).forEach((o) => L.push('- ' + o.letter + '. ' + o.text));
        if ((q.options || []).length) L.push('');
      }
      if (q.texts && q.texts.some(Boolean)) L.push('- ' + T('md.filled') + '：' + q.texts.filter(Boolean).join(' / '), '');
      if (q.editorText) L.push('- ' + T('md.editor') + '：' + q.editorText, '');
      if (q.answer) {
        if (q.answer.right) L.push('- ' + T('md.right') + '：**' + q.answer.right + '**');
        if (q.answer.mine) L.push('- ' + T('md.mine') + '：' + q.answer.mine);
        if (q.answer.score) L.push('- ' + T('md.score') + '：' + q.answer.score);
        if (q.answer.analysis) L.push('- ' + T('md.analysis') + '：' + q.answer.analysis);
        L.push('- ' + T('md.source') + '：' + q.answer.source, '');
      } else L.push('- ' + T('md.noAnswer') + '', '');
    });
    var todo = questions.filter((q) => q.needsAnswer).map((q) => q.index);
    if (todo.length) L.push('---', '', '**' + T('md.todo') + '**  ' + todo.join('、') + ' ' + T('md.todoSuffix'));
    return L.join('\n');
  }
  window.__md = md;
})();
