//! MEOW v1.1.4-beta · 半 Rust 半 Web 混合壳
//! 底层：Rust 守护进程 + 轻量 CDP + 延宕模型 + 可选 Python 字体解密
//! 界面：原版 index.html / CSS / JS / KaTeX / 史莱姆反检测 / 玫瑰图原样内嵌，像素级拟合
//! 不捆绑 Electron / Chromium / Node，仅使用系统 WebView2（Windows）或系统 WebKit（macOS/Linux）
// Windows 正式版以 GUI 子系统启动：守护进程在进程内后台运行，不再弹出黑色控制台窗口。
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod api;
mod icon;

use include_dir::{include_dir, Dir};
use meow_core::platform::user_data_dir;
use meow_core::protocol::{RpcRequest, RpcResponse};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tao::{
    dpi::PhysicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Icon, WindowBuilder},
};
use tokio::sync::Mutex;
use wry::WebViewBuilder;

/// 原版前端资源（2.8MB）直接编译进二进制，零外部依赖
static UI_DIR: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../ui");
const SHIM_JS: &str = include_str!("shim.js");
const UI_TAG: &str = "1.1.4-beta-r6";

enum Msg {
    Reply(u64, Value),
    Emit(String, Value),
    Minimize,
    Maximize(u64),
    RequestClose,
    Close,
    Drag,
    Pick(u64, String),
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    // 与原版 Electron 一致启用 Per-Monitor V2 DPI 感知：
    // 高 DPI 屏上 1320×860 DIP 窗口即为 1320 CSS px 视口，meow_layout 分栏宽度不会被首次加载时的 880px 误裁。
    #[cfg(windows)]
    unsafe {
        #[link(name = "user32")]
        extern "system" {
            fn SetProcessDpiAwarenessContext(value: isize) -> i32;
        }
        let _ = SetProcessDpiAwarenessContext(-4);
    }
    let _ui_root = extract_ui()?;

    // Rust 守护进程（HTTP/JSON + 本地 CDP + 原版算法）
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    let state: meow_daemon::SharedState = Arc::new(Mutex::new(meow_daemon::DaemonState::new()));
    let bind = std::env::var("MEOW_BIND").unwrap_or_else(|_| "127.0.0.1:17800".into());
    let port = bind.rsplit(':').next().unwrap_or("17800").to_string();
    let srv_state = state.clone();
    rt.spawn(async move {
        if let Err(e) = meow_daemon::server::serve(srv_state, &bind).await {
            eprintln!("[meow-daemon] {e}");
        }
    });

    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy: EventLoopProxy<Msg> = event_loop.create_proxy();

    // 守护进程事件 → WebView（进度条 / 像素猫 / 实时结果树）
    let ev_proxy = proxy.clone();
    rt.spawn(async move {
        let mut rx = meow_daemon::events::subscribe();
        while let Ok(msg) = rx.recv().await {
            let event = msg["event"].as_str().unwrap_or("").to_string();
            let payload = msg["payload"].clone();
            if ev_proxy.send_event(Msg::Emit(event, payload)).is_err() { break; }
        }
    });

    let window = WindowBuilder::new()
        .with_title("MEOW · 学习通提取器")
        .with_inner_size(PhysicalSize::new(1320, 860))
        // 启动页直接铺满屏幕：第一次显示即为最大化，无中间小窗闪烁
        .with_maximized(true)
        .with_min_inner_size(PhysicalSize::new(1024, 680))
        .with_decorations(false)
        .with_visible(true)
        .with_background_color((16, 16, 16, 255))
        .with_window_icon(Icon::from_rgba(icon::APP_ICON_RGBA.to_vec(), 32, 32).ok())
        .build(&event_loop)?;

    let debug_webview = std::env::var("MEOW_DEBUG_WEBVIEW").is_ok();
    let ipc_proxy = proxy.clone();
    let ipc_rt = rt.handle().clone();
    let ipc_state = state.clone();
    let loop_state = state.clone();
    // 通过守护进程本地 HTTP 加载原版页面：WebView2 在 file:// 源上不执行脚本注入，
    // 改用 127.0.0.1 后 window.ipc / preload 兼容层与全部 55 个原版 API 均可用。
    let index_url = std::env::var("MEOW_TEST_URL")
        .unwrap_or_else(|_| format!("http://127.0.0.1:{port}/ui/index.html"));

    // 受限沙箱环境下 Chromium 子进程沙箱无法启动渲染进程，仅在检测到该环境时放开
    if std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_err()
        && (std::env::var("MEOW_WEBVIEW_NO_SANDBOX").is_ok()
            || std::env::var("SANDBOX_VFS_WORKER_NODE").is_ok())
    {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--no-sandbox --disable-gpu-sandbox");
    }
    eprintln!("[meow-shell] index_url={index_url}");
    let mut fresh_ctx = std::env::var("MEOW_FRESH_WEBVIEW").ok().map(|tag| {
        let dir = user_data_dir().join(format!("wv-fresh-{tag}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).ok();
        wry::WebContext::new(Some(dir))
    });
    let minimal = std::env::var("MEOW_MINIMAL_WEBVIEW").is_ok();
    let mut builder = match fresh_ctx.as_mut() {
        Some(ctx) => WebViewBuilder::new_with_web_context(ctx).with_incognito(true),
        None => WebViewBuilder::new(),
    };
    let legacy = meow_core::storage::legacy_local_storage();
    if debug_webview { eprintln!("[meow-shell] legacy localStorage keys: {:?}", legacy.keys().collect::<Vec<_>>()); }
    let mut init_script = if legacy.is_empty() {
        SHIM_JS.to_string()
    } else {
        format!("window.__MEOW_LEGACY_STORAGE={};\n{}",
            serde_json::to_string(&legacy).unwrap_or_else(|_| "{}".into()), SHIM_JS)
    };
    if debug_webview { init_script.insert_str(0, "window.__MEOW_DEBUG=true;document.title='SHIM-RAN';\n"); }
    // 仅用于与原版做同帧视觉对比：把 rAF 时间戳固定为常数，冻结玫瑰图（史莱姆）动画相位
    if std::env::var("MEOW_CAPTURE_FREEZE").is_ok() {
        init_script.insert_str(0,
            "(()=>{var T=1000000;var o=window.requestAnimationFrame.bind(window);\
             window.requestAnimationFrame=function(cb){return o(function(){cb(T);});};})();\n");
    }
    if minimal {
        builder = builder.with_html("<body style='background:red'><h1 style='color:white;font-size:70px'>HELLO</h1></body>");
    } else {
        builder = builder.with_initialization_script(&init_script).with_url(&index_url);
    }
    if debug_webview {
        builder = builder.with_on_page_load_handler(|event, uri| {
            let ev = match event {
                wry::PageLoadEvent::Started => "started",
                wry::PageLoadEvent::Finished => "finished",
            };
            eprintln!("[meow-webview] page-load {ev} {uri}");
        });
    }
    let webview = builder
        .with_ipc_handler(move |request| {
            let Ok(msg) = serde_json::from_str::<Value>(request.body()) else {
                if debug_webview { eprintln!("[meow-ipc] bad json: {}", request.body()); }
                return;
            };
            if debug_webview { eprintln!("[meow-ipc] {}", msg); }
            let id = msg.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
            let method = msg.get("method").and_then(|v| v.as_str()).unwrap_or("");
            let args = msg.get("args").and_then(|v| v.as_array()).cloned().unwrap_or_default();

            // 原生窗口控制（必须在 UI 线程执行）
            if method == "ui-diag" {
                let _ = std::fs::write(meow_core::platform::user_data_dir().join("ui-diag.json"),
                    serde_json::to_string_pretty(&args.get(0)).unwrap_or_default());
                return;
            }
            match method {
                "window-drag" => { let _ = ipc_proxy.send_event(Msg::Drag); return; }
                "window-minimize" | "minimize" => { let _ = ipc_proxy.send_event(Msg::Minimize); return; }
                "window-maximize" | "maximize" => { let _ = ipc_proxy.send_event(Msg::Maximize(id)); return; }
                "window-request-close" | "requestClose" => { let _ = ipc_proxy.send_event(Msg::RequestClose); return; }
                "confirm-quit" => { let _ = ipc_proxy.send_event(Msg::Close); return; }
                "pickExtractDir" | "pickBrowser" | "pickMdFile" | "pickUpdatePackage" => {
                    let _ = ipc_proxy.send_event(Msg::Pick(id, method.to_string())); return;
                }
                _ => {}
            }
            let p = ipc_proxy.clone();
            let st = ipc_state.clone();
            let m = method.to_string();
            let a = args.clone();
            ipc_rt.spawn(async move {
                let val = if api::is_shell_method(&m) {
                    shell_method(&m, &a, &st).await
                } else if let Some((rpc_method, params)) = api::map(&m, &a) {
                    let resp: RpcResponse = meow_daemon::dispatch(&st, &RpcRequest {
                        method: rpc_method, params, id: None,
                    }).await;
                    serde_json::to_value(&resp).unwrap_or_else(|_| json!({"ok":false,"error":"序列化失败"}))
                } else {
                    json!({"ok":false,"error":format!("未知方法: {m}")})
                };
                let _ = p.send_event(Msg::Reply(id, flatten_response(val)));
            });
        })
        .build(&window)?;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(msg) => {
                let js = match msg {
                    Msg::Reply(id, val) => format!("window.__meowResolve({id}, {});", val),
                    Msg::Emit(event, payload) => format!("window.__meowEmit({}, {});", json!(event), payload),
                    Msg::Minimize => { window.set_minimized(true); String::new() }
                    Msg::Maximize(id) => {
                        let maxed = !is_maximized(&window);
                        window.set_maximized(maxed);
                        format!("window.__meowResolve({id}, {});", json!({"ok":true,"maximized":maxed}))
                    }
                    // 与原版 main.js window-request-close 一致：先恢复最小化窗口，再弹退出确认
                    Msg::RequestClose => {
                        if window.is_minimized() { window.set_minimized(false); }
                        "window.__meowEmit('ask-exit', {});".into()
                    }
                    Msg::Close => { *control_flow = ControlFlow::Exit; String::new() }
                    Msg::Drag => { start_window_drag(&window); String::new() }
                    Msg::Pick(id, method) => {
                        let val = pick_dialog(&method, &loop_state, &rt);
                        format!("window.__meowResolve({id}, {});", val)
                    }
                };
                if !js.is_empty() { let _ = webview.evaluate_script(&js); }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}

/// 由 meow-shell 在 UI 线程直接处理的原生能力
async fn shell_method(method: &str, _args: &[Value], _state: &meow_daemon::SharedState) -> Value {
    match method {
        "notify" => json!({"ok":true}),
        "restartApp" => {
            if let Ok(exe) = std::env::current_exe() {
                let _ = std::process::Command::new(exe).spawn();
            }
            std::process::exit(0);
        }
        _ => json!({"ok":false,"error":format!("未知方法: {method}")}),
    }
}

/// 文件选择器必须在 UI 主线程运行（Windows COM/STA 要求），返回与原版 main.js 相同结构
fn pick_dialog(method: &str, state: &meow_daemon::SharedState, rt: &tokio::runtime::Runtime) -> Value {
    let picked = match method {
        "pickBrowser" => rfd::FileDialog::new().set_title("选择浏览器可执行文件").pick_file(),
        "pickMdFile" => rfd::FileDialog::new().set_title("打开 Markdown 文件")
            .add_filter("Markdown / 文本", &["md", "markdown", "txt"]).pick_file(),
        "pickUpdatePackage" => rfd::FileDialog::new().set_title("选择更新包").add_filter("更新包", &["zip", "tar.gz", "gz"]).pick_file(),
        _ => rfd::FileDialog::new().set_title("选择提取结果目录").pick_folder(),
    };
    let Some(path) = picked else { return json!({"ok":false,"canceled":true}); };
    let s = path.to_string_lossy().into_owned();
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
    match method {
        "pickExtractDir" => {
            let resp = rt.block_on(meow_daemon::dispatch(state, &RpcRequest {
                method: "set-extract-dir".into(), params: json!({"dir": s}), id: None,
            }));
            serde_json::to_value(resp).unwrap_or(json!({"ok":false}))
        }
        "pickMdFile" => match std::fs::read_to_string(&path) {
            Ok(content) => {
                meow_daemon::remember_writable_md(&s);
                let view = meow_core::markdown::inline_md_images(&content, &path.parent().unwrap_or(std::path::Path::new(".")), None);
                json!({"ok":true,"name":name,"path":s,"filePath":s,"content":content,"viewContent":view})
            }
            Err(e) => json!({"ok":false,"error":e.to_string()}),
        },
        "pickUpdatePackage" => json!({"ok":true,"path":s,"name":name}),
        _ => json!({"ok":true,"path":s,"dir":s,"name":name}),
    }
}

/// 将内嵌原版前端解压到 userData/ui-<version>，避免每次启动重复写盘
fn extract_ui() -> Result<PathBuf, Box<dyn std::error::Error>> {
    let root = user_data_dir().join(format!("ui-{}", UI_TAG));
    let marker = root.join(".ui-version");
    if marker.is_file() && root.join("index.html").is_file() {
        return Ok(root);
    }
    std::fs::create_dir_all(&root)?;
    write_dir(&UI_DIR, &root)?;
    std::fs::write(marker, UI_TAG)?;
    Ok(root)
}

fn write_dir(dir: &Dir<'_>, root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    use include_dir::DirEntry;
    for entry in dir.entries() {
        match entry {
            DirEntry::File(f) => {
                let dest = root.join(f.path());
                if let Some(parent) = dest.parent() { std::fs::create_dir_all(parent)?; }
                std::fs::write(dest, f.contents())?;
            }
            DirEntry::Dir(sub) => {
                let dest = root.join(sub.path());
                std::fs::create_dir_all(&dest)?;
                write_dir(sub, root)?;
            }
        }
    }
    Ok(())
}

/// 原版 Electron IPC 返回扁平结果，守护进程使用 {ok,data} 包裹；
/// 此处将成功响应的 data 字段展开为同级别名（同时保留 data，兼容 setStatus(r.data) 等调用）。
fn flatten_response(v: Value) -> Value {
    let Some(mut obj) = v.as_object().cloned() else { return v; };
    if obj.get("ok").and_then(|x| x.as_bool()) == Some(true) {
        if let Some(data) = obj.get("data").and_then(|d| d.as_object()).cloned() {
            // 原版部分接口（如 open-uninstaller 绿色版）返回 {ok:false,message:'PORTABLE'}，
            // 保留 data.ok=false 时内层业务失败语义，前端才能正确提示。
            if data.get("ok").and_then(|x| x.as_bool()) == Some(false) {
                obj.insert("ok".into(), json!(false));
            }
            for (k, val) in data {
                obj.entry(k).or_insert(val);
            }
        }
    }
    Value::Object(obj)
}

/// 无边框窗口拖动：向 HWND 投递 WM_NCLBUTTONDOWN / HTCAPTION（tao 0.38 无 start_dragging）
#[cfg(windows)]
fn start_window_drag(window: &tao::window::Window) {
    use tao::platform::windows::WindowExtWindows;
    #[link(name = "user32")]
    extern "system" {
        fn PostMessageW(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> i32;
    }
    unsafe { PostMessageW(window.hwnd(), 0x00A1, 2, 0); }
}

/// 以 Win32 实际窗口状态为准判断最大化，避免 tao 内部状态与外部 ShowWindow 不同步
#[cfg(windows)]
fn is_maximized(window: &tao::window::Window) -> bool {
    use tao::platform::windows::WindowExtWindows;
    #[link(name = "user32")]
    extern "system" {
        fn IsZoomed(hwnd: isize) -> i32;
    }
    unsafe { IsZoomed(window.hwnd()) != 0 }
}

#[cfg(not(windows))]
fn is_maximized(window: &tao::window::Window) -> bool { window.is_maximized() }

#[cfg(not(windows))]
fn start_window_drag(_window: &tao::window::Window) {}
