//! MEOW FFI —— 纯 C ABI，供 Swift (iOS) / Kotlin (Android) 直接调用。
//! 移动端独立版业务分层：
//!   - Rust 核心：题目结果 → Markdown、32 个 MD 文档键、图片内联、i18n、条款、
//!     payload 分类、延宕模型、配置（本文件）
//!   - 原生 WebView 执行层：加载学习通页面、注入 page_lib.js、采集题目、管理 Cookie
//!   - 远端守护进程（可选）：局域网配对后调用桌面 59 个 IPC 接口
use meow_core::config::Config;
use meow_core::delay_model::{role, role_time_mult};
use meow_core::i18n;
use meow_core::markdown::{inline_md_images, render_html, result_to_markdown};
use meow_core::payload;
use meow_core::protocol::{IPC_METHODS, PageResult};
use meow_core::terms;
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

static LAST_ERROR: Mutex<String> = Mutex::new(String::new());
/// 宿主上报的移动端 Python 运行环境状态（随安装包预置，首次启动自动布置）
static PYTHON_ENV: OnceLock<Value> = OnceLock::new();
/// 最近一次字体反混淆映射表（由宿主 Python 解密器回传）
static FONT_MAP: Mutex<Value> = Mutex::new(Value::Null);

fn terms_log_for(params: &Value) -> PathBuf {
    params.get("termsLog").and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(terms::log_path)
}

/// 用字体映射表还原乱码文本；映射表由移动端内置 Python 解密器生成。
fn apply_font_map(text: &str, map: &Value) -> String {
    let Some(obj) = map.as_object() else { return text.to_string() };
    if obj.is_empty() { return text.to_string(); }
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        let key = ch.to_string();
        let mapped = obj.get(&key).and_then(|v| v.as_str());
        out.push_str(mapped.unwrap_or(&key));
    }
    out
}

/// 与原版 main.js open-doc MAP 逐项一致（32 键，MD 阅读器离线文档）
pub const MOBILE_DOC_MAP: &[(&str, &str)] = &[
    ("readme", "README.md"),
    ("params", "docs/参数说明.md"),
    ("aesthetic", "docs/审美UI设计.md"),
    ("index", "docs/说明索引.md"),
    ("module", "docs/MODULE_MAP.md"),
    ("algorithm", "docs/算法说明.md"),
    ("flow", "docs/modules/业务流程与字体解密.md"),
    ("rose", "docs/modules/rose-活体运动公式.md"),
    ("planning", "docs/软件企划.md"),
    ("requirements", "docs/需求分析.md"),
    ("terms", "docs/用户条款.md"),
    ("privacy", "docs/隐私与免责声明.md"),
    ("security", "docs/安全审查报告.md"),
    ("features", "docs/功能说明/00-功能总览.md"),
    ("featLogin", "docs/功能说明/01-扫码登录.md"),
    ("featRemember", "docs/功能说明/02-记住登录.md"),
    ("featCatalog", "docs/功能说明/03-课程发现向导.md"),
    ("featExtract", "docs/功能说明/04-批量提取.md"),
    ("featConfig", "docs/功能说明/05-提取配置.md"),
    ("featDetect", "docs/功能说明/06-反脚本侦测面板.md"),
    ("featParams", "docs/功能说明/07-参数语义手册.md"),
    ("featRose", "docs/功能说明/08-玫瑰图交互.md"),
    ("featReader", "docs/功能说明/09-MD阅读器.md"),
    ("featTree", "docs/功能说明/10-项目树.md"),
    ("featLogs", "docs/功能说明/11-双日志.md"),
    ("featFont", "docs/功能说明/12-字体解密与反馈.md"),
    ("featDetach", "docs/功能说明/13-面板拖出与停靠.md"),
    ("featTheme", "docs/功能说明/14-主题与多语言.md"),
    ("featTerms", "docs/功能说明/15-首次使用条款.md"),
    ("featSecurity", "docs/功能说明/16-安全与隐私.md"),
    ("featLinks", "docs/功能说明/17-模块联动关系.md"),
    ("manual", "docs/功能说明/18-实机操作手册.md"),
];

pub fn doc_rel(key: &str) -> Option<&'static str> {
    MOBILE_DOC_MAP.iter().find(|(k, _)| *k == key).map(|(_, v)| *v)
}

fn mobile_doc(docs_dir: &Path, key_or_path: &str, is_key: bool) -> Value {
    let clean = key_or_path.strip_prefix("local:").unwrap_or(key_or_path);
    let rel = if is_key {
        match doc_rel(clean) {
            Some(r) => r.to_string(),
            None => return json!({"ok": false, "error": format!("未知文档: {clean}")}),
        }
    } else {
        clean.to_string()
    };
    // 白名单：防止路径穿越，只允许 docs_dir 内的 .md/.markdown/.txt 及其图片
    let full = match Path::new(&rel).is_absolute() {
        true => return json!({"ok": false, "error": "移动端只读取内置文档"}),
        false => docs_dir.join(&rel),
    };
    let Ok(root) = docs_dir.canonicalize() else {
        return json!({"ok": false, "error": "文档目录不可用"});
    };
    let Ok(abs) = full.canonicalize() else {
        return json!({"ok": false, "error": format!("文档不存在: {rel}")});
    };
    if !abs.starts_with(&root) {
        return json!({"ok": false, "error": "越界路径被拒绝"});
    }
    let lower = abs.to_string_lossy().to_ascii_lowercase();
    if !(lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".txt")) {
        return json!({"ok": false, "error": "仅支持 Markdown / 文本文件"});
    }
    match std::fs::read_to_string(&abs) {
        Ok(content) => {
            let view = inline_md_images(&content, abs.parent().unwrap_or(Path::new(".")), Some(docs_dir));
            json!({
                "ok": true,
                "content": content,
                "viewContent": view,
                "name": abs.file_name().and_then(|n| n.to_str()).unwrap_or(""),
                "filePath": abs.to_string_lossy(),
                "path": abs.to_string_lossy(),
            })
        }
        Err(e) => json!({"ok": false, "error": e.to_string()}),
    }
}

fn to_c_string(s: String) -> *mut c_char {
    CString::new(s.replace('\0', "")).unwrap().into_raw()
}

unsafe fn from_c_string(p: *const c_char) -> Option<String> {
    if p.is_null() { return None; }
    CStr::from_ptr(p).to_str().ok().map(|s| s.to_string())
}

fn core_call(method: &str, params: Value) -> Value {
    match method {
        "daemon-info" => json!({
            "ok": true, "version": meow_core::VERSION, "base": meow_core::BASE_VERSION,
            "ipcCount": IPC_METHODS.len(), "platforms": ["Windows","macOS","Linux","HarmonyOS","iOS","Android"],
            "termsAccepted": terms::terms_accepted(&terms::log_path()),
            "defaultExtractDir": meow_core::storage::get(None).dir,
        }),
        "terms-status" => terms::status_response(&terms_log_for(&params)),
        "terms-sign" => terms::sign_response(&terms_log_for(&params), &params, meow_core::VERSION),
        "env-info" => {
            let mut env = PYTHON_ENV.get().cloned().unwrap_or_else(|| json!({
                "python": false, "deps": false, "fontMaps": 0,
                "runtime": "not-ready", "reason": "Python 运行时尚未上报"
            }));
            if let Some(obj) = env.as_object_mut() {
                obj.entry("ok").or_insert_with(|| json!(true));
                obj.entry("runtime").or_insert_with(|| json!("webview"));
                obj.entry("fontMaps").or_insert_with(|| json!(0));
            }
            env
        }
        "font-decode" => {
            let text = params.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let map = params.get("map").cloned().unwrap_or(Value::Null);
            let active = if map.is_null() {
                FONT_MAP.lock().map(|g| g.clone()).unwrap_or(Value::Null)
            } else {
                if let Ok(mut g) = FONT_MAP.lock() { *g = map.clone(); }
                map
            };
            let decoded = apply_font_map(text, &active);
            json!({"ok": true, "text": decoded, "map": active})
        }
        "set-language" => {
            let code = params.get("lang").and_then(|v| v.as_str()).unwrap_or("zh-CN");
            json!({"ok": true, "lang": i18n::set_lang(code)})
        }
        "translate" => {
            let key = params.get("key").and_then(|v| v.as_str()).unwrap_or("");
            json!({"ok": true, "text": i18n::t(key)})
        }
        "classify-payload" => {
            let text = params.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let url = params.get("url").and_then(|v| v.as_str()).unwrap_or("");
            json!({"ok": true, "payload": payload::classify(text, url)})
        }
        "render-markdown" => {
            let md = params.get("markdown").and_then(|v| v.as_str()).unwrap_or("");
            json!({"ok": true, "html": render_html(md)})
        }
        // WebView collect() 的原始 PageResult → 与桌面版逐字一致的 Markdown
        "result-to-markdown" => {
            let result: PageResult = match serde_json::from_value(params.get("result").cloned().unwrap_or(Value::Null)) {
                Ok(r) => r,
                Err(e) => return json!({"ok": false, "error": format!("结果解析失败: {e}")}),
            };
            let only = params.get("onlyAnswers").and_then(|v| v.as_bool()).unwrap_or(false);
            json!({"ok": true, "markdown": result_to_markdown(&result, only)})
        }
        // MD 阅读器：32 个文档键 + local: 路径白名单，图片内联后离线可读
        "open-doc" | "read-md-file" => {
            let docs_dir = PathBuf::from(params.get("docsDir").and_then(|v| v.as_str()).unwrap_or("."));
            let key = params.get("path").and_then(|v| v.as_str())
                .or_else(|| params.get("filePath").and_then(|v| v.as_str())).unwrap_or("");
            mobile_doc(&docs_dir, key, method == "open-doc")
        }
        "doc-map" => json!({"ok": true, "map": MOBILE_DOC_MAP}),
        "delay-info" => {
            let name = params.get("role").and_then(|v| v.as_str()).unwrap_or("中等生");
            let r = role(name);
            json!({"ok": true, "role": name, "timeMult": role_time_mult(r)})
        }
        "defaults" => serde_json::to_value(Config::default()).unwrap(),
        "ipc-methods" => json!({"ok": true, "methods": IPC_METHODS}),
        _ => json!({"ok": false, "code": "REMOTE_ONLY",
            "error": "该方法需连接桌面/服务器守护进程后通过 HTTP /api 调用"}),
    }
}

/// 返回版本字符串（调用方负责用 meow_free_string 释放）
#[no_mangle]
pub extern "C" fn meow_version() -> *mut c_char { to_c_string(meow_core::VERSION.into()) }

/// 初始化移动端本地核心（语言、条款日志目录）
#[no_mangle]
pub extern "C" fn meow_init(lang: *const c_char) -> *mut c_char {
    let code = unsafe { from_c_string(lang) }.unwrap_or_else(|| "zh-CN".into());
    i18n::set_lang(&code);
    let _ = std::fs::create_dir_all(meow_core::platform::user_data_dir());
    json!({"ok": true, "lang": i18n::lang(), "version": meow_core::VERSION}).to_string().leak_c_string()
}

/// 宿主启动时传入应用私有数据目录（必须在任何 terms-status / terms-sign 之前调用一次）。
#[no_mangle]
pub extern "C" fn meow_init_ext(lang: *const c_char, data_dir: *const c_char) -> *mut c_char {
    if let Some(dir) = unsafe { from_c_string(data_dir) } {
        meow_core::platform::set_user_data_dir(PathBuf::from(dir));
    }
    meow_init(lang)
}

/// 宿主上报 Python 环境布置结果（版本、依赖、路径、字体映射数）
#[no_mangle]
pub extern "C" fn meow_env_report(info_json: *const c_char) -> *mut c_char {
    let info = unsafe { from_c_string(info_json) }
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({"ok": false}));
    let accepted = info.get("ok") != Some(&json!(false));
    if accepted { let _ = PYTHON_ENV.set(info); }
    json!({"ok": accepted}).to_string().leak_c_string()
}

/// 本地核心能力调用；远端守护进程调用由 Swift/Kotlin 侧 HTTP 客户端完成
#[no_mangle]
pub extern "C" fn meow_call_json(method: *const c_char, params_json: *const c_char) -> *mut c_char {
    let method = unsafe { from_c_string(method) }.unwrap_or_default();
    let params: Value = unsafe { from_c_string(params_json) }
        .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({}));
    let v = core_call(&method, params);
    if v.get("ok") == Some(&json!(false)) {
        if let Some(err) = v.get("error").and_then(|x| x.as_str()) {
            if let Ok(mut guard) = LAST_ERROR.lock() { *guard = err.into(); }
        }
    }
    to_c_string(v.to_string())
}

#[no_mangle]
pub extern "C" fn meow_last_error() -> *mut c_char {
    let msg = LAST_ERROR.lock().map(|s| s.clone()).unwrap_or_default();
    to_c_string(msg)
}

/// 释放由 meow_* 返回的字符串（必须使用本函数，避免跨堆释放）
#[no_mangle]
pub unsafe extern "C" fn meow_free_string(ptr: *mut c_char) {
    if !ptr.is_null() { drop(CString::from_raw(ptr)); }
}

trait LeakCString { fn leak_c_string(self) -> *mut c_char; }
impl LeakCString for String {
    fn leak_c_string(self) -> *mut c_char { to_c_string(self) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn terms_ipc_uses_explicit_path_and_reports_failure() {
        let p = std::env::temp_dir().join(format!("meow-ffi-terms-{}.jsonl", std::process::id()));
        let _ = std::fs::remove_file(&p);
        let st = core_call("terms-status", json!({"termsLog": p.to_string_lossy()}));
        assert_eq!(st["ok"], true);
        assert_eq!(st["accepted"], false);
        assert_eq!(st["data"]["accepted"], false);
        let bad = core_call("terms-sign", json!({"termsLog": p.to_string_lossy(), "signature": "", "readComplete": true}));
        assert_eq!(bad["ok"], false);
        let ok = core_call("terms-sign", json!({"termsLog": p.to_string_lossy(), "signature": "DM", "readComplete": true}));
        assert_eq!(ok["ok"], true);
        let st2 = core_call("terms-status", json!({"termsLog": p.to_string_lossy()}));
        assert_eq!(st2["accepted"], true);
        assert_eq!(st2["data"]["accepted"], true);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn font_decode_applies_map() {
        let r = core_call("font-decode", json!({"text": "a甲c", "map": {"甲": "正", "b": "确"}}));
        assert_eq!(r["ok"], true);
        assert_eq!(r["text"], "a正c");
        let r2 = core_call("font-decode", json!({"text": "b甲"}));
        assert_eq!(r2["text"], "确正");
    }

    #[test]
    fn c_abi_roundtrip() {
        let m = CString::new("defaults").unwrap();
        let p = CString::new("{}").unwrap();
        let out = meow_call_json(m.as_ptr(), p.as_ptr());
        let s = unsafe { from_c_string(out).unwrap() };
        assert!(s.contains("cdpDelay"));
        unsafe { meow_free_string(out) };
        let v = meow_version();
        assert_eq!(unsafe { from_c_string(v).unwrap() }, meow_core::VERSION);
        unsafe { meow_free_string(v) };
    }

    #[test]
    fn mobile_doc_map_has_32_keys() {
        assert_eq!(MOBILE_DOC_MAP.len(), 32);
        assert_eq!(doc_rel("terms"), Some("docs/用户条款.md"));
        assert_eq!(doc_rel("manual"), Some("docs/功能说明/18-实机操作手册.md"));
        let r = core_call("doc-map", json!({}));
        assert_eq!(r["map"].as_array().unwrap().len(), 32);
    }

    #[test]
    fn mobile_doc_reads_and_blocks_traversal() {
        let dir = std::env::temp_dir().join("meow-ffi-docs-test");
        let _ = std::fs::create_dir_all(&dir);
        let p = dir.join("demo.md");
        std::fs::write(&p, "# 标题\n正文").unwrap();
        let ok = core_call("read-md-file", json!({"docsDir": dir, "path": "local:demo.md"}));
        assert_eq!(ok["ok"], true);
        assert_eq!(ok["content"], "# 标题\n正文");
        let bad = core_call("read-md-file", json!({"docsDir": dir, "path": "local:../secret.md"}));
        assert_eq!(bad["ok"], false);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn result_to_markdown_matches_desktop() {
        let r = core_call("result-to-markdown", json!({
            "result": {
                "url": "https://mooc1.chaoxing.com/example",
                "title": "章节测验",
                "pageType": "quiz",
                "template": "mooc2",
                "count": 1,
                "answerCount": 1,
                "questions": [{
                    "index": 1, "type": "single", "question": "1+1=?",
                    "options": [{"letter": "A", "text": "2"}, {"letter": "B", "text": "3"}],
                    "answer": {"right": "A", "source": "hidden"}
                }]
            }
        }));
        assert_eq!(r["ok"], true);
        let md = r["markdown"].as_str().unwrap();
        assert!(md.contains("1+1=?"));
        assert!(md.contains("正确答案：**A**"));
    }
}
