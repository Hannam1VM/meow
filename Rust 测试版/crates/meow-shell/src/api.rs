//! 原版 preload.js 方法名 → Rust 守护进程 RPC 的精确映射。
//! 参数按原版 index.html / modules 调用位置转换为具名 JSON 参数。
use serde_json::{json, Value};

pub fn map(method: &str, args: &[Value]) -> Option<(String, Value)> {
    let a = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
    let rpc = match method {
        "launchEdge" => ("launch-edge", {
            let o = args.get(0);
            let visible = o.and_then(|v| v.get("visible")).and_then(|v| v.as_bool()).unwrap_or(false);
            json!({"visible": visible})
        }),
        "setEdgeVisible" => ("set-edge-visible", json!({"visible": a(0)})),
        "qrFetch" => ("qr-login-fetch", {
            let o = args.get(0);
            json!({"forceRefresh": o.and_then(|v| v.get("forceRefresh")).and_then(|v| v.as_bool()).unwrap_or(false)})
        }),
        "releaseQrTab" => ("qr-login-release", json!({})),
        "authFileInfo" => ("auth-file-info", json!({})),
        "discoverCourses" => ("discover-courses", json!({})),
        "planExtraction" => ("plan-extraction", a(0)),
        "fontInspect" => ("font-inspect", json!({})),
        "fontDecode" => ("font-decode", json!({"text": a(0), "fonts": a(1)})),
        "feedbackList" => ("feedback-list", json!({})),
        "feedbackSave" => ("feedback-save", a(0)),
        "termsStatus" => ("terms-status", json!({})),
        "termsSign" => ("terms-sign", a(0)),
        "saveAuth" => ("save-auth", json!({})),
        "restoreAuth" => ("restore-auth", json!({})),
        "status" => ("status", json!({})),
        "extract" => ("extract", json!({"urls": a(0), "waitMs": a(1), "mode": a(2), "opts": a(3)})),
        "listPages" => ("list-pages", json!({})),
        "scanCatalog" => ("scan-catalog", json!({})),
        "scanKnowledge" => ("scan-knowledge", json!({})),
        "scanHomeworkExams" => ("scan-homework-exams", json!({})),
        "extractOpen" => ("extract-open", json!({"pages": a(0), "waitMs": a(1)})),
        "saveFile" => ("save-file", json!({"defaultName": a(0), "content": a(1)})),
        "saveBatch" => ("save-batch", json!({"files": a(0)})),
        "saveToBin" => ("save-to-bin", json!({"files": a(0)})),
        "openBin" => ("open-bin", json!({})),
        "openExternal" => ("open-external", json!({"url": a(0)})),
        "setTitleBarTheme" => ("set-titlebar-theme", json!({"theme": a(0)})),
        "setLanguage" => ("set-language", json!({"lang": a(0)})),
        "envInfo" => ("env-info", json!({})),
        "storageInfo" => ("storage-info", json!({})),
        "setExtractDir" => ("set-extract-dir", json!({"dir": a(0)})),
        "setBrowserPath" => ("set-browser-path", json!({"path": a(0)})),
        "deployDecipher" => ("deploy-decipher", json!({})),
        "openAppDir" => ("open-app-dir", json!({})),
        "clearAppData" => ("clear-app-data", json!({})),
        "openUninstaller" => ("open-uninstaller", json!({})),
        "cancelExtraction" => ("cancel-extraction", json!({})),
        "jobStatus" => ("job-status", json!({})),
        "readMdFile" => ("read-md-file", json!({"path": a(0)})),
        "openDoc" => ("open-doc", json!({"path": a(0)})),
        "writeMdFile" => ("write-md-file", json!({"path": a(0), "content": a(1)})),
        "updateInfo" => ("update-info", json!({})),
        "applyUpdate" => ("apply-update", json!({"path": a(0)})),
        "openUpdateDir" => ("open-update-dir", json!({})),
        _ => return None,
    };
    Some((rpc.0.to_string(), rpc.1))
}

/// 需要原生窗口能力的调用（由 meow-shell 直接处理，不进守护进程）
pub fn is_shell_method(method: &str) -> bool {
    matches!(method,
        "minimize" | "maximize" | "requestClose" | "confirmQuit" | "notify" |
        "pickExtractDir" | "pickBrowser" | "pickMdFile" | "pickUpdatePackage" |
        "restartApp" | "window-drag"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn maps_all_core_methods() {
        assert_eq!(map("extract", &[json!(["u1"]), json!(9000), json!("knowledge")]).unwrap().0, "extract");
        assert_eq!(map("status", &[]).unwrap().0, "status");
        assert_eq!(map("setLanguage", &[json!("en")]).unwrap().1["lang"], "en");
        assert_eq!(map("openDoc", &[json!("features")]).unwrap().0, "open-doc");
    }
}
