//! 全局三原则之：统一停止信号 + 最小等待（≤700ms 可见进度）。
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Serialize)]
pub struct JobStatus {
    pub active: bool,
    pub stopped: bool,
    pub kind: String,
    pub done: u64,
    pub total: u64,
    pub last_tick_ms: u64,
}

#[derive(Clone, Default)]
pub struct JobControl {
    stop_flag: Arc<AtomicBool>,
    active: Arc<AtomicBool>,
    done: Arc<AtomicU64>,
    total: Arc<AtomicU64>,
    kind: Arc<Mutex<String>>,
    last_tick_ms: Arc<AtomicU64>,
}

impl JobControl {
    pub fn new() -> Self { Self::default() }
    pub fn begin(&self, kind: &str, total: u64) {
        self.stop_flag.store(false, Ordering::SeqCst);
        self.active.store(true, Ordering::SeqCst);
        self.done.store(0, Ordering::SeqCst);
        self.total.store(total, Ordering::SeqCst);
        *self.kind.lock().unwrap() = kind.into();
        self.tick(0);
    }
    /// 对所有扫描 / 课程发现 / 批量提取一致生效
    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        self.active.store(false, Ordering::SeqCst);
    }
    pub fn is_stopped(&self) -> bool { self.stop_flag.load(Ordering::SeqCst) }
    pub fn progress(&self, done: u64, total: Option<u64>) {
        self.done.store(done, Ordering::SeqCst);
        if let Some(t) = total { self.total.store(t, Ordering::SeqCst); }
        self.tick(done);
    }
    pub fn tick(&self, n: u64) {
        use std::time::{SystemTime, UNIX_EPOCH};
        let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        self.last_tick_ms.store(ms, Ordering::SeqCst);
        let _ = n;
    }
    pub fn finish(&self) { self.active.store(false, Ordering::SeqCst); }
    pub fn current(&self) -> JobStatus {
        JobStatus {
            active: self.active.load(Ordering::SeqCst),
            stopped: self.is_stopped(),
            kind: self.kind.lock().unwrap().clone(),
            done: self.done.load(Ordering::SeqCst),
            total: self.total.load(Ordering::SeqCst),
            last_tick_ms: self.last_tick_ms.load(Ordering::SeqCst),
        }
    }
}

/// 最小等待原则：任何等待 ≤700ms 推送一次可见进度
pub const MIN_WAIT_TICK_MS: u64 = 700;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unified_stop_works() {
        let jc = JobControl::new();
        jc.begin("extract", 10);
        assert!(jc.current().active);
        jc.progress(3, None);
        assert_eq!(jc.current().done, 3);
        jc.stop();
        assert!(jc.is_stopped());
        assert!(!jc.current().active);
        assert!(MIN_WAIT_TICK_MS <= 700);
    }
}
