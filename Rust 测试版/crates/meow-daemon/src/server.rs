//! 极简 HTTP/1.1 + SSE 服务（零 hyper/axum 依赖，二进制体积优先）。
//! - POST /api            → 原版 56+ IPC 统一 JSON 调用
//! - GET  /health         → 健康检查
//! - GET  /api/events     → SSE 心跳与任务进度（最小等待 ≤700ms）
//! - GET  /               → 移动端轻量 Web 控制台（iOS/Android/HarmonyOS 浏览器可直接用）
use super::{dispatch, SharedState};
use meow_core::protocol::{RpcRequest, RpcResponse};
use serde_json::json;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const MOBILE_HTML: &str = r#"<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MEOW Beta · 移动端控制台</title><style>
body{background:#0d1117;color:#d9e6dd;font:15px system-ui;margin:0;padding:16px}
h1{color:#4ade80;font-size:20px}input,button,textarea{background:#161b22;color:#e6edf3;border:1px solid #2a3b32;border-radius:8px;padding:10px;width:100%;box-sizing:border-box;margin:8px 0}
button{background:#22c55e;color:#052e16;font-weight:700;cursor:pointer}
pre{background:#161b22;border:1px solid #2a3b32;border-radius:8px;padding:12px;white-space:pre-wrap;word-break:break-all;min-height:160px}
small{color:#8b9c90}
</style><h1>MEOW Beta · 移动端</h1>
<small>只读提取 · 需先在运行 MEOW 守护进程的电脑上配对</small>
<label>守护进程地址<input id="host" value="http://127.0.0.1:17800"></label>
<label>配对码<input id="token" placeholder="启动守护进程时显示的 8 位配对码"></label>
<button onclick="call('daemon-info',{})">连接 / 检查状态</button>
<button onclick="call('terms-status',{})">条款状态</button>
<button onclick="call('launch-edge',{})">启动系统浏览器</button>
<button onclick="call('qr-login-fetch',{})">获取登录二维码</button>
<button onclick="call('discover-courses',{})">发现课程</button>
<button onclick="call('job-status',{})">任务状态</button>
<label>目标页面 URL（每行一个）<textarea id="urls" rows="3"></textarea></label>
<button onclick="extract()">提取所选</button>
<pre id="out">等待操作…</pre>
<script>
const out=document.getElementById('out');
async function call(method,params={}){try{const r=await fetch(document.getElementById('host').value+'/api',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+document.getElementById('token').value},body:JSON.stringify({method,params})});const j=await r.json();out.textContent=JSON.stringify(j,null,2);if(j.data&&j.data.qr){document.getElementById('out').innerHTML='<img src="'+j.data.qr+'" style="max-width:100%"/>\n'+out.textContent}return j}catch(e){out.textContent='连接失败: '+e}}
function extract(){const urls=document.getElementById('urls').value.split('\n').map(s=>s.trim()).filter(Boolean);call('extract',{urls})}
</script></html>"#;

pub async fn serve(state: SharedState, addr: &str) -> std::io::Result<()> {
    let listener = TcpListener::bind(addr).await?;
    let token = state.lock().await.pairing_token.clone();
    eprintln!("MEOW Beta daemon listening on http://{addr}");
    eprintln!("配对码 (Mobile / LAN token): {token}");
    loop {
        let (stream, peer) = listener.accept().await?;
        let st = state.clone();
        let tk = token.clone();
        tokio::spawn(async move {
            let _ = handle(stream, peer, st, tk).await;
        });
    }
}

fn serve_ui(rel: &str) -> (&'static str, &'static str, Vec<u8>) {
    let rel = rel.split('?').next().unwrap_or(rel).trim_start_matches('/');
    if rel.contains("..") || rel.is_empty() {
        return ("404 Not Found", "text/plain; charset=utf-8", b"not found".to_vec());
    }
    let base = meow_core::platform::user_data_dir();
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&base) {
        for e in rd.flatten() {
            let name = e.file_name();
            if name.to_string_lossy().starts_with("ui-") && e.path().join("index.html").is_file() {
                candidates.push(e.path());
            }
        }
    }
    candidates.sort();
    let root = candidates.pop();
    let Some(root) = root else {
        return ("404 Not Found", "text/plain; charset=utf-8", b"UI not deployed".to_vec());
    };
    let file = root.join(if rel == "app" { "index.html" } else { rel });
    let Ok(bytes) = std::fs::read(&file) else {
        return ("404 Not Found", "text/plain; charset=utf-8", format!("missing: {rel}").into_bytes());
    };
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("");
    let ct = match ext {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "ttf" => "font/ttf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "md" => "text/markdown; charset=utf-8",
        "npy" => "application/octet-stream",
        _ => "application/octet-stream",
    };
    ("200 OK", ct, bytes)
}

async fn handle(mut stream: TcpStream, peer: SocketAddr, state: SharedState, token: String) -> std::io::Result<()> {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 4096];
    let (method, path, headers) = loop {
        let n = stream.read(&mut tmp).await?;
        if n == 0 { return Ok(()); }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..pos]).to_string();
            let mut lines = head.lines();
            let first = lines.next().unwrap_or("");
            let mut parts = first.split_whitespace();
            let m = parts.next().unwrap_or("").to_string();
            let p = parts.next().unwrap_or("/").to_string();
            let mut h = std::collections::HashMap::new();
            for line in lines {
                if let Some((k, v)) = line.split_once(':') { h.insert(k.trim().to_lowercase(), v.trim().to_string()); }
            }
            break (m, p, h);
        }
        if buf.len() > 2 * 1024 * 1024 { return Ok(()); }
    };
    let content_len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    // 注意基准是 header 结束位置而不是固定 4：否则请求头与请求体分包到达时，
    // 会把未读完的半截 body 当完整请求解析（表现为随机「未知方法」与连接被重置）。
    let header_end = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|p| p + 4).unwrap_or(buf.len());
    while buf.len() < header_end + content_len {
        let n = stream.read(&mut tmp).await?;
        if n == 0 { break; }
        buf.extend_from_slice(&tmp[..n]);
    }
    let body_start = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|p| p + 4).unwrap_or(buf.len());
    let body_end = (body_start + content_len).min(buf.len());
    let body = &buf[body_start..body_end];

    let authorized = peer.ip().is_loopback()
        || headers.get("authorization").map(|v| v.as_str() == format!("Bearer {token}")).unwrap_or(false)
        || path.contains(&format!("token={token}"));

    let (status, content_type, resp_body) = if !authorized {
        let r = RpcResponse::fail("配对码无效").with_code("UNAUTHORIZED");
        ("401 Unauthorized", "application/json; charset=utf-8", serde_json::to_vec(&r).unwrap())
    } else if method == "GET" && path.starts_with("/health") {
        ("200 OK", "application/json; charset=utf-8", json!({"ok":true,"version":meow_core::VERSION}).to_string().into_bytes())
    } else if method == "GET" && path.starts_with("/api/events") {
        sse_stream(&mut stream, state).await?;
        return Ok(());
    } else if method == "GET" && (path == "/app" || path.starts_with("/ui/")) {
        // 原版 Web 前端静态资源（由 meow-shell 解压到 userData/ui-*，避免 file:// 限制）
        let rel = path.trim_start_matches("/ui/");
        serve_ui(rel)
    } else if method == "GET" && (path == "/" || path.starts_with("/index")) {
        ("200 OK", "text/html; charset=utf-8", MOBILE_HTML.as_bytes().to_vec())
    } else if method == "POST" && path.starts_with("/api") {
        let req: RpcRequest = serde_json::from_slice(body).unwrap_or(RpcRequest {
            method: "".into(), params: json!({}), id: None,
        });
        let r = dispatch(&state, &req).await;
        ("200 OK", "application/json; charset=utf-8", serde_json::to_vec(&r).unwrap())
    } else {
        ("404 Not Found", "application/json; charset=utf-8", b"{\"ok\":false,\"error\":\"not found\"}".to_vec())
    };
    let header = format!("HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nConnection: close\r\n\r\n", resp_body.len());
    stream.write_all(header.as_bytes()).await?;
    stream.write_all(&resp_body).await?;
    stream.flush().await?;
    Ok(())
}

async fn sse_stream(stream: &mut TcpStream, state: SharedState) -> std::io::Result<()> {
    let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
    stream.write_all(header.as_bytes()).await?;
    for _ in 0..600 {
        let s = state.lock().await;
        let job = s.jobs.current();
        let info = json!({"version":meow_core::VERSION,"os":meow_core::platform::os_name(),"job":job,"termsAccepted":meow_core::terms::terms_accepted(&meow_core::terms::log_path())});
        drop(s);
        let chunk = format!("data: {info}\n\n");
        if stream.write_all(chunk.as_bytes()).await.is_err() { break; }
        if stream.flush().await.is_err() { break; }
        tokio::time::sleep(Duration::from_millis(meow_core::job_control::MIN_WAIT_TICK_MS)).await;
    }
    Ok(())
}
