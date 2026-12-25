//! 八语词典：从原版 i18n.js / main-i18n.js 原样导出（357 键 + 39 键 × 8 语言）。
//! 零运行时 JS 引擎，直接查表 + {param} 插值；缺失键回退 zh-CN，再回退键名。
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const UI_JSON: &str = include_str!("../../../assets/embedded/i18n.json");
const MAIN_JSON: &str = include_str!("../../../assets/embedded/main-i18n.json");

pub const LANGS: &[(&str, &str)] = &[
    ("zh-CN", "简体中文"), ("zh-TW", "繁體中文"), ("en", "English"),
    ("ja", "日本語"), ("ko", "한국어"), ("fr", "Français"),
    ("de", "Deutsch"), ("es", "Español"),
];

struct Dictionaries {
    ui: HashMap<String, HashMap<String, String>>,
    main: HashMap<String, HashMap<String, String>>,
}

fn dicts() -> &'static Dictionaries {
    static D: OnceLock<Dictionaries> = OnceLock::new();
    D.get_or_init(|| {
        let parse = |raw: &str| -> HashMap<String, HashMap<String, String>> {
            let v: Value = serde_json::from_str(raw).expect("embedded i18n json");
            v.as_object().map(|langs| {
                langs.iter().map(|(lang, entries)| {
                    let m = entries.as_object().map(|o| {
                        o.iter().map(|(k, val)| (k.clone(), val.as_str().unwrap_or("").to_string())).collect()
                    }).unwrap_or_default();
                    (lang.clone(), m)
                }).collect()
            }).unwrap_or_default()
        };
        Dictionaries { ui: parse(UI_JSON), main: parse(MAIN_JSON) }
    })
}

static CURRENT: OnceLock<Mutex<String>> = OnceLock::new();

fn current() -> String {
    CURRENT.get_or_init(|| Mutex::new("zh-CN".into())).lock().map(|s| s.clone()).unwrap_or_else(|_| "zh-CN".into())
}

pub fn set_lang(code: &str) -> String {
    let valid = dicts().ui.contains_key(code);
    let chosen = if valid { code } else { "zh-CN" };
    if let Ok(mut m) = CURRENT.get_or_init(|| Mutex::new("zh-CN".into())).lock() { *m = chosen.into(); }
    chosen.into()
}

pub fn lang() -> String { current() }

pub fn t(key: &str) -> String { t_params(key, &[]) }

/// 带 {name} 占位符插值，等价于 i18n.js 的 t(key, params)
pub fn t_params(key: &str, params: &[(&str, &str)]) -> String {
    let d = dicts();
    let cur = current();
    let s = d.ui.get(&cur).and_then(|m| m.get(key))
        .or_else(|| d.main.get(&cur).and_then(|m| m.get(key)))
        .or_else(|| d.ui.get("zh-CN").and_then(|m| m.get(key)))
        .or_else(|| d.main.get("zh-CN").and_then(|m| m.get(key)))
        .cloned().unwrap_or_else(|| key.to_string());
    let mut out = s;
    for (k, v) in params {
        out = out.replace(&format!("{{{k}}}"), v);
    }
    out
}

/// 主进程消息（main-i18n.js）
pub fn msg(key: &str, params: &[(&str, &str)]) -> String {
    let d = dicts();
    let cur = current();
    let s = d.main.get(&cur).and_then(|m| m.get(key))
        .or_else(|| d.main.get("zh-CN").and_then(|m| m.get(key)))
        .or_else(|| d.ui.get(&cur).and_then(|m| m.get(key)))
        .cloned().unwrap_or_else(|| key.to_string());
    let mut out = s;
    for (k, v) in params { out = out.replace(&format!("{{{k}}}"), v); }
    out
}

pub fn key_count(lang: &str) -> usize {
    dicts().ui.get(lang).map(|m| m.len()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn eight_languages_preserved() {
        assert_eq!(LANGS.len(), 8);
        for (code, _) in LANGS {
            assert!(key_count(code) >= 346, "lang {code} keys = {}", key_count(code));
        }
        assert_eq!(key_count("zh-CN"), 357);
    }
    #[test]
    fn fallback_and_interpolation() {
        set_lang("en");
        assert!(t("btn.status").len() > 0);
        assert_ne!(t("btn.status"), "btn.status");
        set_lang("zh-CN");
        assert!(t("brand.sub").contains("提取器"));
        assert!(msg("msg.edgeFail", &[("e", "timeout")]).contains("timeout"));
    }
}
