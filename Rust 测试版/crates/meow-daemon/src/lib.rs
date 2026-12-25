//! MEOW Daemon —— 原版 main.js 全量 IPC 的 Rust 服务化实现。
//! 桌面 GUI 与 iOS/Android/HarmonyOS 客户端通过同一 REST/SSE 接口调用，
//! 消除 Electron 与 Node 运行时，安装体积大幅下降。
pub mod events;
pub mod server;

use meow_cdp::browser::{auth_file, launch_browser, migrate_legacy_auth, BrowserHandle};
use meow_cdp::client::CdpClient;
use meow_cdp::extract::Extractor;
use meow_cdp::font::{default_font_dir, FontDecipher};
use meow_core::config::Config;
use meow_core::delay_model::BudgetInjector;
use meow_core::i18n;
use meow_core::job_control::JobControl;
use meow_core::markdown::inline_md_images;
use meow_core::platform::{find_browser, os_name, user_data_dir, documents_dir};
use meow_core::protocol::{ExtractedFile, RpcRequest, RpcResponse, IPC_METHODS};
use meow_core::storage;
use meow_core::terms;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::OnceLock;
use tokio::sync::Mutex;

/// 与原版 main.js writableMdFiles 一致：本次会话打开/拖拽过的 md 文件才可写回
static WRITABLE_MD: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

pub fn remember_writable_md(path: &str) {
    let set = WRITABLE_MD.get_or_init(|| Mutex::new(HashSet::new()));
    if let Ok(mut s) = set.try_lock() { s.insert(path.to_string()); }
}
fn writable_md_allowed(path: &str) -> bool {
    let set = WRITABLE_MD.get_or_init(|| Mutex::new(HashSet::new()));
    set.try_lock().map(|s| s.contains(path)).unwrap_or(false)
}

pub struct DaemonState {
    pub config: Config,
    pub env_file: PathBuf,
    pub browser: Option<BrowserHandle>,
    pub extractor: Option<Extractor>,
    pub jobs: JobControl,
    pub feedback: Vec<Value>,
    pub pairing_token: String,
    pub qr_tab_alive: bool,
    pub font: FontDecipher,
}

impl DaemonState {
    pub fn new() -> Self {
        let env_file = user_data_dir().join("meow-env.json");
        let mut config = Config::load(&env_file);
        config.merge_env(&env_file);
        let mut font_dir = default_font_dir();
        if !font_dir.is_dir() { font_dir = PathBuf::from("fonts"); }
        let font = FontDecipher { font_dir, decipher_py: meow_cdp::font::deploy_decipher_assets() };
        Self {
            config, env_file, browser: None, extractor: None,
            jobs: JobControl::new(), feedback: Vec::new(),
            pairing_token: format!("{:08x}", meow_core::delay_model::now_ms() as u32 ^ 0x4D454F57),
            qr_tab_alive: false, font,
        }
    }
    pub fn extract_dir(&self) -> String {
        storage::get(self.config.extract_dir.as_deref()).dir
    }
}

pub type SharedState = std::sync::Arc<Mutex<DaemonState>>;

fn terms_gate() -> Result<(), RpcResponse> {
    terms::terms_gate(&terms::log_path()).map_err(|_| {
        RpcResponse::fail(i18n::msg("msg.termsRequired", &[])).with_code("TERMS_REQUIRED")
    })
}

/// 与原版 core.connect() 一致：若系统已有 9222 调试端口直接复用，不另起 Edge
async fn attach_existing_edge(s: &mut DaemonState) {
    if s.extractor.is_some() || meow_cdp::browser::port_ready(9222).is_none() { return; }
    let dc = s.config.cdp_delay.clone();
    let wait = s.config.wait;
    let injector = BudgetInjector::new(&dc.role, dc.seed, wait.max(3000) as f64, dc.expected_ops, dc.enabled);
    if let Ok(c) = CdpClient::attach(9222, Some(injector)).await {
        let mut ex = Extractor::new(c, s.config.clone());
        ex.jobs = s.jobs.clone();
        let _ = ex.restore_cookies().await;
        s.extractor = Some(ex);
    }
}

/// 统一分发：覆盖 IPC_METHODS 全部端点
pub async fn dispatch(st: &SharedState, req: &RpcRequest) -> RpcResponse {
    let mut resp = dispatch_inner(st, req).await;
    resp.id = req.id.clone();
    resp
}

async fn dispatch_inner(st: &SharedState, req: &RpcRequest) -> RpcResponse {
    let m = req.method.as_str();
    let p = &req.params;
    let get = |k: &str| p.get(k).and_then(|v| v.as_str()).unwrap_or("");

    match m {
        // ---------- 条款与语言 ----------
        "terms-status" => {
            RpcResponse::success(terms::status(&terms::log_path()))
        }
        "terms-sign" => {
            match terms::sign(&terms::log_path(), p, meow_core::VERSION) {
                Ok(rec) => RpcResponse::success(json!({"ok":true,"path":terms::log_path(),"version":terms::TERMS_VERSION,"record":rec})),
                Err(e) => RpcResponse::fail(e),
            }
        }
        "set-language" => {
            let mut s = st.lock().await;
            let code = i18n::set_lang(get("lang"));
            s.config.lang = code.clone();
            let _ = s.config.save(&s.env_file);
            RpcResponse::success(json!({"ok":true,"lang":code}))
        }
        "set-titlebar-theme" => {
            let mut s = st.lock().await;
            s.config.theme = get("theme").to_string();
            let _ = s.config.save(&s.env_file);
            RpcResponse::success(json!({"ok":true}))
        }

        // ---------- 环境与部署 ----------
        "env-info" => {
            let s = st.lock().await;
            // 环境探测保持轻量只读：不在这里挂接已有 Edge（交给 status），避免启动时多个并发
            // envInfo/status 调用在守护进程锁上互相排队。
            let browser = find_browser(s.config.browser_path.as_deref());
            let font_maps = s.font.cached_maps().len();
            let cdp = s.browser.as_ref().map(|b| b.port)
                .or_else(|| meow_cdp::browser::port_ready(9222).map(|_| 9222));
            RpcResponse::success(json!({
                "ok": true, "os": os_name(), "version": meow_core::VERSION,
                "browser": browser, "browserPath": s.config.browser_path,
                "edgeVisible": s.config.edge_visible, "cdp": cdp,
                "python": python_status(), "deps": true, "fontMaps": font_maps,
                "cdpDiag": meow_cdp::browser::diagnostic(s.config.browser_path.as_deref()),
                "appDir": user_data_dir(), "extractDir": s.extract_dir(), "userData": user_data_dir(),
            }))
        }
        "set-browser-path" | "pick-browser" => {
            let path = if !get("path").is_empty() { get("path") } else { get("browserPath") };
            let mut s = st.lock().await;
            if find_browser(Some(path)).is_none() {
                return RpcResponse::fail(i18n::msg("msg.browserFail", &[("p", path)]));
            }
            s.config.browser_path = Some(path.into());
            let _ = Config::set_env_value(&s.env_file, "browserPath", json!(path));
            RpcResponse::success(json!({"ok":true,"path":path,"message":i18n::msg("msg.browserSaved", &[("p", path)])}))
        }
        "deploy-decipher" => {
            let script = meow_cdp::font::deploy_decipher_assets();
            let py = meow_cdp::font::find_python();
            let ok = script.is_some() && py.is_some();
            let msg = if ok {
                "已部署原版 Python 字形解密器（半 Rust 半 Python），新字体将自动解密并缓存".to_string()
            } else {
                "Python 解密器不可用，已使用 Rust 原生 fonts/*.map.json 缓存兜底".to_string()
            };
            RpcResponse::success(json!({"ok":ok,"mode":"rust+python","python":py,"script":script,"message":msg}))
        }
        "open-app-dir" => {
            let dir = app_dir();
            let opened = open_path(&dir);
            RpcResponse::success(json!({"ok":true,"path":dir,"filePath":dir,"opened":opened}))
        }
        "open-update-dir" => {
            let dir = update_dir();
            let opened = open_path(&dir);
            RpcResponse::success(json!({"ok":true,"path":dir,"filePath":dir,"opened":opened}))
        }
        "clear-app-data" => {
            let mut s = st.lock().await;
            let mut removed = Vec::new();
            let dir = app_dir();
            let candidates = [
                auth_file(),
                dir.join(".cx-auth.json"),
                s.env_file.clone(),
                user_data_dir().join(".cx-auth.json"),
            ];
            for p in candidates {
                if p.is_file() && std::fs::remove_file(&p).is_ok() {
                    removed.push(p.to_string_lossy().into_owned());
                }
            }
            s.config = Config::default();
            let message = if removed.is_empty() {
                i18n::msg("msg.noClearData", &[])
            } else {
                i18n::msg("msg.clearDataDone", &[])
            };
            RpcResponse::success(json!({"ok":true,"removed":removed,"message":message}))
        }
        "open-uninstaller" => {
            let dir = app_dir();
            let candidates = [
                dir.join("Uninstall MEOW.exe"), dir.join("uninstall.exe"),
                dir.join("..").join("Uninstall MEOW.exe"), dir.join("..").join("uninstall.exe"),
            ];
            match candidates.iter().find(|p| p.is_file()) {
                Some(exe) => {
                    let ok = std::process::Command::new(exe).spawn().is_ok();
                    RpcResponse::success(json!({"ok":ok,"path":exe}))
                }
                None => RpcResponse::success(json!({"ok":false,"message":"PORTABLE"})),
            }
        }
        "open-external" => {
            let url = get("url");
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return RpcResponse::fail(i18n::msg("msg.invalidUrl", &[]));
            }
            let opened = open_external(&url);
            RpcResponse::success(json!({"ok":true,"url":url,"opened":opened}))
        }

        // ---------- 浏览器与登录 ----------
        "launch-edge" => {
            if let Err(e) = terms_gate() { return e; }
            let mut s = st.lock().await;
            let visible = p.get("visible").and_then(|v| v.as_bool()).unwrap_or(s.config.edge_visible);
            let handle = match launch_browser(s.config.browser_path.as_deref(), visible, None) {
                Ok(h) => h, Err(e) => return RpcResponse::fail(e).with_code("EDGE_FAIL"),
            };
            let already = handle.already;
            let silent = !handle.visible;
            let (migrated, cookies_n) = migrate_legacy_auth(&[]);
            let dc = s.config.cdp_delay.clone();
            let wait = s.config.wait;
            let attach = CdpClient::attach(handle.port, Some(BudgetInjector::new(&dc.role, dc.seed, wait.max(3000) as f64, dc.expected_ops, dc.enabled))).await;
            let mut ex = match attach {
                Ok(c) => Extractor::new(c, s.config.clone()),
                Err(e) => return RpcResponse::fail(e),
            };
            // 共享统一停止信号（与原版 jobControl.begin / shouldStop 一致）
            ex.jobs = s.jobs.clone();
            // 与原版 ensureEdge 一致：先恢复登录态再检查状态
            let restored = ex.restore_cookies().await.unwrap_or(0);
            let tail = if restored > 0 {
                i18n::msg("msg.edgeAuthRestored", &[("n", &restored.to_string())])
            } else {
                i18n::msg("msg.edgeAuthHint", &[])
            };
            let msg = if already {
                i18n::msg("msg.edgeReady", &[])
            } else {
                format!("{}{}", i18n::msg("msg.edgeStarted", &[]), tail)
            };
            s.browser = Some(handle);
            s.extractor = Some(ex);
            RpcResponse::success(json!({
                "ok":true, "already":already, "silent":silent, "message":msg,
                "migrated":migrated, "legacyCookies":cookies_n, "restoredCookies":restored
            }))
        }
        "set-edge-visible" => {
            let visible = p.get("visible").and_then(|v| v.as_bool()).unwrap_or(false);
            let mut s = st.lock().await;
            s.config.edge_visible = visible;
            let _ = Config::set_env_value(&s.env_file, "edgeVisible", json!(visible));
            RpcResponse::success(json!({"ok":true,"visible":visible}))
        }
        "qr-login-fetch" => {
            if let Err(e) = terms_gate() { return e; }
            let mut s = st.lock().await;
            let ex = match s.extractor.as_mut() { Some(x) => x, None => return RpcResponse::fail("EDGE_NOT_LAUNCHED") };
            let force = p.get("forceRefresh").and_then(|v| v.as_bool()).unwrap_or(false);
            match ex.qr_login_fetch(force).await {
                Ok(v) => { s.qr_tab_alive = true; RpcResponse::success(v) }
                Err(e) => RpcResponse::fail(e),
            }
        }
        "qr-login-release" => {
            let mut s = st.lock().await;
            s.qr_tab_alive = false;
            // 与展示层 releaseQrTab 对应：只回收 qr_login_fetch 自建的后台登录标签，绝不关闭用户自己的标签
            let closed = match s.extractor.as_mut() { Some(ex) => ex.close_qr_tab(), None => false };
            RpcResponse::success(json!({"ok":true,"closed":closed}))
        }
        "status" => {
            let mut s = st.lock().await;
            attach_existing_edge(&mut s).await;
            match s.extractor.as_mut() {
                Some(ex) => ex.check_status().await.map(RpcResponse::success).unwrap_or_else(|e| RpcResponse::success(json!({"ok":true,"data":{"loggedIn":false,"message":e}}))),
                None => RpcResponse::success(json!({"ok":true,"data":{"loggedIn":false,"message":"未连接 Edge"}})),
            }
        }
        "auth-file-info" => {
            let f = auth_file();
            RpcResponse::success(json!({"ok":true,"file":f,"exists":f.exists(),"size":std::fs::metadata(&f).map(|m|m.len()).unwrap_or(0)}))
        }
        "save-auth" => {
            let mut s = st.lock().await;
            let ex = match s.extractor.as_mut() { Some(x) => x, None => return RpcResponse::fail("EDGE_NOT_LAUNCHED") };
            let cookies = ex.cdp.get_cookies().await.unwrap_or_default();
            match ex.save_auth(&cookies) {
                Ok(path) => RpcResponse::success(json!({"ok":true,"path":path,"authSaved":true,"count":cookies.len()})),
                Err(e) => RpcResponse::fail(e),
            }
        }
        "restore-auth" => {
            let mut s = st.lock().await;
            let n = match s.extractor.as_mut() { Some(ex) => ex.restore_cookies().await.unwrap_or(0), None => 0 };
            RpcResponse::success(json!({"ok":true,"count":n}))
        }

        // ---------- 课程发现与提取（返回结构与原版 main.js IPC 完全一致） ----------
        "scan-catalog" | "scan-knowledge" | "scan-homework-exams" | "list-pages" => {
            if let Err(e) = terms_gate() { return e; }
            // 只短暂持锁读取端口/配置：扫描本身要遍历 iframe、点击左侧导航等待加载，
            // 绝不能占住守护进程状态锁，否则状态轮询与取消按钮全被拖死。
            let (port, config) = {
                let mut s = st.lock().await;
                attach_existing_edge(&mut s).await;
                match s.extractor.as_ref() {
                    Some(ex) => (ex.cdp.port, s.config.clone()),
                    None => return RpcResponse::fail("EDGE_NOT_LAUNCHED"),
                }
            };
            let wait = p.get("waitMs").and_then(|v| v.as_u64())
                .or_else(|| p.get(1).and_then(|v| v.as_u64())).unwrap_or(config.wait);
            match m {
                "list-pages" => RpcResponse::success(json!({"ok": true, "pages": meow_cdp::scan::list_open_pages(port)})),
                "scan-knowledge" => RpcResponse::success(meow_cdp::scan::scan_knowledge(port).await),
                "scan-homework-exams" => RpcResponse::success(meow_cdp::scan::scan_homework_exams_cmd(port, wait).await),
                _ => RpcResponse::success(meow_cdp::scan::scan_catalog(port, wait).await),
            }
        }
        "discover-courses" => {
            if let Err(e) = terms_gate() { return e; }
            let (port, jobs) = {
                let mut s = st.lock().await;
                attach_existing_edge(&mut s).await;
                match s.extractor.as_ref() {
                    Some(ex) => (ex.cdp.port, s.jobs.clone()),
                    None => return RpcResponse::fail("EDGE_NOT_LAUNCHED"),
                }
            };
            jobs.begin("discover", 0);
            let mut on_progress = |done: u64, total: u64, label: &str| {
                events::emit("discover-progress", json!({"done": done, "total": total, "label": label}));
            };
            let out = meow_cdp::scan::discover_courses(port, &jobs, &mut on_progress).await;
            jobs.finish();
            events::emit("discover-progress", json!({"done": out.get("total").cloned().unwrap_or(json!(0)), "total": out.get("total").cloned().unwrap_or(json!(0)), "label": "发现完成"}));
            RpcResponse::success(out)
        }
        "plan-extraction" => {
            if let Err(e) = terms_gate() { return e; }
            let (port, jobs) = {
                let mut s = st.lock().await;
                attach_existing_edge(&mut s).await;
                match s.extractor.as_ref() {
                    Some(ex) => (ex.cdp.port, s.jobs.clone()),
                    None => return RpcResponse::fail("EDGE_NOT_LAUNCHED"),
                }
            };
            jobs.begin("plan", 0);
            let mut on_progress = |done: u64, total: u64, label: &str| {
                events::emit("plan-progress", json!({"done": done, "total": total, "label": label}));
            };
            let out = meow_cdp::scan::plan_extraction(port, &jobs, p, &mut on_progress).await;
            jobs.finish();
            events::emit("plan-progress", json!({"done": out.get("total").cloned().unwrap_or(json!(0)), "total": out.get("total").cloned().unwrap_or(json!(0)), "label": "计划就绪"}));
            RpcResponse::success(out)
        }
        "extract" | "extract-open" => {
            if let Err(e) = terms_gate() { return e; }
            // 端口/配置/停止信号在锁内取一份后立即释放：每条链接都在独立后台标签页里提取，
            // 不再导航用户当前页面，也不阻塞扫码状态轮询与取消操作。
            let (port, config, jobs) = {
                let mut s = st.lock().await;
                attach_existing_edge(&mut s).await;
                match s.extractor.as_ref() {
                    Some(ex) => (ex.cdp.port, s.config.clone(), s.jobs.clone()),
                    None => return RpcResponse::fail("EDGE_NOT_LAUNCHED"),
                }
            };
            let wait = p.get("waitMs").and_then(|v| v.as_u64())
                .or_else(|| p.get(1).and_then(|v| v.as_u64())).unwrap_or(config.wait);
            let only = config.only_answer;
            let url_list: Vec<String> = if m == "extract" {
                p.get("urls").or_else(|| p.get(0)).and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
            } else {
                p.get("pages").or_else(|| p.get(0)).and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|x| x.get("url").or(Some(x)).and_then(|u| u.as_str()).map(String::from)).collect()).unwrap_or_default()
            };
            let mode = if get("mode").is_empty() { "knowledge" } else { get("mode") };
            let opts = p.get("opts").or_else(|| p.get(3)).cloned().unwrap_or(Value::Null);
            let source = opts.get("source").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let accept_dialog = opts.get("acceptDialog").and_then(|v| v.as_bool()).unwrap_or(true);
            let meta_by_url: std::collections::HashMap<String, Value> = opts
                .get("items").and_then(|v| v.as_array()).map(|arr| arr.iter()
                    .filter_map(|x| x.get("url").and_then(|u| u.as_str()).map(|u| (u.to_string(), x.clone())))
                    .collect()).unwrap_or_default();
            let total = url_list.len() as u64;
            jobs.begin(if source.is_empty() { "extract" } else { source.as_str() }, total);
            let mut results = Vec::new();
            for (i, url) in url_list.iter().enumerate() {
                if jobs.is_stopped() { break; }
                events::progress(i as u64, total, url);
                events::heartbeat(url, i as u64 * wait);
                let meta = meta_by_url.get(url);
                // 向导来源按 payload 类型分模式：课程例题保持 knowledge（避免跳走已批阅例题 iframe），
                // 章节测验 / 小结 / 练习 / 作业 / 考试允许自动切换含题 tab。
                let effective_mode = if source == "catalog" {
                    match meta.and_then(|mm| mm.get("checkKey")).and_then(|v| v.as_str()) {
                        Some("knowledge") => "knowledge",
                        _ => "quiz",
                    }
                } else { mode };
                match meow_cdp::extract_one_tab(port, &config, &jobs, url, wait, effective_mode, effective_mode, only, accept_dialog).await {
                    Ok(file) => {
                        let mut data = file.raw.clone().unwrap_or_else(|| json!({"title":file.name,"questions":[]}));
                        if data.get("title").and_then(|v| v.as_str()).unwrap_or("").is_empty() { data["title"] = json!(file.name); }
                        let mut r = json!({"ok":true,"input":url,"label":file.name,"kind":file.kind,"data":data,"markdown":file.content});
                        if let Some(m) = meta {
                            if let Some(v) = m.get("kind") { r["kind"] = v.clone(); }
                            if let Some(v) = m.get("title") { r["label"] = v.clone(); }
                            if let Some(v) = m.get("course") { r["course"] = v.clone(); }
                        }
                        events::result_stream(r.clone(), (i + 1) as u64, total);
                        results.push(r);
                    }
                    Err(e) => {
                        let r = json!({"ok":false,"input":url,"error":e,"label":""});
                        events::result_stream(r.clone(), (i + 1) as u64, total);
                        results.push(r);
                    }
                }
                jobs.progress((i + 1) as u64, Some(total));
            }
            jobs.finish();
            events::progress(total, total, "提取完成");
            RpcResponse::success(json!({"ok":true,"results":results,"count":results.len(),"stopped":jobs.is_stopped()}))
        }
        "cancel-extraction" => {
            let s = st.lock().await;
            s.jobs.stop();
            RpcResponse::success(json!({"ok":true}))
        }
        "job-status" => {
            let s = st.lock().await;
            RpcResponse::success(s.jobs.current())
        }

        // ---------- 保存与存储策略 ----------
        "save-to-bin" | "save-batch" | "save-file" => {
            let s = st.lock().await;
            let root = PathBuf::from(s.extract_dir());
            let files: Vec<ExtractedFile> = if let Some(arr) = p.as_array() {
                arr.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()
            } else if let Some(arr) = p.get("files").and_then(|v| v.as_array()) {
                arr.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()
            } else {
                vec![ExtractedFile {
                    name: get("defaultName").to_string(), kind: "课程例题".into(),
                    content: get("content").to_string(), source_url: None, raw: None,
                }]
            };
            match storage::write_results(&root, &files) {
                Ok(r) => RpcResponse::success(json!({"ok":true,"count":r.written.len(),"filePath":r.root,"dir":r.root,"root":r.root,"written":r.written,"message":format!("已实时保存 {} → {}（手动导出）", r.written.len(), r.root)})),
                Err(e) => RpcResponse::fail(e.to_string()),
            }
        }
        "storage-info" => {
            let s = st.lock().await;
            RpcResponse::success(json!(storage::get(s.config.extract_dir.as_deref())))
        }
        "open-bin" => {
            let s = st.lock().await;
            let dir = PathBuf::from(storage::get(s.config.extract_dir.as_deref()).dir);
            let _ = std::fs::create_dir_all(&dir);
            let opened = open_path(&dir);
            RpcResponse::success(json!({"ok":true,"filePath":dir,"dir":dir,"opened":opened}))
        }
        "set-extract-dir" | "pick-extract-dir" => {
            let dir = get("dir");
            let mut s = st.lock().await;
            match storage::set(&PathBuf::from(dir)) {
                Ok(d) => {
                    s.config.extract_dir = Some(d.clone());
                    let _ = Config::set_env_value(&s.env_file, "extractDir", json!(d));
                    RpcResponse::success(json!({"ok":true,"dir":d}))
                }
                Err(e) => RpcResponse::fail(e),
            }
        }

        // ---------- 字体解密与反馈 ----------
        "font-inspect" => {
            let s = st.lock().await;
            RpcResponse::success(json!({
                "ok":true, "cachedMaps":s.font.cached_maps().len(),
                "cachedFonts":s.font.cached_font_files().len(),
                "mode":"rust+python", "python":meow_cdp::font::find_python(),
                "decipherPy":s.font.decipher_py, "pythonRequired":false
            }))
        }
        "font-decode" => {
            let s = st.lock().await;
            let mut val = p.get("text").cloned().unwrap_or(Value::Null);
            // 可选：调用原版 Python decipher.py 解密新字体并落盘缓存
            if let Some(b64) = p.get("fontBase64").and_then(|v| v.as_str()) {
                if let Some(res) = s.font.decipher_with_python(&json!({"font_base64": b64}), 20_000) {
                    if res.get("ok").and_then(|v| v.as_bool()) == Some(true) {
                        if let Some(map) = res.get("map") {
                            let name = format!("cx_live_{:08x}.ttf.map.json", meow_core::delay_model::now_ms() as u32);
                            let _ = std::fs::write(s.font.font_dir.join(name), serde_json::to_string_pretty(map).unwrap_or_default());
                        }
                    }
                }
            }
            // 应用所有缓存映射（按覆盖度择优，避免多套字体相互污染）
            let maps = s.font.cached_maps();
            let sample = val.to_string();
            if let Some((_, best)) = maps.iter().filter(|(_, m)| m.is_object())
                .max_by_key(|(_, m)| sample.chars().filter(|c| m.get(&format!("{:04x}", *c as u32)).is_some()).count()) {
                s.font.apply_map_deep(&mut val, best);
            }
            RpcResponse::success(json!({"ok":true,"data":val,"garbled":meow_cdp::font::font_looks_garbled(&val.to_string()),"cachedMaps":maps.len()}))
        }
        "feedback-list" => {
            let s = st.lock().await;
            RpcResponse::success(json!({"ok":true,"items":s.feedback}))
        }
        "feedback-save" => {
            let mut s = st.lock().await;
            s.feedback.push(p.clone());
            let f = user_data_dir().join("feedback.json");
            let _ = std::fs::write(&f, serde_json::to_string_pretty(&s.feedback).unwrap());
            RpcResponse::success(json!({"ok":true,"count":s.feedback.len()}))
        }

        // ---------- MD 阅读器 / 文档 ----------
        "read-md-file" | "open-doc" => {
            let path = if !get("path").is_empty() { get("path") } else { get("filePath") };
            let full = if m == "open-doc" {
                match doc_path(path) {
                    Some(p) => p,
                    None => return RpcResponse::fail(format!("未知文档: {path}")),
                }
            } else {
                // 前端打开本地文档时传 'local:<filePath>'，去掉前缀得到真实路径
                let clean = path.strip_prefix("local:").unwrap_or(&path);
                let p = std::path::Path::new(clean);
                if !p.is_absolute() { documents_dir().join(clean) } else { p.to_path_buf() }
            };
            let lower = full.to_string_lossy().to_ascii_lowercase();
            if !(lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".txt")) {
                return RpcResponse::fail(i18n::msg("msg.onlyMd", &[]));
            }
            let abs = if full.is_absolute() { full.clone() } else { std::env::current_dir().unwrap_or_default().join(&full) };
            match std::fs::read_to_string(&full) {
                Ok(content) => {
                    if m == "read-md-file" { remember_writable_md(&abs.to_string_lossy()); }
                    let alt = if m == "open-doc" { doc_root(&full) } else { None };
                    let view = inline_md_images(&content, full.parent().unwrap_or(std::path::Path::new(".")), alt.as_deref());
                    RpcResponse::success(json!({
                        "ok":true, "content":content, "viewContent":view,
                        "name":full.file_name().and_then(|n| n.to_str()).unwrap_or(""),
                        "filePath":abs.to_string_lossy(), "path":abs.to_string_lossy()
                    }))
                }
                Err(e) => RpcResponse::fail(e.to_string()),
            }
        }
        "pick-md-file" => {
            // 桌面壳由 UI 线程 rfd 文件对话框处理；此处供守护进程 HTTP 客户端按路径读取
            let path = get("path");
            if path.is_empty() { return RpcResponse::success(json!({"ok":false,"canceled":true})); }
            return Box::pin(dispatch(st, &RpcRequest { method: "read-md-file".into(), params: json!({"path": path}), id: None })).await;
        }
        "write-md-file" => {
            let raw = if !get("path").is_empty() { get("path") } else { get("filePath") };
            let clean = raw.strip_prefix("local:").unwrap_or(&raw);
            let p = std::path::Path::new(clean);
            let abs = if p.is_absolute() { p.to_path_buf() } else { std::env::current_dir().unwrap_or_default().join(p) };
            let key = abs.to_string_lossy().into_owned();
            let lower = key.to_ascii_lowercase();
            if !(lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".txt")) {
                return RpcResponse::fail(i18n::msg("msg.onlyMd", &[]));
            }
            if !writable_md_allowed(&key) {
                return RpcResponse::fail(i18n::msg("msg.docReadOnly", &[]));
            }
            let content = get("content");
            match std::fs::write(&abs, content) {
                Ok(_) => RpcResponse::success(json!({"ok":true,"filePath":key,"path":key})),
                Err(e) => RpcResponse::fail(e.to_string()),
            }
        }

        // ---------- 更新 / 窗口 / 通知 ----------
        "update-info" => {
            let dir = update_dir();
            let packages = update_packages(&dir);
            let package_version = if packages.is_empty() { None } else {
                std::fs::read_to_string(dir.join("manifest.json")).ok()
                    .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                    .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(|s| s.to_string()))
            };
            RpcResponse::success(json!({
                "ok":true,
                "currentVersion":meow_core::VERSION,
                "version":meow_core::VERSION,
                "baseVersion":meow_core::BASE_VERSION,
                "updateDir":dir,
                "packages":packages,
                "packageVersion":package_version,
            }))
        }
        "pick-update-package" => RpcResponse::success(json!({"ok":false,"canceled":true,"hint":"由桌面壳原生文件对话框提供路径"})),
        "apply-update" => {
            let pkg = get("path");
            match apply_update_package(std::path::Path::new(&pkg)) {
                Ok(v) => RpcResponse::success(v),
                Err(e) => RpcResponse::fail(e),
            }
        }
        "restart-app" | "window-minimize" | "window-maximize" | "window-request-close" | "confirm-quit" | "notify" => {
            RpcResponse::success(json!({"ok":true,"method":m}))
        }

        // ---------- Beta 跨端新增 ----------
        "daemon-info" => {
            let s = st.lock().await;
            RpcResponse::success(json!({
                "ok": true, "version": meow_core::VERSION, "base": meow_core::BASE_VERSION,
                "os": os_name(), "ipcCount": IPC_METHODS.len(), "platforms": ["Windows","macOS","Linux","HarmonyOS","iOS","Android"],
                "token": s.pairing_token, "termsAccepted": terms::terms_accepted(&terms::log_path()),
                "extractDir": s.extract_dir(),
            }))
        }
        "mobile-pair" => {
            let s = st.lock().await;
            if get("token") == s.pairing_token { RpcResponse::success(json!({"ok":true,"paired":true})) }
            else { RpcResponse::fail("配对码不匹配").with_code("PAIR_FAILED") }
        }
        "set-delay-role" => {
            let mut s = st.lock().await;
            let role = get("role").to_string();
            let (seed, wait, expected_ops, enabled) = (s.config.cdp_delay.seed, s.config.wait, s.config.cdp_delay.expected_ops, s.config.cdp_delay.enabled);
            s.config.cdp_delay.role = role.clone();
            if let Some(ex) = s.extractor.as_mut() {
                ex.cdp.injector = Some(BudgetInjector::new(&role, seed,
                    wait.max(3000) as f64, expected_ops, enabled));
            }
            let _ = s.config.save(&s.env_file);
            RpcResponse::success(json!({"ok":true,"role":role}))
        }
        "delay-summary" => {
            let s = st.lock().await;
            match s.extractor.as_ref() {
                Some(ex) => RpcResponse::success(ex.cdp.delay_summary()),
                None => RpcResponse::success(json!({"ok":true,"enabled":s.config.cdp_delay.enabled,"role":s.config.cdp_delay.role,"calls":0})),
            }
        }
        _ => RpcResponse::fail(format!("未知方法: {m}")).with_code("METHOD_NOT_FOUND"),
    }
}

/// 文档键 → 实际 Markdown 路径（与原版 main.js open-doc MAP 逐项一致，共 32 键）
fn doc_path(key: &str) -> Option<PathBuf> {
    let rel = match key {
        "readme" => "README.md",
        "params" => "docs/参数说明.md",
        "aesthetic" => "docs/审美UI设计.md",
        "index" => "docs/说明索引.md",
        "module" => "docs/MODULE_MAP.md",
        "algorithm" => "docs/算法说明.md",
        "flow" => "docs/modules/业务流程与字体解密.md",
        "rose" => "docs/modules/rose-活体运动公式.md",
        "planning" => "docs/软件企划.md",
        "requirements" => "docs/需求分析.md",
        "terms" => "docs/用户条款.md",
        "privacy" => "docs/隐私与免责声明.md",
        "security" => "docs/安全审查报告.md",
        "features" => "docs/功能说明/00-功能总览.md",
        "featLogin" => "docs/功能说明/01-扫码登录.md",
        "featRemember" => "docs/功能说明/02-记住登录.md",
        "featCatalog" => "docs/功能说明/03-课程发现向导.md",
        "featExtract" => "docs/功能说明/04-批量提取.md",
        "featConfig" => "docs/功能说明/05-提取配置.md",
        "featDetect" => "docs/功能说明/06-反脚本侦测面板.md",
        "featParams" => "docs/功能说明/07-参数语义手册.md",
        "featRose" => "docs/功能说明/08-玫瑰图交互.md",
        "featReader" => "docs/功能说明/09-MD阅读器.md",
        "featTree" => "docs/功能说明/10-项目树.md",
        "featLogs" => "docs/功能说明/11-双日志.md",
        "featFont" => "docs/功能说明/12-字体解密与反馈.md",
        "featDetach" => "docs/功能说明/13-面板拖出与停靠.md",
        "featTheme" => "docs/功能说明/14-主题与多语言.md",
        "featTerms" => "docs/功能说明/15-首次使用条款.md",
        "featSecurity" => "docs/功能说明/16-安全与隐私.md",
        "featLinks" => "docs/功能说明/17-模块联动关系.md",
        "manual" => "docs/功能说明/18-实机操作手册.md",
        _ => return None,
    };
    for root in doc_roots() {
        let p = root.join(rel);
        if p.is_file() { return Some(p); }
    }
    None
}

fn doc_roots() -> Vec<PathBuf> {
    let mut roots = vec![PathBuf::from("assets/optional/docs"), PathBuf::from(".")];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.join("docs"));
            roots.push(dir.parent().map(|p| p.join("assets/optional/docs")).unwrap_or_default());
        }
    }
    roots.push(PathBuf::from("C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop"));
    roots
}
fn doc_root(path: &PathBuf) -> Option<PathBuf> {
    doc_roots().into_iter().find(|r| path.starts_with(r))
}

/// 探测可用的 Python 3（用于可选字体解密 decipher.py，与 JS 缓存映射互补）
pub fn python_status() -> String {
    for exe in ["python", "python3", "py"] {
        if let Ok(out) = std::process::Command::new(exe).args(["--version"]).output() {
            if out.status.success() {
                return String::from_utf8_lossy(&out.stdout).trim().to_string();
            }
        }
    }
    "optional (cache fallback enabled)".into()
}

/// 用系统默认浏览器打开外部链接（对应 Electron shell.openExternal，供 Python / Edge 下载入口使用）
pub fn open_external(url: &str) -> bool {
    #[cfg(windows)]
    let ok = std::process::Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn().map(|_| true).unwrap_or(false);
    #[cfg(target_os = "macos")]
    let ok = std::process::Command::new("open").arg(url).spawn().map(|_| true).unwrap_or(false);
    #[cfg(all(unix, not(target_os = "macos")))]
    let ok = std::process::Command::new("xdg-open").arg(url).spawn().map(|_| true).unwrap_or(false);
    ok
}

/// 程序目录（对应原版 main.js APP_DIR；MEOW_APP_DIR 仅供测试隔离）
pub fn app_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("MEOW_APP_DIR") {
        if !dir.is_empty() { return PathBuf::from(dir); }
    }
    std::env::current_exe().ok()
        .and_then(|p| p.parent().map(|x| x.to_path_buf()))
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_default())
}

/// 更新包目录（与原版 APP_DIR/updates 一致；目录不可写时回退 userData/updates）
pub fn update_dir() -> PathBuf {
    let local = app_dir().join("updates");
    if std::fs::create_dir_all(&local).is_ok() {
        local
    } else {
        let fallback = user_data_dir().join("updates");
        let _ = std::fs::create_dir_all(&fallback);
        fallback
    }
}

/// 用系统文件管理器打开目录（对应 Electron shell.openPath）
pub fn open_path(path: &std::path::Path) -> bool {
    #[cfg(windows)]
    let ok = std::process::Command::new("explorer")
        .arg(path).spawn().map(|_| true).unwrap_or(false);
    #[cfg(target_os = "macos")]
    let ok = std::process::Command::new("open").arg(path).spawn().map(|_| true).unwrap_or(false);
    #[cfg(all(unix, not(target_os = "macos")))]
    let ok = std::process::Command::new("xdg-open").arg(path).spawn().map(|_| true).unwrap_or(false);
    ok
}

/// 列出更新目录里的 .zip / .tar.gz 包，按修改时间倒序（与原版 update-info 一致）
fn update_packages(dir: &std::path::Path) -> Vec<Value> {
    let mut pkgs: Vec<Value> = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else { return pkgs; };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let lower = name.to_ascii_lowercase();
        if !(lower.ends_with(".zip") || lower.ends_with(".tar.gz") || lower.ends_with(".tgz")) { continue; }
        let meta = match e.metadata() { Ok(m) if m.is_file() => m, _ => continue };
        pkgs.push(json!({
            "name": name,
            "path": e.path(),
            "size": meta.len(),
            "mtime": meta.modified().ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as f64).unwrap_or(0.0),
        }));
    }
    pkgs.sort_by(|a, b| b["mtime"].as_f64().unwrap_or(0.0)
        .partial_cmp(&a["mtime"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    pkgs
}

/// 应用更新包：用系统 tar（Win10+ bsdtar）解压并覆盖程序目录，不删除用户数据（与原版 apply-update 一致）
fn apply_update_package(pkg: &std::path::Path) -> Result<Value, String> {
    if pkg.as_os_str().is_empty() || !pkg.is_file() {
        return Err(i18n::msg("msg.updateMissing", &[]));
    }
    let lower = pkg.to_string_lossy().to_ascii_lowercase();
    if !(lower.ends_with(".zip") || lower.ends_with(".tar.gz") || lower.ends_with(".tgz")) {
        return Err("仅支持 .zip / .tar.gz 更新包".into());
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default().as_millis();
    let tmp = std::env::temp_dir().join(format!("meow-update-{stamp}"));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let out = std::process::Command::new("tar")
        .args(["-xf", &pkg.to_string_lossy(), "-C", &tmp.to_string_lossy()])
        .output().map_err(|e| format!("解压失败: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() { format!("tar 退出码 {:?}", out.status.code()) } else { err });
    }
    let mut root = tmp.clone();
    if let Ok(entries) = std::fs::read_dir(&tmp) {
        let items: Vec<_> = entries.flatten().collect();
        if items.len() == 1 && items[0].path().is_dir() {
            let name = items[0].file_name().to_string_lossy().into_owned();
            if name == "app" || name == "resources" {
                root = items[0].path();
                if name == "resources" && root.join("app").is_dir() { root = root.join("app"); }
            }
        }
    }
    let target = app_dir();
    fn copy_dir(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
        std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
        for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            // 拒绝符号链接，避免恶意更新包把外部文件映射进程序目录
            let meta = entry.metadata().map_err(|e| e.to_string())?;
            if meta.file_type().is_symlink() { continue; }
            let d = dst.join(entry.file_name());
            if meta.is_dir() { copy_dir(&entry.path(), &d)?; }
            else if meta.is_file() { std::fs::copy(entry.path(), &d).map_err(|e| e.to_string())?; }
        }
        Ok(())
    }
    copy_dir(&root, &target)?;
    let _ = std::fs::remove_dir_all(&tmp);
    Ok(json!({"ok":true,"target":target,"message":i18n::t("update.done")}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn core_ipc_smoke() {
        // 隔离条款状态，避免受本机已签署记录影响
        std::env::set_var("MEOW_USER_DATA", std::env::temp_dir().join("meow-test-daemon-gate"));
        let st = std::sync::Arc::new(Mutex::new(DaemonState::new()));
        let r = dispatch(&st, &RpcRequest { method: "daemon-info".into(), params: json!({}), id: None }).await;
        assert!(r.ok);
        assert_eq!(r.data.as_ref().unwrap()["version"], meow_core::VERSION);
        let t = dispatch(&st, &RpcRequest { method: "terms-status".into(), params: json!({}), id: None }).await;
        assert!(t.ok);
        let e = dispatch(&st, &RpcRequest { method: "launch-edge".into(), params: json!({}), id: None }).await;
        assert!(!e.ok);
        assert_eq!(e.code.as_deref(), Some("TERMS_REQUIRED"));
    }

    #[test]
    fn update_packages_filters_and_sorts() {
        let dir = std::env::temp_dir().join("meow-test-update-pkgs");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.zip"), b"zip").unwrap();
        std::fs::write(dir.join("b.tar.gz"), b"tgz").unwrap();
        std::fs::write(dir.join("ignore.txt"), b"txt").unwrap();
        let pkgs = update_packages(&dir);
        assert_eq!(pkgs.len(), 2);
        assert!(pkgs.iter().all(|p| p["name"].as_str().unwrap().ends_with(".zip")
            || p["name"].as_str().unwrap().ends_with(".tar.gz")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_update_package_extracts_and_copies() {
        let base = std::env::temp_dir().join("meow-test-apply-update");
        let _ = std::fs::remove_dir_all(&base);
        let app = base.join("app");
        let pkg_dir = base.join("pkg");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::create_dir_all(&pkg_dir).unwrap();
        // 用系统 tar 生成 zip 包（与 apply-update 相同的解压链路）
        let src = pkg_dir.join("src");
        std::fs::create_dir_all(src.join("app")).unwrap();
        std::fs::write(src.join("app/meow.txt"), b"updated").unwrap();
        let pkg = pkg_dir.join("update.zip");
        let out = std::process::Command::new("tar")
            .args(["-cf", &pkg.to_string_lossy(), "-C", &src.to_string_lossy(), "app"])
            .output().unwrap();
        if !out.status.success() { return; } // 无系统 tar 时跳过（Windows 10+ 自带 bsdtar）
        std::env::set_var("MEOW_APP_DIR", &app);
        let r = apply_update_package(&pkg).unwrap();
        assert_eq!(r["ok"], true);
        assert_eq!(std::fs::read_to_string(app.join("meow.txt")).unwrap(), "updated");
        std::env::remove_var("MEOW_APP_DIR");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[tokio::test]
    async fn uninstall_handlers_match_original() {
        let base = std::env::temp_dir().join("meow-test-uninstall");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        std::env::set_var("MEOW_APP_DIR", &base);
        std::env::set_var("MEOW_USER_DATA", base.join("userdata"));
        let st = std::sync::Arc::new(Mutex::new(DaemonState::new()));
        let r = dispatch(&st, &RpcRequest { method: "open-uninstaller".into(), params: json!({}), id: None }).await;
        assert_eq!(r.data.as_ref().unwrap()["message"], "PORTABLE");
        assert_eq!(r.data.as_ref().unwrap()["ok"], false);
        let u = dispatch(&st, &RpcRequest { method: "update-info".into(), params: json!({}), id: None }).await;
        assert_eq!(u.data.as_ref().unwrap()["currentVersion"], meow_core::VERSION);
        assert!(u.data.as_ref().unwrap()["packages"].is_array());
        let c = dispatch(&st, &RpcRequest { method: "clear-app-data".into(), params: json!({}), id: None }).await;
        assert_eq!(c.data.as_ref().unwrap()["ok"], true);
        std::env::remove_var("MEOW_APP_DIR");
        std::env::remove_var("MEOW_USER_DATA");
        let _ = std::fs::remove_dir_all(&base);
    }
}
