(function(){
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

window.__meowPayloadClasses = { PAYLOAD_CLASSES, PAYLOAD_URL_RE, PAYLOAD_TITLE_RE, classifyPayload };
})();
