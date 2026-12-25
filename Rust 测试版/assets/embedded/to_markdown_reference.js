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
