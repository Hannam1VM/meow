//! 守护进程事件总线：把原版 webContents.send('progress' / 'result-stream' / 'progress-heartbeat' ...)
//! 统一为广播通道，原生 WebView 壳与移动端 Web 控制台订阅后转发到前端。
use serde_json::{json, Value};
use tokio::sync::broadcast;

const CAP: usize = 256;

static BUS: std::sync::OnceLock<broadcast::Sender<Value>> = std::sync::OnceLock::new();

pub fn sender() -> &'static broadcast::Sender<Value> {
    BUS.get_or_init(|| broadcast::channel(CAP).0)
}

pub fn subscribe() -> broadcast::Receiver<Value> {
    sender().subscribe()
}

pub fn emit(event: &str, payload: Value) {
    let _ = sender().send(json!({"event": event, "payload": payload}));
}

pub fn progress(done: u64, total: u64, label: &str) {
    emit("progress", json!({"done": done, "total": total, "label": label}));
}

pub fn heartbeat(label: &str, elapsed_ms: u64) {
    emit("progress-heartbeat", json!({"label": label, "elapsedMs": elapsed_ms}));
}

pub fn result_stream(result: Value, done: u64, total: u64) {
    emit("result-stream", json!({"result": result, "done": done, "total": total}));
}
