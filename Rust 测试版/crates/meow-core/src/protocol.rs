//! 统一 IPC / HTTP JSON 协议：覆盖原版 main.js 全部 50+ 个 ipcMain.handle 端点。
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RpcRequest {
    pub method: String,
    #[serde(default)] pub params: Value,
    #[serde(default)] pub id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RpcResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub data: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub id: Option<String>,
}

impl RpcResponse {
    pub fn success(data: impl Serialize) -> Self {
        Self { ok: true, data: serde_json::to_value(data).ok(), error: None, code: None, id: None }
    }
    pub fn fail(msg: impl Into<String>) -> Self {
        Self { ok: false, data: None, error: Some(msg.into()), code: None, id: None }
    }
    pub fn with_code(mut self, code: impl Into<String>) -> Self {
        self.code = Some(code.into()); self
    }
}

/// 全部原版 IPC 名称（v1.1.4-alpha main.js），Rust daemon 逐一提供实现。
pub const IPC_METHODS: &[&str] = &[
    "cancel-extraction", "job-status", "set-language",
    "launch-edge", "set-edge-visible", "qr-login-fetch", "qr-login-release",
    "discover-courses", "plan-extraction", "font-inspect", "font-decode",
    "feedback-list", "feedback-save", "terms-status", "terms-sign",
    "env-info", "pick-browser", "set-browser-path", "deploy-decipher",
    "open-app-dir", "clear-app-data", "open-uninstaller", "auth-file-info",
    "save-auth", "restore-auth", "status", "scan-catalog", "scan-knowledge",
    "scan-homework-exams", "list-pages", "extract-open", "set-titlebar-theme",
    "extract", "save-file", "save-to-bin", "save-batch", "open-bin",
    "storage-info", "pick-extract-dir", "set-extract-dir", "open-external",
    "window-minimize", "window-maximize", "window-request-close", "confirm-quit",
    "notify", "read-md-file", "open-doc", "pick-md-file", "write-md-file",
    "update-info", "pick-update-package", "apply-update", "restart-app", "open-update-dir",
    // Beta 新增跨端方法
    "daemon-info", "mobile-pair", "set-delay-role", "delay-summary",
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Answer {
    #[serde(default)] pub right: Option<String>,
    #[serde(default)] pub mine: Option<String>,
    #[serde(default)] pub analysis: Option<String>,
    #[serde(default)] pub score: Option<String>,
    #[serde(default)] pub source: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Question {
    pub index: usize,
    #[serde(default)] pub qid: String,
    #[serde(default)] pub typename: String,
    #[serde(default)] pub r#type: String,
    #[serde(default)] pub question: String,
    #[serde(default)] pub options: Vec<serde_json::Value>,
    #[serde(default)] pub cloze_groups: Vec<serde_json::Value>,
    #[serde(default)] pub texts: Vec<String>,
    #[serde(default)] pub editor_text: Option<String>,
    #[serde(default)] pub answer: Option<Answer>,
    #[serde(default)] pub needs_answer: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PageResult {
    #[serde(default)] pub url: String,
    #[serde(default)] pub title: String,
    #[serde(default)] pub page_type: String,
    #[serde(default)] pub template: String,
    #[serde(default)] pub count: usize,
    #[serde(default)] pub answer_count: usize,
    #[serde(default)] pub answer_sources: Vec<String>,
    #[serde(default)] pub error: Option<String>,
    #[serde(default)] pub questions: Vec<Question>,
    #[serde(default)] pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractedFile {
    pub name: String,
    pub kind: String,
    pub content: String,
    #[serde(default)] pub source_url: Option<String>,
    /// 原版 pageLib.collect() 的原始 PageResult，供 Web 前端 __md() 渲染
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw: Option<Value>,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ipc_coverage_original_56() {
        // 原版 main.js 共 56 个 ipcMain.handle + 1 个 ipcMain.on
        assert!(IPC_METHODS.len() >= 56, "methods={}", IPC_METHODS.len());
        for required in ["terms-sign", "qr-login-fetch", "discover-courses", "extract", "save-batch", "apply-update", "confirm-quit"] {
            assert!(IPC_METHODS.contains(&required));
        }
    }
}
