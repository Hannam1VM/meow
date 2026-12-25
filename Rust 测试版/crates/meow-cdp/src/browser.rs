//! 系统浏览器发现与静默启动（与 v1.1.4-alpha main.js ensureEdge 完全对齐）。
//! 固定 9222 CDP 端口：优先复用已运行且带调试端口的 Edge，避免重复启动与端口不一致。
//! 不捆绑 Chromium，安装体积从 ~211MB 降至 ~10MB。
use meow_core::platform::{find_browser, user_data_dir};
use serde_json::Value;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// 与原版 main.js / core.js / modules 保持一致；同时支持 CX_CDP 环境变量覆盖
pub const DEFAULT_CDP_PORT: u16 = 9222;

pub fn cdp_port() -> u16 {
    std::env::var("CX_CDP")
        .ok()
        .and_then(|s| s.rsplit(':').next().and_then(|p| p.parse().ok()))
        .unwrap_or(DEFAULT_CDP_PORT)
}

pub struct BrowserHandle {
    /// None 表示复用已存在的 Edge（Drop 时绝不误杀）
    pub child: Option<Child>,
    pub port: u16,
    pub executable: PathBuf,
    pub profile_dir: PathBuf,
    pub visible: bool,
    pub already: bool,
}

/// 极简本机 HTTP 请求（/json/version、/json/list、/json/new，避免引入 HTTP 客户端依赖）
/// 关键：Edge/Chrome 的 CDP HTTP 端点不会立即关闭连接，必须按 Content-Length 精确读取，
/// 不能用 read_to_string 等 EOF，否则 10060 超时并把已收到的响应丢掉。
pub fn cdp_http(method: &str, host: &str, port: u16, path: &str) -> Result<String, String> {
    // Windows 上连接未监听的本地回环端口默认要重试约 2 秒才返回拒绝；
    // 400ms 连接超时让「Edge 尚未启动」的探测快速失败，避免启动时状态/环境接口排队卡顿。
    let addr: std::net::SocketAddr = format!("{host}:{port}").parse().map_err(|e| format!("bad cdp addr: {e}"))?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(400)).map_err(|e| e.to_string())?;
    stream.set_read_timeout(Some(Duration::from_millis(2000))).ok();
    stream.set_write_timeout(Some(Duration::from_millis(2000))).ok();
    let req = format!("{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    let mut buf = [0_u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 { return Err("empty HTTP response".into()); }
        raw.extend_from_slice(&buf[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") { break pos + 4; }
        if raw.len() > 64 * 1024 { return Err("HTTP header too large".into()); }
    };
    let header = String::from_utf8_lossy(&raw[..header_end]).to_string();
    let content_len = header.lines().find_map(|line| {
        let (k, v) = line.split_once(':')?;
        if k.eq_ignore_ascii_case("content-length") { v.trim().parse::<usize>().ok() } else { None }
    });
    let mut body = raw[header_end..].to_vec();
    if let Some(len) = content_len {
        while body.len() < len {
            let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 { break; }
            body.extend_from_slice(&buf[..n]);
        }
        body.truncate(len);
    }
    String::from_utf8(body).map_err(|e| e.to_string())
}

pub fn cdp_http_get(host: &str, port: u16, path: &str) -> Result<String, String> {
    cdp_http("GET", host, port, path)
}

pub fn port_ready(port: u16) -> Option<Value> {
    let body = cdp_http_get("127.0.0.1", port, "/json/version").ok()?;
    serde_json::from_str(&body).ok()
}

/// 等待 /json/list 出现学习通页面（对应 main.js waitForEdgePage）
pub fn wait_for_chaoxing_page(port: u16, timeout_ms: u64) -> bool {
    let end = Instant::now() + Duration::from_millis(timeout_ms);
    while Instant::now() < end {
        if let Ok(body) = cdp_http_get("127.0.0.1", port, "/json/list") {
            if let Ok(list) = serde_json::from_str::<Vec<Value>>(&body) {
                if list.iter().any(|p| {
                    p.get("type").and_then(|v| v.as_str()) == Some("page")
                        && p.get("url").and_then(|v| v.as_str()).unwrap_or("").contains("chaoxing.com")
                }) {
                    return true;
                }
            }
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    false
}

fn edge_profile_base() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(|v| PathBuf::from(v).join("cx-edge-profile"))
        .unwrap_or_else(|| user_data_dir().join("cx-edge-profile"))
}

/// 用户条款闸门通过后才允许调用；优先级：已运行 9222 → 主 profile → 备用静默 profile
pub fn launch_browser(explicit_path: Option<&str>, visible: bool, port: Option<u16>) -> Result<BrowserHandle, String> {
    let port = port.unwrap_or_else(cdp_port);
    let exe = find_browser(explicit_path)
        .ok_or_else(|| meow_core::i18n::msg("msg.edgeNotFound", &[]))?;

    // 与 main.js ensureEdge 一致：已有调试端口直接复用，绝不另起实例；
    // 若复用实例中没有学习通页面，补开一个后台标签导航到 i.chaoxing.com（避免停在空白页误判登录）
    if port_ready(port).is_some() {
        if let Ok(body) = cdp_http_get("127.0.0.1", port, "/json/list") {
            if let Ok(tabs) = serde_json::from_str::<Vec<Value>>(&body) {
                let has_chaoxing = tabs.iter().any(|t| {
                    t.get("type").and_then(|v| v.as_str()) == Some("page")
                        && t.get("url").and_then(|v| v.as_str()).unwrap_or("").contains("chaoxing.com")
                });
                if !has_chaoxing {
                    let _ = cdp_http("PUT", "127.0.0.1", port,
                        "/json/new?https%3A%2F%2Fi.chaoxing.com");
                }
            }
        }
        return Ok(BrowserHandle {
            child: None, port, executable: exe,
            profile_dir: edge_profile_base(), visible, already: true,
        });
    }

    let base = edge_profile_base();
    let candidates: Vec<PathBuf> = if visible {
        vec![base.clone()]
    } else {
        vec![base.clone(), PathBuf::from(format!("{}-silent", base.display()))]
    };
    let mut errors = Vec::new();
    for profile in candidates {
        match try_launch(&exe, &profile, visible, port) {
            Ok(h) => return Ok(h),
            Err(e) => errors.push(e),
        }
    }
    Err(format!("{}\n{}", meow_core::i18n::msg("msg.edgeNoPort", &[]), errors.join(" | ")))
}

fn try_launch(exe: &Path, profile: &Path, visible: bool, port: u16) -> Result<BrowserHandle, String> {
    std::fs::create_dir_all(profile).map_err(|e| format!("profile create failed: {e}"))?;
    let mut cmd = Command::new(exe);
    cmd.arg(format!("--remote-debugging-port={port}"))
        .arg("--remote-allow-origins=*")
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg("--no-first-run")
        .arg("--no-default-browser-check")
        .arg("--disable-features=msEdgeFirstRunExperience");
    if !visible {
        cmd.arg("--headless=new").arg("--disable-gpu");
    }
    cmd.arg("https://i.chaoxing.com");
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW：关闭软件不影响 Edge，与原版 spawn detached 一致
        cmd.creation_flags(0x00000008 | 0x00000200 | 0x08000000);
    }
    let child = cmd.spawn().map_err(|e| format!("spawn failed: {e}"))?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(10) {
        if port_ready(port).is_some() {
            wait_for_chaoxing_page(port, 8000);
            return Ok(BrowserHandle {
                child: Some(child), port, executable: exe.to_path_buf(),
                profile_dir: profile.to_path_buf(), visible, already: false,
            });
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    let mut child = child;
    let _ = child.kill();
    Err(format!("port {port} not ready within 10s (profile: {})", profile.display()))
}

impl Drop for BrowserHandle {
    fn drop(&mut self) {
        if self.already { return; }
        if let Some(c) = self.child.as_mut() { let _ = c.kill(); }
    }
}

/// 详细诊断信息，供 env-info / 设置页展示
pub fn diagnostic(explicit_path: Option<&str>) -> Value {
    let port = cdp_port();
    let version = port_ready(port);
    let list = cdp_http_get("127.0.0.1", port, "/json/list")
        .ok().and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok()).unwrap_or_default();
    serde_json::json!({
        "port": port,
        "cdpReady": version.is_some(),
        "browser": version.as_ref().and_then(|v| v.get("Browser")).and_then(|v| v.as_str()),
        "pages": list.iter().filter(|p| p.get("type").and_then(|v| v.as_str()) == Some("page"))
            .map(|p| p.get("url").and_then(|v| v.as_str()).unwrap_or("")).collect::<Vec<_>>(),
        "executable": find_browser(explicit_path),
        "profile": edge_profile_base(),
    })
}

/// 登录态文件路径：userData/.cx-auth.json（绝不写程序目录/asar）
pub fn auth_file() -> PathBuf { user_data_dir().join(".cx-auth.json") }

/// 旧版程序目录 .cx-auth.json 自动迁移，避免重复扫码
pub fn migrate_legacy_auth(extra: &[PathBuf]) -> (bool, usize) {
    let target = auth_file();
    if let Ok(s) = std::fs::read_to_string(&target) {
        if s.len() > 2 { return (false, serde_json::from_str::<Value>(&s).ok()
            .and_then(|v| v.get("cookies").and_then(|c| c.as_array()).map(|a| a.len())).unwrap_or(0)); }
    }
    let mut candidates = extra.to_vec();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() { candidates.push(dir.join(".cx-auth.json")); }
    }
    if let Ok(cwd) = std::env::current_dir() { candidates.push(cwd.join(".cx-auth.json")); }
    // 原版 Electron 工程的登录态文件（同机迁移）
    candidates.push(PathBuf::from("C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop/.cx-auth.json"));
    for src in candidates {
        if let Ok(raw) = std::fs::read_to_string(&src) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if let Some(cookies) = v.get("cookies").and_then(|c| c.as_array()) {
                    if let Some(p) = target.parent() { let _ = std::fs::create_dir_all(p); }
                    if std::fs::write(&target, &raw).is_ok() { return (true, cookies.len()); }
                }
            }
        }
    }
    (false, 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn auth_file_in_user_data() {
        assert!(auth_file().to_string_lossy().contains("meow"));
        assert!(auth_file().file_name().unwrap().to_string_lossy().contains(".cx-auth.json"));
    }
    #[test]
    fn port_ready_fails_fast_when_closed() {
        assert!(port_ready(1).is_none());
    }
    #[test]
    fn default_port_is_9222() {
        assert_eq!(DEFAULT_CDP_PORT, 9222);
    }
}
