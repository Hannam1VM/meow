//! 轻量 CDP JSON-RPC WebSocket 客户端 + 7/6 延宕注入包装。
//! 每一项 CDP 操作都经过 BudgetInjector.take(op) ⇒ 运行不变量 spent ≤ actual/6。
use futures_util::{SinkExt, StreamExt};
use meow_core::delay_model::{BudgetInjector, Heartbeat};
use serde_json::{json, Value};
use std::time::Instant;

/// 单次 CDP 调用默认超时：任何页面/浏览器无响应都必须有界，
/// 避免一条不返回的 CDP 命令把守护进程状态锁永久占住（二维码面板卡在「正在换一张…」的根因）。
pub const DEFAULT_CALL_TIMEOUT_MS: u64 = 15_000;
use tokio_tungstenite::{connect_async, tungstenite::Message};

pub type WsStream = tokio_tungstenite::WebSocketStream<
    tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
>;

#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct CallStats {
    pub calls: u64,
    pub actual_ms: f64,
    pub injected_ms: f64,
}

pub struct CdpClient {
    ws: WsStream,
    next_id: u64,
    pub port: u16,
    pub injector: Option<BudgetInjector>,
    pub heartbeat: Option<Heartbeat>,
    pub stats: CallStats,
}

impl CdpClient {
    /// 连接指定 page target 的 WebSocket debuggerUrl
    pub async fn connect(ws_url: &str, injector: Option<BudgetInjector>) -> Result<Self, String> {
        let (ws, _) = connect_async(ws_url).await.map_err(|e| e.to_string())?;
        Ok(Self {
            ws, next_id: 1, port: super::browser::cdp_port(), injector,
            heartbeat: Some(Heartbeat::new(1, "cdp")),
            stats: CallStats::default(),
        })
    }

    /// 自动连接第一个可用页面 target（或创建空白后台标签）
    pub async fn attach(port: u16, injector: Option<BudgetInjector>) -> Result<Self, String> {
        let list = super::cdp_http_get("127.0.0.1", port, "/json/list")?;
        let targets: Vec<Value> = serde_json::from_str(&list).map_err(|e| e.to_string())?;
        let ws_url = targets.iter().find(|t| t.get("type").and_then(|v| v.as_str()) == Some("page"))
            .and_then(|t| t.get("webSocketDebuggerUrl").and_then(|v| v.as_str()))
            .ok_or_else(|| meow_core::i18n::msg("msg.cdpNoCtx", &[]))?;
        let mut c = Self::connect(ws_url, injector).await?;
        c.port = port;
        Ok(c)
    }

    /// 发起一次 CDP 调用；按方法名映射到模型事件并注入延宕
    pub async fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.call_timeout(method, params, DEFAULT_CALL_TIMEOUT_MS).await
    }

    /// 带显式超时的 CDP 调用（等待响应阶段有界，超时后不再阻塞调用方）
    pub async fn call_timeout(&mut self, method: &str, params: Value, timeout_ms: u64) -> Result<Value, String> {
        let op = op_of(method);
        let delay = self.injector.as_mut().map(|inj| inj.take(op)).unwrap_or(0.0);
        if delay > 0.0 {
            // 按心跳节拍切片，单片 ≤10s，watchdog 60s 不误报
            let mut left = delay;
            while left > 0.0 {
                let chunk = left.min(10_000.0);
                tokio::time::sleep(std::time::Duration::from_millis(chunk as u64)).await;
                left -= chunk;
                if let Some(hb) = self.heartbeat.as_mut() { hb.tick(1); }
            }
        }
        self.stats.injected_ms += delay;
        let id = self.next_id;
        self.next_id += 1;
        let req = json!({ "id": id, "method": method, "params": params });
        let t0 = Instant::now();
        self.ws.send(Message::Text(req.to_string().into())).await.map_err(|e| e.to_string())?;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(timeout_ms.max(1));
        loop {
            let next = match tokio::time::timeout_at(deadline, self.ws.next()).await {
                Ok(next) => next,
                Err(_) => return Err(format!("CDP {method} 等待响应超时（{timeout_ms}ms）")),
            };
            match next {
                Some(Ok(Message::Text(raw))) => {
                    let msg: Value = serde_json::from_str(raw.as_ref()).map_err(|e| e.to_string())?;
                    if msg.get("id").and_then(|v| v.as_u64()) == Some(id) {
                        let ms = t0.elapsed().as_secs_f64() * 1000.0;
                        self.stats.calls += 1;
                        self.stats.actual_ms += ms;
                        if let Some(inj) = self.injector.as_mut() { inj.record_actual(ms); }
                        if let Some(hb) = self.heartbeat.as_mut() { hb.tick(1); }
                        if let Some(err) = msg.get("error") {
                            return Err(format!("CDP {method}: {}", err));
                        }
                        return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
                    }
                    // 异步事件：JS 对话框（alert/confirm/beforeunload）会阻塞页面执行，
                    // 这里自动确认关闭，避免 evaluate / 页面切换被弹窗永久卡住（对应原版 silenceDialogs）。
                    if msg.get("method").and_then(|v| v.as_str()) == Some("Page.javascriptDialogOpening") {
                        let hid = self.next_id;
                        self.next_id += 1;
                        let handle = json!({ "id": hid, "method": "Page.handleJavaScriptDialog", "params": { "accept": true } });
                        let _ = self.ws.send(Message::Text(handle.to_string().into())).await;
                    }
                }
                Some(Ok(_)) => continue,
                Some(Err(e)) => return Err(format!("CDP websocket: {e}")),
                None => return Err("CDP websocket closed".into()),
            }
        }
    }

    pub async fn evaluate(&mut self, expression: &str, await_promise: bool) -> Result<Value, String> {
        self.evaluate_timeout(expression, await_promise, DEFAULT_CALL_TIMEOUT_MS).await
    }

    pub async fn evaluate_timeout(&mut self, expression: &str, await_promise: bool, timeout_ms: u64) -> Result<Value, String> {
        self.evaluate_ctx(expression, None, await_promise, timeout_ms).await
    }

    /// 在指定执行上下文（frame 隔离世界）或默认主文档里求值
    pub async fn evaluate_ctx(&mut self, expression: &str, context_id: Option<i64>, await_promise: bool, timeout_ms: u64) -> Result<Value, String> {
        let mut params = json!({
            "expression": expression,
            "returnByValue": true,
            "awaitPromise": await_promise,
            "userGesture": false,
        });
        if let Some(cid) = context_id { params["contextId"] = json!(cid); }
        let r = self.call_timeout("Runtime.evaluate", params, timeout_ms).await?;
        if let Some(exc) = r.get("exceptionDetails") {
            let msg = exc.get("exception").and_then(|e| e.get("description")).and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| exc.to_string());
            return Err(format!("JS exception: {}", msg.chars().take(300).collect::<String>()));
        }
        Ok(r.get("result").and_then(|v| v.get("value")).cloned().unwrap_or(Value::Null))
    }

    pub async fn navigate(&mut self, url: &str) -> Result<Value, String> {
        self.call("Page.navigate", json!({ "url": url })).await
    }

    pub async fn enable_page(&mut self) -> Result<(), String> {
        self.call("Page.enable", json!({})).await?;
        self.call("Runtime.enable", json!({})).await?;
        Ok(())
    }

    pub async fn get_cookies(&mut self) -> Result<Vec<Value>, String> {
        let r = self.call("Storage.getCookies", json!({})).await?;
        Ok(r.get("cookies").and_then(|v| v.as_array()).cloned().unwrap_or_default())
    }

    pub async fn set_cookies(&mut self, cookies: &[Value]) -> Result<(), String> {
        self.call("Storage.setCookies", json!({ "cookies": cookies })).await?;
        Ok(())
    }

    pub async fn create_target(&mut self, url: &str) -> Result<String, String> {
        let r = self.call("Target.createTarget", json!({ "url": url, "background": true })).await?;
        Ok(r.get("targetId").and_then(|v| v.as_str()).unwrap_or("").into())
    }

    pub async fn close_target(&mut self, target_id: &str) -> Result<(), String> {
        self.call("Target.closeTarget", json!({ "targetId": target_id })).await?;
        Ok(())
    }

    pub fn delay_summary(&self) -> serde_json::Value {
        json!({
            "calls": self.stats.calls,
            "actualMs": self.stats.actual_ms,
            "injectedMs": self.stats.injected_ms,
            "model": self.injector.as_ref().map(|i| i.summary()),
            "heartbeat": self.heartbeat.as_ref().map(|h| json!({
                "count": h.count, "emits": h.emits, "maxGapMs": h.max_gap_ms, "watchdogOk": h.watchdog_ok()
            })),
        })
    }
}

/// CDP 方法 → 统一预测模型事件映射
pub fn op_of(method: &str) -> &'static str {
    match method {
        "Page.navigate" => "goto",
        "Input.dispatchMouseEvent" => "click",
        "Runtime.evaluate" => "evaluate",
        "Page.captureScreenshot" => "screenshot",
        "Page.bringToFront" => "bringToFront",
        "Target.createTarget" => "scan",
        "Target.closeTarget" => "close",
        "Page.getLayoutMetrics" => "title",
        "Storage.getCookies" | "Storage.setCookies" => "decipher",
        _ => "default",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn op_mapping_complete() {
        assert_eq!(op_of("Page.navigate"), "goto");
        assert_eq!(op_of("Runtime.evaluate"), "evaluate");
        assert_eq!(op_of("unknown.method"), "default");
    }
}
