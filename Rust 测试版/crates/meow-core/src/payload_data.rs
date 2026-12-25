// Auto-generated from MEOW v1.1.4-alpha core.js — exact 9-class payload taxonomy
use crate::payload::PayloadClass;
pub const PAYLOAD_CLASSES: &[PayloadClass] = &[
    PayloadClass { r#type: "quiz", label: "章节测验", group: "quiz", priority: 100, pattern: "章节测验|章节测试|单元测试|单元测验|随堂测验|课堂测验|随堂测试|课堂测试|章节自测|自测题|自测|测验|测试|测评|小测|摸底测|达标测" },
    PayloadClass { r#type: "summary", label: "单元小结", group: "quiz", priority: 92, pattern: "单元小结|章节小结|知识小结|本节小结|本章小结|学习小结|课堂小结|单元总结|章节总结|小结|总结" },
    PayloadClass { r#type: "practice", label: "随堂练习", group: "quiz", priority: 88, pattern: "随堂练习|课堂练习|课后练习|课后习题|章节练习|专项练习|同步练习|强化练习|练习|习题|实训|训练" },
    PayloadClass { r#type: "homework", label: "作业", group: "homework", priority: 82, pattern: "课后作业|章节作业|平时作业|作业题|作业|任务点" },
    PayloadClass { r#type: "exam", label: "考试", group: "exam", priority: 76, pattern: "期末考试|期中考试|结课考试|模拟考试|阶段考试|随堂考试|考试|试卷|真题|试题" },
    PayloadClass { r#type: "example", label: "例题", group: "knowledge", priority: 70, pattern: "典型例题|课程例题|知识点例题|例题解析|例题|案例题|案例分析" },
    PayloadClass { r#type: "activity", label: "课堂活动", group: "quiz", priority: 62, pattern: "课堂活动|主题讨论|互动问答|投票|问卷|抢答|话题|讨论" },
    PayloadClass { r#type: "bank", label: "题库", group: "quiz", priority: 56, pattern: "题库|错题集|错题本|试题库|习题库" },
    PayloadClass { r#type: "answer", label: "答案", group: "knowledge", priority: 50, pattern: "答案解析|参考答案|习题答案|试题解析|答案|解析" },
];

pub const PAYLOAD_URL_PATTERN: &str = "(?:mooc1|mooc2(?:-ans)?|mobilelearn)\\.chaoxing\\.com\\/(?:[^\"'\\s]*?)(?:studentstudy|mycourse\\/stu|dowork|doHomeWorkNew|doHomework|\\/work\\/(?:view|task|list)|exam-ans|exam\\/|reVersionPaper|selectWorkQuestion|YiPiYue|answerDetail|tiku|zujuan|question|practice|quiz|\\/test\\/|interaction|stuActiveList|active|discuss|survey|vote|\\/cards\\?)";
