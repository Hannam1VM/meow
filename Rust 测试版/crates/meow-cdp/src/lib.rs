//! MEOW CDP —— 零 Chromium 捆绑的轻量 DevTools 协议客户端。
//! 复用系统 Edge/Chrome/Chromium，注入原版 pageLib.js 与 7/6 延宕模型，
//! 完整保留 v1.1.4-alpha 的只读页面提取行为。
pub mod browser;
pub mod client;
pub mod extract;
pub mod font;
pub mod frames;
pub mod scan;

pub use browser::{BrowserHandle, launch_browser, cdp_http_get, port_ready};
pub use client::{CdpClient, CallStats};
pub use extract::{extract_one_tab, Extractor};
pub use frames::{collect_all_frames, FrameHub, FrameInfo};
