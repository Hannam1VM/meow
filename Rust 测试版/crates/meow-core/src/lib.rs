//! MEOW Core —— v1.1.4-alpha 全功能 Rust 移植的域核心。
//!
//! 纯 Rust、零 Chromium/Node 依赖；所有平台（Windows / macOS / Linux / iOS / Android / HarmonyOS）
//! 共享同一套业务规则，保证与 alpha 版行为一致：
//! - 统一预测模型驱动的 7/6 延宕注入（exact parity with delay-model.js）
//! - 八语言界面与运行日志（exact parity with i18n.js / main-i18n.js，357 + 39 键）
//! - 用户条款 v1.1 先读后签闸门
//! - 独立提取文件夹存储策略（不写 bin/）
//! - 9 类含题 payload 分类体系
//! - 离线 Markdown + 数学公式渲染（替代 7MB KaTeX）
//! - 全局三原则：统一停止 / 最小等待 / 静默后台

pub mod config;
pub mod delay_data;
pub mod delay_model;
pub mod detection;
pub mod i18n;
pub mod job_control;
pub mod markdown;
pub mod payload;
pub mod payload_data;
pub mod platform;
pub mod protocol;
pub mod storage;
pub mod terms;

pub const VERSION: &str = "1.1.4-beta";
pub const BASE_VERSION: &str = "1.1.4-alpha";
pub const APP_ID: &str = "com.workbuddy.meow";
pub const TERMS_VERSION: &str = "1.1";

/// 内嵌原版自包含页面库（从 core.js 逐行抽取，零改动）。
/// 运行时通过 CDP Runtime.evaluate 注入浏览器，100% 保留 DOM 题目/答案采集逻辑。
pub const EMBEDDED_PAGE_LIB: &str = include_str!("../../../assets/embedded/page_lib.js");
pub const EMBEDDED_PAYLOAD_CLASSES_JS: &str = include_str!("../../../assets/embedded/payload_classes.js");
pub const EMBEDDED_TO_MARKDOWN_JS: &str = include_str!("../../../assets/embedded/to_markdown_reference.js");
pub const EMBEDDED_TERMS_MD: &str = include_str!("../../../assets/embedded/用户条款.md");
