//! 运行配置：完全等价于 config/defaults.json，支持运行时覆盖与落盘。
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const DEFAULT_JSON: &str = include_str!("../../../assets/embedded/defaults.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CdpDelayConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_role")]
    pub role: String,
    #[serde(default = "default_seed")]
    pub seed: u32,
    #[serde(default = "default_expected_ops", rename = "expectedOps")]
    pub expected_ops: usize,
    #[serde(default, rename = "_doc")]
    pub doc: Option<String>,
}

fn default_true() -> bool { true }
fn default_role() -> String { "中等生".into() }
fn default_seed() -> u32 { 20261221 }
fn default_expected_ops() -> usize { 30 }

impl Default for CdpDelayConfig {
    fn default() -> Self {
        Self { enabled: true, role: default_role(), seed: default_seed(), expected_ops: default_expected_ops(), doc: None }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaitLevels {
    #[serde(default = "d_low")] pub low: u64,
    #[serde(default = "d_mid")] pub mid: u64,
    #[serde(default = "d_high")] pub high: u64,
}
fn d_low() -> u64 { 3000 }
fn d_mid() -> u64 { 9000 }
fn d_high() -> u64 { 30000 }
impl Default for WaitLevels {
    fn default() -> Self { Self { low: d_low(), mid: d_mid(), high: d_high() } }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanguageInfo {
    pub code: String,
    pub name: String,
    pub installer: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateConfig {
    #[serde(default = "d_dir")] pub dir: String,
    #[serde(default = "d_formats")] pub formats: Vec<String>,
    #[serde(default = "d_manifest")] pub manifest: String,
}
fn d_dir() -> String { "updates".into() }
fn d_formats() -> Vec<String> { vec!["zip".into(), "tar.gz".into()] }
fn d_manifest() -> String { "manifest.json".into() }
impl Default for UpdateConfig {
    fn default() -> Self { Self { dir: d_dir(), formats: d_formats(), manifest: d_manifest() } }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    #[serde(default = "d_theme")] pub theme: String,
    #[serde(default = "d_lang")] pub lang: String,
    #[serde(default = "d_font")] pub font: String,
    #[serde(default = "d_wait")] pub wait: u64,
    #[serde(default = "default_true", rename = "onlyAnswer")] pub only_answer: bool,
    #[serde(default = "default_true")] pub notify: bool,
    #[serde(default = "d_dialog")] pub dialog: String,
    #[serde(default, rename = "cdpDelay")] pub cdp_delay: CdpDelayConfig,
    #[serde(default, rename = "waitLevels")] pub wait_levels: WaitLevels,
    #[serde(default = "d_languages")] pub languages: Vec<LanguageInfo>,
    #[serde(default)] pub update: UpdateConfig,
    // 运行期扩展（对应 meow-env.json）
    #[serde(default, rename = "extractDir", skip_serializing_if = "Option::is_none")] pub extract_dir: Option<String>,
    #[serde(default, rename = "browserPath", skip_serializing_if = "Option::is_none")] pub browser_path: Option<String>,
    #[serde(default, rename = "edgeVisible")] pub edge_visible: bool,
}

fn d_theme() -> String { "dark".into() }
fn d_lang() -> String { "zh-CN".into() }
fn d_font() -> String { "m".into() }
fn d_wait() -> u64 { 9000 }
fn d_dialog() -> String { "accept".into() }
fn d_languages() -> Vec<LanguageInfo> {
    vec![
        LanguageInfo { code: "zh-CN".into(), name: "简体中文".into(), installer: "zh_CN".into() },
        LanguageInfo { code: "zh-TW".into(), name: "繁體中文".into(), installer: "zh_TW".into() },
        LanguageInfo { code: "en".into(), name: "English".into(), installer: "en_US".into() },
        LanguageInfo { code: "ja".into(), name: "日本語".into(), installer: "ja_JP".into() },
        LanguageInfo { code: "ko".into(), name: "한국어".into(), installer: "ko_KR".into() },
        LanguageInfo { code: "fr".into(), name: "Français".into(), installer: "fr_FR".into() },
        LanguageInfo { code: "de".into(), name: "Deutsch".into(), installer: "de_DE".into() },
        LanguageInfo { code: "es".into(), name: "Español".into(), installer: "es_ES".into() },
    ]
}

impl Default for Config {
    fn default() -> Self {
        serde_json::from_str(DEFAULT_JSON).unwrap_or_else(|_| Self {
            theme: d_theme(), lang: d_lang(), font: d_font(), wait: d_wait(),
            only_answer: true, notify: true, dialog: d_dialog(),
            cdp_delay: CdpDelayConfig::default(), wait_levels: WaitLevels::default(),
            languages: d_languages(), update: UpdateConfig::default(),
            extract_dir: None, browser_path: None, edge_visible: false,
        })
    }
}

impl Config {
    pub fn load(path: &Path) -> Self {
        match std::fs::read_to_string(path) {
            Ok(s) => serde_json::from_str(&s).unwrap_or_default(),
            Err(_) => Self::default(),
        }
    }
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(p) = path.parent() { std::fs::create_dir_all(p)?; }
        std::fs::write(path, serde_json::to_string_pretty(self).unwrap())
    }
    pub fn language_codes(&self) -> Vec<String> {
        self.languages.iter().map(|l| l.code.clone()).collect()
    }
    /// 读取运行期 meow-env.json 的覆盖项（对应 readEnvCfg）
    pub fn merge_env(&mut self, path: &Path) {
        if let Ok(s) = std::fs::read_to_string(path) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
                if let Some(x) = v.get("extractDir").and_then(|x| x.as_str()) { self.extract_dir = Some(x.into()); }
                if let Some(x) = v.get("browserPath").and_then(|x| x.as_str()) { self.browser_path = Some(x.into()); }
                if let Some(x) = v.get("edgeVisible").and_then(|x| x.as_bool()) { self.edge_visible = x; }
            }
        }
    }
    pub fn set_env_value(path: &Path, key: &str, value: serde_json::Value) -> std::io::Result<()> {
        let mut obj: serde_json::Value = std::fs::read_to_string(path).ok()
            .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(serde_json::json!({}));
        obj[key] = value;
        if let Some(p) = path.parent() { std::fs::create_dir_all(p)?; }
        std::fs::write(path, serde_json::to_string_pretty(&obj).unwrap())
    }
    pub fn user_data_dir() -> PathBuf { super::platform::user_data_dir() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn defaults_match_alpha() {
        let c = Config::default();
        assert_eq!(c.wait, 9000);
        assert_eq!(c.lang, "zh-CN");
        assert_eq!(c.theme, "dark");
        assert!(c.cdp_delay.enabled);
        assert_eq!(c.cdp_delay.role, "中等生");
        assert_eq!(c.cdp_delay.seed, 20261221);
        assert_eq!(c.languages.len(), 8);
    }
}
