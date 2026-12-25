//! 只读提取引擎：直接执行原版 pageLib.js，保证题目/选项/答案/完形填空解析零偏差。
use crate::browser::auth_file;
use crate::client::CdpClient;
use crate::frames::{
    collect_all_frames, frames_question_count, hunt_tabs_for_questions, page_result_from_value,
    pct_encode, permission_error_from_text, FrameHub,
};
use meow_core::config::Config;
use meow_core::delay_model::BudgetInjector;
use meow_core::job_control::JobControl;
use meow_core::markdown::result_to_markdown;
use meow_core::protocol::{ExtractedFile, PageResult};
use meow_core::terms::terms_gate;
use regex_lite::Regex;
use serde_json::{json, Value};
use std::time::Duration;

pub struct Extractor {
    pub cdp: CdpClient,
    pub config: Config,
    pub jobs: JobControl,
    pub terms_log: std::path::PathBuf,
    page_lib_ready: bool,
    /// qr_login_fetch 静默创建的后台登录标签 id（只回收自己建的标签，绝不动用户自己的标签）
    pub qr_tab_id: Option<String>,
}

impl Extractor {
    pub fn new(cdp: CdpClient, config: Config) -> Self {
        Self {
            cdp, config, jobs: JobControl::new(),
            terms_log: meow_core::terms::log_path(), page_lib_ready: false,
            qr_tab_id: None,
        }
    }

    /// 面板关闭 / 登录完成后回收 qr_login_fetch 自建的后台登录标签
    pub fn close_qr_tab(&mut self) -> bool {
        let Some(id) = self.qr_tab_id.take() else { return false };
        if id.is_empty() { return false; }
        let port = self.cdp.port;
        crate::browser::cdp_http("GET", "127.0.0.1", port, &format!("/json/close/{id}")).is_ok()
    }

    fn gate(&self) -> Result<(), String> {
        terms_gate(&self.terms_log).map_err(|_| {
            meow_core::i18n::msg("msg.termsRequired", &[])
        })
    }

    pub async fn ensure_page_lib(&mut self) -> Result<(), String> {
        if self.page_lib_ready { return Ok(()); }
        self.cdp.enable_page().await?;
        self.cdp.evaluate(meow_core::EMBEDDED_PAGE_LIB, false).await?;
        self.page_lib_ready = true;
        Ok(())
    }

    /// 执行原版 pageLib.collect()，返回与 core.js 完全同构的 JSON
    pub async fn collect_current(&mut self) -> Result<PageResult, String> {
        self.gate()?;
        self.ensure_page_lib().await?;
        let v = self.cdp.evaluate("window.__meowPageLib.collect()", false).await?;
        serde_json::from_value(v).map_err(|e| format!("page result parse: {e}"))
    }

    /// 检测登录状态（与 core.js checkStatus 逐项对齐）：
    /// 在 Edge 已打开的全部页面里优先挑选已登录的学习通页，避免后台登录页 / about:blank 挡住判断。
    /// 防误报要点：/json/list 的 url 是「正在导航的目标 URL」，文档可能还停留在 about:blank；
    /// 因此一切登录判定只认可页面内真实文档（location.href / readyState / 正文长度），
    /// 否则 Edge 启动后 i.chaoxing.com 跳转登录页的 8 秒过渡期会被历史 Cookie 兜底误判为已登录，
    /// 扫码面板随即误弹「扫码成功」并停止取码（表现为抓不到二维码、无法登录）。
    pub async fn check_status(&mut self) -> Result<Value, String> {
        let list = crate::browser::cdp_http_get("127.0.0.1", self.cdp.port, "/json/list")?;
        let tabs: Vec<Value> = serde_json::from_str(&list).unwrap_or_default();
        let pages: Vec<&Value> = tabs.iter()
            .filter(|t| t.get("type").and_then(|v| v.as_str()) == Some("page"))
            .collect();
        if pages.is_empty() {
            return Ok(json!({"loggedIn": false, "message": "Edge 中没有可用页面"}));
        }
        fn url_of<'a>(t: &&'a Value) -> &'a str { t.get("url").and_then(|v| v.as_str()).unwrap_or("") }
        let is_login = |u: &str| {
            let l = u.to_ascii_lowercase();
            u.contains("passport") || u.contains("fanyalogin") || l.contains("/login")
        };
        let is_chaoxing = |u: &str| u.contains("chaoxing") || u.contains("dowork")
            || u.contains("doHomeWorkNew") || u.contains("/work/") || u.contains("studentstudy");
        let target = pages.iter().copied()
            .find(|t| is_chaoxing(url_of(t)) && !is_login(url_of(t)))
            .or_else(|| pages.last().copied())
            .ok_or_else(|| "Edge 中没有可用页面".to_string())?;
        let ws = target.get("webSocketDebuggerUrl").and_then(|v| v.as_str())
            .ok_or_else(|| "目标页缺少 webSocketDebuggerUrl".to_string())?;
        let mut c = CdpClient::connect(ws, None).await?;
        // 轻量探测（4s 上限、不注入 pageLib）：二维码面板每秒轮询 status 时也毫秒级返回，
        // 不会长时间占用守护进程状态锁而拖慢 qr-login-fetch。
        let mut v = c.evaluate_timeout(
            r#"(() => {
                const href = location.href || '';
                const title = document.title || '';
                const body = document.body;
                const textLen = body && body.innerText ? body.innerText.trim().length : 0;
                const hit = !!document.querySelector('.space-header, .header, [class*=user], [class*=avatar], #ulTopNav');
                const http = href.indexOf('http') === 0;
                const loc = ((location.hostname || '') + (location.pathname || '')).toLowerCase();
                const cxHost = /chaoxing|fanyalogin|xueyinonline|dowork/.test(loc)
                    || /\/work\/|studentstudy|dohomeworknew/.test(loc);
                const notLogin = !/passport|fanyalogin|\/login/i.test(href);
                return {
                    url: href, title,
                    ready: document.readyState,
                    textLen, hit,
                    loggedIn: http && cxHost && notLogin && hit,
                };
            })()"#, false, 4000).await?;
        // 以页面内真实文档地址为准（不使用 /json/list 里尚未提交导航的乐观 URL）
        let eval_url = v.get("url").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let title = v.get("title").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let title_is_login = title.contains("登录") || title.to_ascii_lowercase().contains("login");
        let ready = v.get("ready").and_then(|x| x.as_str()).unwrap_or("loading").to_string();
        let text_len = v.get("textLen").and_then(|x| x.as_u64()).unwrap_or(0);
        let dom_hit = v.get("loggedIn").and_then(|x| x.as_bool()) == Some(true);
        // 文档已真正加载出正文（排除 about:blank / 导航尚未提交 / 登录页骨架）
        let loaded = eval_url.starts_with("http") && ready != "loading" && text_len >= 20;
        let on_cx_loaded = loaded && is_chaoxing(&eval_url) && !is_login(&eval_url) && !title_is_login;
        // Cookie 兜底仅在「已加载完成的学习通非登录页」上生效，
        // 避免启动过渡期空白文档或 passport 登录页残留 UID/_uid/vc3 导致未登录却提示已登录。
        if !dom_hit && on_cx_loaded {
            let cookies = c.get_cookies().await.unwrap_or_default();
            let auth = cookies.iter().any(|co| {
                let name = co.get("name").and_then(|x| x.as_str()).unwrap_or("");
                let domain = co.get("domain").and_then(|x| x.as_str()).unwrap_or("");
                matches!(name, "UID" | "_uid" | "vc3")
                    && (domain == "chaoxing.com" || domain.ends_with(".chaoxing.com"))
            });
            if auth {
                v["loggedIn"] = json!(true);
                v["byCookie"] = json!(true);
            }
        }
        if v.get("loggedIn").and_then(|x| x.as_bool()) != Some(true) {
            v["loggedIn"] = json!(false);
        }
        // 页面元数据（页面类型 / 模板 / 题量）仅在学习通业务页按需注入 pageLib；
        // 登录页 / 过渡页跳过注入，保持 status 轮询轻量。
        v["pageType"] = json!("");
        v["template"] = json!("");
        v["questionCount"] = json!(0);
        v["iframeQuestionCount"] = json!(0);
        if on_cx_loaded {
            if c.evaluate_timeout(meow_core::EMBEDDED_PAGE_LIB, false, 6000).await.is_ok() {
                if let Ok(meta) = c.evaluate_timeout(
                    r#"(() => {
                        const h = window.__meowPageLib || {};
                        return {
                            pageType: typeof h.detectPageType === 'function' ? h.detectPageType() : '',
                            template: typeof h.template === 'function' ? h.template() : '',
                            questionCount: typeof h.questionNodes === 'function' ? h.questionNodes().length : 0,
                        };
                    })()"#, false, 4000).await {
                    if let Some(o) = meta.as_object() {
                        for (k, val) in o { v[k] = val.clone(); }
                    }
                }
            }
        }
        if v.get("loggedIn").and_then(|x| x.as_bool()) == Some(true) {
            if let Ok(cookies) = c.get_cookies().await { let _ = self.save_auth(&cookies); }
        } else if v.get("message").is_none() {
            v["message"] = if is_login(&eval_url) || title_is_login {
                json!("Edge 仍停留在登录页，请先扫码登录并进入学习通主界面")
            } else if !loaded {
                json!("学习通页面尚未加载完成，请稍候重试")
            } else {
                json!("尚未检测到学习通已登录页面")
            };
        }
        Ok(v)
    }

    /// 抓取扫码登录二维码（与原版 qr-login.js 同构，字段 dataUrl/uuid/src/expired/tip）
    /// 复用已打开的登录页或独立后台标签页，绝不挤占用户当前页面。
    /// 关键：等待二维码就绪改为 Rust 侧轮询轻量 evaluate（非 awaitPromise）——
    /// 页面导航/刷新销毁执行上下文时不会让 CDP 调用悬挂，且每次调用都有超时。
    /// 静默策略：自建的登录标签后台打开（不 bringToFront / 不抢焦点），面板关闭时由 close_qr_tab 回收。
    pub async fn qr_login_fetch(&mut self, force_refresh: bool) -> Result<Value, String> {
        self.gate()?;
        let port = self.cdp.port;
        let is_login = |u: &str| {
            let l = u.to_ascii_lowercase();
            u.contains("passport") || u.contains("fanyalogin") || l.contains("/login")
        };
        let list = crate::browser::cdp_http_get("127.0.0.1", port, "/json/list")?;
        let tabs: Vec<Value> = serde_json::from_str(&list).map_err(|e| e.to_string())?;
        let is_page = |t: &&Value| t.get("type").and_then(|v| v.as_str()) == Some("page");
        let tab_url = |t: &Value| t.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let tab_id = |t: &Value| t.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();

        // 1) 优先复用自己上次创建且仍存活的登录标签（同一张码所在页面必须持续存活到扫码完成）
        let mut target: Option<Value> = None;
        if let Some(id) = self.qr_tab_id.clone() {
            target = tabs.iter().find(|t| is_page(t) && tab_id(t) == id && is_login(&tab_url(t))).cloned();
            if target.is_none() { self.qr_tab_id = None; }
        }
        // 2) 复用 Edge 里已有的登录页（用户自己开的 / Edge 启动页跳转过来的）
        if target.is_none() {
            let login_tabs: Vec<&Value> = tabs.iter().filter(|t| is_page(t) && is_login(&tab_url(t))).collect();
            if login_tabs.len() > 1 {
                // 多个登录标签时优先挑已渲染出 #quickCode 的那个（避免卡在别的标签的慢加载上）
                for t in login_tabs.iter().take(4) {
                    if let Some(ws) = t.get("webSocketDebuggerUrl").and_then(|v| v.as_str()) {
                        if let Ok(mut c0) = CdpClient::connect(ws, None).await {
                            if let Ok(v0) = c0.evaluate_timeout("!!document.getElementById('quickCode')", false, 1200).await {
                                if v0.as_bool() == Some(true) { target = Some((*t).clone()); break; }
                            }
                        }
                    }
                }
            }
            if target.is_none() { target = login_tabs.first().map(|t| (*t).clone()); }
        }
        // 3) 没有登录页：静默新建后台登录标签（PUT /json/new?<url>），保持存活直到扫码完成/面板关闭
        let mut created = false;
        if target.is_none() {
            if let Ok(raw) = crate::browser::cdp_http("PUT", "127.0.0.1", port,
                "/json/new?https%3A%2F%2Fpassport2.chaoxing.com%2Flogin")
            {
                if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                    if v.get("webSocketDebuggerUrl").and_then(|x| x.as_str()).is_some() {
                        self.qr_tab_id = Some(tab_id(&v)).filter(|s| !s.is_empty());
                        target = Some(v); created = true;
                    }
                }
            }
        }
        let target = target.ok_or_else(|| "无法打开扫码登录页（Edge 未就绪）".to_string())?;
        let target_url = tab_url(&target);
        let ws = target.get("webSocketDebuggerUrl").and_then(|v| v.as_str())
            .ok_or_else(|| "目标页缺少 webSocketDebuggerUrl".to_string())?;
        let mut c = CdpClient::connect(ws, None).await?;
        let _ = c.call_timeout("Page.enable", json!({}), 3000).await;
        // 复用的已有登录页若停在非登录地址（极少见），重新导航到登录页；自建标签创建时已带 URL
        if !created && !is_login(&target_url) {
            let _ = c.call_timeout("Page.navigate", json!({"url": "https://passport2.chaoxing.com/login"}), 5000).await;
        }

        const LOGIN_URL_RE: &str = r#"/passport|fanyalogin|\/login/i"#;
        let read_state = format!(r#"(() => {{
            const img = document.getElementById('quickCode');
            const mask = document.querySelector('.ewmDisable');
            let expired = false;
            if (mask) {{
                const cs = getComputedStyle(mask), r = mask.getBoundingClientRect();
                expired = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
            }}
            const tipEl = document.getElementById('quickCodeMsg');
            const href = location.href || '';
            const onChaoxing = /chaoxing|fanyalogin|xueyinonline/i.test(location.hostname + location.pathname);
            const contentReady = document.readyState !== 'loading' && !!document.body
                && (document.body.innerText || '').trim().length > 0;
            return {{
                url: href,
                src: img && img.src ? img.src : null,
                expired,
                tip: tipEl && tipEl.innerText ? tipEl.innerText.trim() : '',
                loggedIn: href.indexOf('http') === 0 && onChaoxing && !{LOGIN_URL_RE}.test(href) && contentReady,
            }};
        }})()"#);

        // Rust 侧轮询：每次都是独立的同步 evaluate，页面正在跳转/销毁上下文时只是本次失败，下一轮继续
        let mut st = Value::Null;
        let deadline = tokio::time::Instant::now() + Duration::from_millis(15000);
        loop {
            if let Ok(v) = c.evaluate_timeout(&read_state, false, 2500).await {
                if v.is_object() { st = v; }
                let src_ok = st.get("src").and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
                let logged = st.get("loggedIn").and_then(|x| x.as_bool()) == Some(true);
                if src_ok || logged { break; }
            }
            if tokio::time::Instant::now() >= deadline { break; }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }

        let uuid_of = |s: &str| s.split("uuid=").nth(1).and_then(|x| x.split('&').next()).unwrap_or("").to_string();
        let mut src = st.get("src").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let logged_in = st.get("loggedIn").and_then(|x| x.as_bool()) == Some(true);
        if src.is_empty() {
            return Ok(json!({
                "ok": false, "url": st.get("url"), "loggedIn": logged_in,
                "error": if logged_in { "当前已登录，无需扫码" } else { "登录页尚未加载出二维码，请稍候重试" },
            }));
        }
        let mut uuid = uuid_of(&src);
        let mut expired = st.get("expired").and_then(|x| x.as_bool()).unwrap_or(false);

        // 二维码过期或用户主动换一张：只调页面自带的刷新函数，轮询等待 uuid 真正变化
        if expired || force_refresh {
            let old_uuid = uuid.clone();
            let _ = c.evaluate_timeout(
                "try{if(typeof window.refrushEwm==='function')window.refrushEwm();}catch(e){}", false, 2500).await;
            let refresh_deadline = tokio::time::Instant::now() + Duration::from_millis(6000);
            loop {
                tokio::time::sleep(Duration::from_millis(350)).await;
                if let Ok(v) = c.evaluate_timeout(&read_state, false, 2500).await {
                    if v.is_object() { st = v; }
                }
                let cur = st.get("src").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if !cur.is_empty() {
                    let u = uuid_of(&cur);
                    // 强制刷新：等到 uuid 变化（或在 6s 内接受页面当前有效码）
                    if !force_refresh || u != old_uuid || tokio::time::Instant::now() >= refresh_deadline {
                        src = cur; uuid = u; break;
                    }
                }
                if tokio::time::Instant::now() >= refresh_deadline { break; }
            }
            expired = st.get("expired").and_then(|x| x.as_bool()).unwrap_or(false);
            if src.is_empty() {
                return Ok(json!({ "ok": false, "error": "刷新后二维码未出现", "url": st.get("url") }));
            }
        }

        // 取图：等图片真正解码 → fetch（带重试）→ 同源 canvas 兜底；
        // 返回图片当前 src 与 dataUrl，保证 uuid 与实际图像一致（页面自行换码时也不会错位）
        let fetch_img = r#"(async () => {
            const img = document.getElementById('quickCode');
            if (!img || !img.src) return null;
            for (let i = 0; i < 25; i++) {
                if (img.complete && img.naturalWidth > 0) break;
                await new Promise(r => setTimeout(r, 100));
            }
            const src = img.src;
            const toDataUrl = (blob) => new Promise((resolve) => {
                const fr = new FileReader();
                fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : null);
                fr.onerror = () => resolve(null);
                fr.readAsDataURL(blob);
            });
            for (let k = 0; k < 3; k++) {
                try {
                    const resp = await fetch(src, { cache: 'no-store', credentials: 'include' });
                    if (resp.ok) {
                        const blob = await resp.blob();
                        if (blob && blob.size > 60) {
                            const d = await toDataUrl(blob);
                            if (d && d.indexOf('data:image/') === 0) return { d: d, s: src };
                        }
                    }
                } catch (_) {}
                await new Promise(r => setTimeout(r, 250));
            }
            try {
                if (img.complete && img.naturalWidth > 0) {
                    const cv = document.createElement('canvas');
                    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
                    cv.getContext('2d').drawImage(img, 0, 0);
                    const d2 = cv.toDataURL('image/jpeg', 0.95);
                    if (d2 && d2.indexOf('data:image/') === 0) return { d: d2, s: src };
                }
            } catch (_) {}
            return null;
        })()"#;
        let mut data_url = String::new();
        let mut final_src = src.clone();
        for attempt in 0..2 {
            if attempt > 0 { tokio::time::sleep(Duration::from_millis(300)).await; }
            if let Ok(Value::Object(o)) = c.evaluate_timeout(fetch_img, true, 9000).await {
                let d = o.get("d").and_then(|x| x.as_str()).unwrap_or("");
                let s = o.get("s").and_then(|x| x.as_str()).unwrap_or("");
                if d.starts_with("data:image/") {
                    data_url = d.to_string();
                    if !s.is_empty() { final_src = s.to_string(); }
                    break;
                }
            }
        }
        if data_url.is_empty() {
            return Ok(json!({ "ok": false, "error": "二维码图片读取失败", "url": st.get("url") }));
        }
        if final_src != src { src = final_src; uuid = uuid_of(&src); }
        Ok(json!({
            "ok": true, "dataUrl": data_url, "uuid": uuid, "src": src,
            "url": st.get("url"), "expired": expired,
            "tip": st.get("tip").cloned().unwrap_or(json!("")), "loggedIn": false,
        }))
    }

    /// 保存 / 恢复 Cookie 登录态（迁移旧版 .cx-auth.json）
    pub fn save_auth(&self, cookies: &[Value]) -> Result<String, String> {
        let p = auth_file();
        if let Some(dir) = p.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
        let payload = json!({ "cookies": cookies, "version": meow_core::VERSION });
        std::fs::write(&p, serde_json::to_string_pretty(&payload).unwrap()).map_err(|e| e.to_string())?;
        Ok(p.to_string_lossy().into_owned())
    }
    pub fn restore_auth_data(&self) -> Option<Value> {
        std::fs::read_to_string(auth_file()).ok().and_then(|s| serde_json::from_str(&s).ok())
    }
    pub async fn restore_cookies(&mut self) -> Result<usize, String> {
        let Some(data) = self.restore_auth_data() else { return Ok(0); };
        let cookies = data.get("cookies").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let n = cookies.len();
        if n > 0 {
            // 通过浏览器级 CDP 会话写入 Cookie：不依赖具体页面渲染进程（页面加载/切换进程时不会卡住），
            // 并且走无延宕客户端——恢复登录态是基础设施操作，不占用拟人延宕预算。
            let port = self.cdp.port;
            let ver = crate::browser::cdp_http_get("127.0.0.1", port, "/json/version")?;
            let v: Value = serde_json::from_str(&ver).map_err(|e| e.to_string())?;
            let ws = v.get("webSocketDebuggerUrl").and_then(|x| x.as_str())
                .ok_or_else(|| "浏览器缺少 webSocketDebuggerUrl".to_string())?;
            let mut browser = CdpClient::connect(ws, None).await?;
            browser.call_timeout("Storage.setCookies", json!({ "cookies": cookies }), 6000).await?;
        }
        Ok(n)
    }

    /// 单页提取（保留旧入口：后台标签页完整提取）
    pub async fn extract_url(&mut self, url: &str, wait_ms: u64, kind: &str,
                             only_answers: bool, on_progress: &mut (dyn FnMut(u64, u64) + Send)) -> Result<ExtractedFile, String> {
        self.gate()?;
        let f = extract_one_tab(self.cdp.port, &self.config, &self.jobs, url, wait_ms, kind, kind, only_answers, true).await?;
        on_progress(1, 1);
        Ok(f)
    }

    pub async fn extract_batch(&mut self, urls: &[String], wait_ms: u64, kind: &str,
                               only_answers: bool, on_progress: &mut (dyn FnMut(u64, u64) + Send)) -> Result<Vec<ExtractedFile>, String> {
        self.gate()?;
        self.jobs.begin("extract", urls.len() as u64);
        let mut out = Vec::new();
        for (i, url) in urls.iter().enumerate() {
            if self.jobs.is_stopped() { break; }
            match self.extract_url(url, wait_ms, kind, only_answers, on_progress).await {
                Ok(f) => out.push(f),
                Err(e) => { on_progress(i as u64 + 1, urls.len() as u64); eprintln!("extract {url}: {e}"); }
            }
        }
        self.jobs.finish();
        Ok(out)
    }

    /// 扫描当前页面及 iframe 内嵌的含题链接（core.js scanEmbeddedPayloads 的 Rust 侧入口）
    pub async fn scan_embedded_payloads(&mut self) -> Result<Vec<String>, String> {
        self.gate()?;
        self.ensure_page_lib().await?;
        let expr = r#"(function(){
          const re = /https?:\/\/[^\s"'<>]+/g;
          const urls = new Set();
          const scan = (doc) => {
            (doc.querySelectorAll('a[href],iframe[src]')||[]).forEach(el => {
              const u = el.href || el.src || '';
              if (u.startsWith('http')) urls.add(u);
            });
          };
          scan(document);
          document.querySelectorAll('iframe').forEach(f => {
            try { if (f.contentDocument) scan(f.contentDocument); } catch(e) {}
          });
          return [...urls].filter(u => /studentstudy|mycourse\/stu|dowork|doHomeWork|doHomework|\/work\/|exam-ans|exam\/|tiku|zujuan|question|practice|quiz|\/test\/|answerDetail|selectWorkQuestion/.test(u));
        })()"#;
        let v = self.cdp.evaluate(expr, false).await?;
        Ok(serde_json::from_value(v).unwrap_or_default())
    }
}

/// 单页提取（后台标签页）：对应原版 core.js extractOne + Markdown 导出。
/// 新建后台标签静默打开 URL（不抢占用户当前页面、不跳出 Edge 窗口），
/// 遍历全部 frame 收集题目并自动切换含题 tab，完成后关闭标签。
pub async fn extract_one_tab(port: u16, config: &Config, jobs: &JobControl, url: &str, wait_ms: u64,
                             _mode: &str, kind: &str, only_answers: bool, _accept_dialog: bool) -> Result<ExtractedFile, String> {
    if jobs.is_stopped() { return Err("已统一停止".into()); }
    let raw = crate::browser::cdp_http("PUT", "127.0.0.1", port, &format!("/json/new?{}", pct_encode(url)))?;
    let target: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let target_id = target.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let ws = target.get("webSocketDebuggerUrl").and_then(|v| v.as_str())
        .ok_or_else(|| "无法创建后台提取标签页（Edge 未就绪）".to_string())?.to_string();

    let result: Result<Value, String> = async {
        let dc = &config.cdp_delay;
        let injector = BudgetInjector::new(&dc.role, dc.seed, wait_ms.max(3000) as f64, dc.expected_ops, dc.enabled);
        let c = CdpClient::connect(&ws, Some(injector)).await?;
        let mut hub = FrameHub::new(c);
        let _ = hub.cdp.call_timeout("Page.enable", json!({}), 4000).await;

        // 等待主文档加载（相当于 goto waitUntil domcontentloaded，上限 45s）
        let load_deadline = tokio::time::Instant::now() + Duration::from_millis(45_000);
        loop {
            if jobs.is_stopped() { return Err("已统一停止".into()); }
            if let Ok(v) = hub.eval_main("({href: location.href || '', ready: document.readyState || ''})", false, 3000).await {
                let h = v.get("href").and_then(|x| x.as_str()).unwrap_or("");
                let r = v.get("ready").and_then(|x| x.as_str()).unwrap_or("");
                if h.starts_with("http") && r != "loading" { break; }
            }
            if tokio::time::Instant::now() >= load_deadline { break; }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }

        // 学习通 3003 拦截页：刷新一次（相当于「重新进入课程」）再读
        let text0 = hub.eval_main("(() => (document.body && document.body.innerText || '').slice(0, 800))()", false, 4000).await
            .ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        if permission_error_from_text(&text0).is_some() {
            let _ = hub.cdp.call_timeout("Page.reload", json!({}), 5000).await;
            let _ = crate::frames::sleep_checked(1200, jobs).await;
        }

        // 等待题目出现：学习通章节页题目常在最内层 iframe（studentstudy → knowledge/cards →
        // ananas/modules/work → selectWorkQuestionYiPiYue），要逐层加载数秒。
        // 软等待 waitMs（至少 3s）；若页面含 iframe 可能仍在加载题目，则延长到 hard（最多 13s）。
        let start = tokio::time::Instant::now();
        let soft = wait_ms.max(3000);
        let hard = wait_ms.max(13000).min(25000);
        let work_re = Regex::new("(?i)work|exam|question|yipi|quiz|tiku|zujuan|dowork").unwrap();
        loop {
            if jobs.is_stopped() { return Err("已统一停止".into()); }
            if frames_question_count(&mut hub).await > 0 { break; }
            let elapsed = start.elapsed().as_millis() as u64;
            if elapsed >= hard { break; }
            if elapsed >= soft {
                // 只有页面里确实存在作业/考试/题库类 iframe（可能还在逐层加载题目）才延长等待，
                // 纯视频/文档/阅读页到软等待即收尾，避免每页多等好几秒
                let frames = hub.frames().await;
                let has_work = frames.iter().any(|f| f.url != "about:blank" && work_re.is_match(&f.url));
                if !has_work { break; }
            }
            let _ = crate::frames::sleep_checked(600, jobs).await;
        }
        // 已出现题目时稍等片刻，让同页其它 iframe 的题目一起加载完
        let _ = crate::frames::sleep_checked(500, jobs).await;

        // 章节页停在「单元小结」等默认 tab 时，按优先级自动切换含题 tab（知识点模式例外）
        let mut switched = false;
        let cur = hub.eval_main("location.href || ''", false, 3000).await.ok()
            .and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        let cur_url = if cur.is_empty() { url.to_string() } else { cur };
        let hunt_re = Regex::new("(?i)studentstudy|mycourse|course|chapter|dowork|doHomeWork|/work/|exam|tiku|zujuan|question|practice|quiz|interaction|active|cards").unwrap();
        // 页面确实没有直接可见的题目时（例如题目藏在「章节测验 / 单元小结」等 tab 的 iframe 中），
        // 自动按优先级切换含题 tab。此前已等到所有作业/考试 iframe 加载完，knowledge 模式也可安全兜底。
        if frames_question_count(&mut hub).await == 0 && hunt_re.is_match(&cur_url) {
            switched = hunt_tabs_for_questions(&mut hub, wait_ms.max(2500)).await;
            if switched {
                let d2 = tokio::time::Instant::now() + Duration::from_millis(wait_ms.max(3000).min(6000));
                while tokio::time::Instant::now() < d2 {
                    if frames_question_count(&mut hub).await > 0 { break; }
                    let _ = crate::frames::sleep_checked(700, jobs).await;
                }
            }
        }

        let mut data = collect_all_frames(&mut hub, true).await;
        let data_url = data.get("url").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let login_re = Regex::new("(?i)passport|fanyalogin|/login").unwrap();
        if login_re.is_match(&data_url) {
            return Err("登录态已失效（页面跳到登录页），请在 Edge 重新登录并点「记住登录」后重试".into());
        }
        if switched { data["tabSwitched"] = json!(true); }
        data["delayModel"] = hub.cdp.delay_summary();
        Ok(data)
    }.await;

    // 无论成功失败都关闭自建的后台标签，绝不影响用户自己的标签
    if !target_id.is_empty() {
        let _ = crate::browser::cdp_http("GET", "127.0.0.1", port, &format!("/json/close/{target_id}"));
    }
    let data = result?;
    let pr = page_result_from_value(&data);
    let content = result_to_markdown(&pr, only_answers);
    Ok(ExtractedFile {
        name: if pr.title.is_empty() { pr.url.clone() } else { pr.title.clone() },
        kind: if kind.is_empty() { "课程例题".into() } else { kind.into() },
        content,
        source_url: Some(pr.url),
        raw: Some(data),
    })
}
