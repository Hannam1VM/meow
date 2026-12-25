//! 9 类含题 payload 分类体系（章节测验/单元小结/随堂练习/作业/考试/例题/课堂活动/题库/答案）。
//! 数据表从 core.js 原样生成，保证与 alpha 版优先级与关键词完全一致。
use super::payload_data::{PAYLOAD_CLASSES, PAYLOAD_URL_PATTERN};
use regex_lite::Regex;
use serde::Serialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy)]
pub struct PayloadClass {
    pub r#type: &'static str,
    pub label: &'static str,
    pub group: &'static str,
    pub priority: u32,
    pub pattern: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct Classification {
    pub r#type: String,
    pub label: String,
    pub group: String,
    pub priority: u32,
}

fn compiled(cls: &PayloadClass) -> &'static Regex {
    static CACHE: OnceLock<Vec<Regex>> = OnceLock::new();
    let all = CACHE.get_or_init(|| PAYLOAD_CLASSES.iter()
        .map(|c| Regex::new(c.pattern).expect("valid payload regex")).collect());
    let idx = PAYLOAD_CLASSES.iter().position(|c| c.pattern == cls.pattern).unwrap_or(0);
    &all[idx]
}

fn url_regex() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(PAYLOAD_URL_PATTERN).expect("valid payload url regex"))
}

pub fn classify(text: &str, url: &str) -> Classification {
    for c in PAYLOAD_CLASSES {
        if compiled(c).is_match(text) {
            return Classification {
                r#type: c.r#type.into(), label: c.label.into(),
                group: c.group.into(), priority: c.priority,
            };
        }
    }
    let u = url.to_lowercase();
    let hit = |pat: &str| Regex::new(pat).map(|r| r.is_match(&u)).unwrap_or(false);
    if hit("dowork|doHomeWork|/work/") { return mk("homework", "作业", "homework", 82); }
    if hit("exam-ans|reVersionPaper|/exam/") { return mk("exam", "考试", "exam", 76); }
    if hit("selectWorkQuestion|YiPiYue|answerDetail") { return mk("example", "例题", "knowledge", 70); }
    if hit("tiku|zujuan|question|practice|quiz|/test/") { return mk("bank", "题库", "quiz", 56); }
    if hit("active|interaction|discuss|survey|vote") { return mk("activity", "课堂活动", "quiz", 62); }
    if hit("studentstudy|cards\\?") { return mk("quiz", "章节测验", "quiz", 100); }
    mk("unknown", "含题页面", "quiz", 10)
}

fn mk(t: &str, label: &str, group: &str, priority: u32) -> Classification {
    Classification { r#type: t.into(), label: label.into(), group: group.into(), priority }
}

pub fn is_payload_url(url: &str) -> bool { url_regex().is_match(url) }

pub fn norm_url(u: &str) -> String {
    let no_hash = u.split('#').next().unwrap_or("");
    no_hash.trim_end_matches('/').to_string()
}

pub fn url_match(a: &str, b: &str) -> bool {
    let x = norm_url(a); let y = norm_url(b);
    x == y || x.contains(&y) || y.contains(&x)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nine_classes_exact() {
        assert_eq!(PAYLOAD_CLASSES.len(), 9);
        assert_eq!(classify("第二章章节测验", "").r#type, "quiz");
        assert_eq!(classify("单元小结", "").r#type, "summary");
        assert_eq!(classify("课后作业", "").r#type, "homework");
        assert_eq!(classify("期末考试", "").r#type, "exam");
        assert_eq!(classify("", "https://mooc1.chaoxing.com/mycourse/studentstudy?a=1").r#type, "quiz");
        assert_eq!(classify("随便什么", "").priority, 10);
    }
    #[test]
    fn url_match_normalizes() {
        assert!(url_match("https://a.com/x/#p", "https://a.com/x"));
        assert!(!url_match("https://a.com/x", "https://b.com/y"));
    }
}
