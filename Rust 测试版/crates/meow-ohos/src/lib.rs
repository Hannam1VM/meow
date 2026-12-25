//! HarmonyOS ArkTS Native 桥接。
//! 构建目标：aarch64-unknown-linux-ohos / armv7-unknown-linux-ohos（以 DevEco Studio NDK 为准）
//! 工具链：cargo install ohrs && ohrs build --release
//! 宿主构建时提供同样的纯 Rust 逻辑 facade 以便单元测试。
use meow_core::i18n;
use meow_core::protocol::IPC_METHODS;
use serde_json::{json, Value};

pub fn native_info() -> Value {
    json!({
        "ok": true, "version": meow_core::VERSION, "base": meow_core::BASE_VERSION,
        "platform": "HarmonyOS", "ipcCount": IPC_METHODS.len(),
        "lang": i18n::lang(), "termsAccepted": meow_core::terms::terms_accepted(&meow_core::terms::log_path()),
        "defaultExtractDir": meow_core::storage::get(None).dir,
    })
}

pub fn native_call(method: &str, params: Value) -> Value {
    match method {
        "info" => native_info(),
        "set-language" => {
            let code = params.get("lang").and_then(|v| v.as_str()).unwrap_or("zh-CN");
            json!({"ok": true, "lang": i18n::set_lang(code)})
        }
        "terms-status" => serde_json::to_value(meow_core::terms::status(&meow_core::terms::log_path())).unwrap(),
        "terms-sign" => match meow_core::terms::sign(&meow_core::terms::log_path(), &params, meow_core::VERSION) {
            Ok(r) => json!({"ok": true, "record": r}),
            Err(e) => json!({"ok": false, "error": e}),
        },
        "classify-payload" => {
            let text = params.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let url = params.get("url").and_then(|v| v.as_str()).unwrap_or("");
            json!({"ok": true, "payload": meow_core::payload::classify(text, url)})
        }
        "render-markdown" => json!({"ok": true, "html": meow_core::markdown::render_html(
            params.get("markdown").and_then(|v| v.as_str()).unwrap_or(""))}),
        _ => json!({"ok": false, "code": "REMOTE_ONLY", "error": "请连接桌面/服务器守护进程"}),
    }
}

#[cfg(target_os = "ohos")]
mod ohos_bindings {
    use super::*;
    use napi_derive_ohos::napi;

    #[napi]
    pub fn meow_info() -> String { native_info().to_string() }

    #[napi]
    pub fn meow_call(method: String, params_json: String) -> String {
        let params: Value = serde_json::from_str(&params_json).unwrap_or(json!({}));
        native_call(&method, params).to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ohos_facade() {
        assert_eq!(native_info()["platform"], "HarmonyOS");
        assert!(native_call("terms-status", json!({}))["ok"].is_boolean() || native_call("terms-status", json!({})).get("accepted").is_some());
        assert!(native_call("unknown", json!({}))["ok"] == false);
    }
}
