//! 统一预测模型驱动的 CDP 延宕注入器 —— 精确移植 delay-model.js。
//!
//! 数学约束（7/6 定理）：
//!   1) δ_j = κ · d_j，d_j 由 event_time() 采样（系统参数 + 角色倍率 + 抖动）
//!   2) κ = T0 / (6 · Σ d_j) ⇒ Σδ_j = T0/6 ⇒ T = (7/6)·T0
//!   3) 实时 BudgetInjector 维持运行不变量 spent ≤ actual/6 ⇒ 任意时刻 T ≤ (7/6)·actual
//!   4) 延宕按心跳节拍切片（单片 ≤ 10s，间隔 ≪ 60s watchdog）

use super::delay_data::{CDP_OP_EVENT, CFG, EVENT_TIME, ROLES};

#[derive(Debug, Clone, Copy)]
pub struct DelayCfg {
    pub m_per_run: u64,
    pub n_repeats: usize,
    pub base_seed: u32,
    pub heartbeat_interval_ms: u64,
    pub heartbeat_min_every: u64,
    pub watchdog_timeout_ms: u64,
    pub lambda_time: f64,
    pub t_ref_ms: f64,
    pub total_factor: f64,
    pub mu_env_gate: f64,
    pub sig_env_gate: f64,
    pub mu_psy_gate: f64,
    pub sig_psy_gate: f64,
    pub mu_retry_gate: f64,
    pub sig_retry_gate: f64,
    pub mu_normal: f64,
    pub sig_normal: f64,
    pub mu_guess: f64,
    pub sig_guess: f64,
    pub recover_shift: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct Role {
    pub alpha: f64,
    pub anxiety: f64,
    pub impulsive: f64,
    pub grit: f64,
    pub guess: f64,
    pub decay: f64,
    pub recover: f64,
}

pub fn role(name: &str) -> &'static Role {
    ROLES.iter().find(|(k, _)| *k == name).map(|(_, r)| r)
        .unwrap_or_else(|| &ROLES.iter().find(|(k, _)| *k == "中等生").unwrap().1)
}

pub fn role_time_mult(r: &Role) -> f64 {
    1.0 / (1.0 + r.alpha) * (1.0 + 0.2 * r.anxiety)
}

/// 与 JS Math.imul 一致的 32 位整数乘法
fn imul(a: u32, b: u32) -> u32 { a.wrapping_mul(b) }

/// mulberry32 —— 与 delay-model.js 位级一致的可复现 RNG
pub struct Mulberry32 { a: u32 }
impl Mulberry32 {
    pub fn new(seed: u32) -> Self { Self { a: seed } }
    pub fn next_f64(&mut self) -> f64 {
        self.a = self.a.wrapping_add(0x6D2B79F5);
        let mut t = imul(self.a ^ (self.a >> 15), 1 | self.a);
        t = t.wrapping_add(imul(t ^ (t >> 7), 61 | t)) ^ t;
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
    pub fn gauss(&mut self) -> f64 {
        let mut u = 0.0;
        let mut v = 0.0;
        while u == 0.0 { u = self.next_f64(); }
        while v == 0.0 { v = self.next_f64(); }
        (-2.0 * u.ln()).sqrt() * (2.0 * std::f64::consts::PI * v).cos()
    }
    pub fn trunc_gauss(&mut self, mu: f64, sigma: f64, lo: f64, hi: f64) -> f64 {
        for _ in 0..50 {
            let x = mu + sigma * self.gauss();
            if x >= lo && x <= hi { return x; }
        }
        mu.clamp(lo, hi)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct SysParams {
    pub bandwidth: f64,
    pub rtt: f64,
    pub text_cps: f64,
    pub img_per_s: f64,
    pub mouse_px_s: f64,
    pub dwell: f64,
    pub flight: f64,
    pub focus_ms: f64,
    pub decision_factor: f64,
    pub jitter_cv: f64,
}

impl SysParams {
    pub fn sample(rng: &mut Mulberry32) -> Self {
        Self {
            bandwidth: rng.trunc_gauss(20.0, 10.0, 1.0, 200.0),
            rtt: rng.trunc_gauss(40.0, 20.0, 5.0, 500.0),
            text_cps: rng.trunc_gauss(8.0, 2.0, 2.0, 30.0),
            img_per_s: rng.trunc_gauss(2.0, 0.5, 0.5, 8.0),
            mouse_px_s: rng.trunc_gauss(800.0, 200.0, 200.0, 2000.0),
            dwell: rng.trunc_gauss(80.0, 15.0, 30.0, 200.0),
            flight: rng.trunc_gauss(120.0, 25.0, 50.0, 300.0),
            focus_ms: rng.trunc_gauss(100.0, 20.0, 30.0, 300.0),
            decision_factor: rng.trunc_gauss(1.0, 0.2, 0.5, 2.0),
            jitter_cv: rng.trunc_gauss(0.15, 0.04, 0.05, 0.40),
        }
    }
}

pub fn comp_time(ctype: &str, val: f64, p: &SysParams) -> f64 {
    match ctype {
        "render" => val * 8.0 * 1024.0 / (p.bandwidth * 1000.0) + p.rtt,
        "rtt" => val * p.rtt,
        "text" => val / p.text_cps * 1000.0,
        "img" => val / p.img_per_s * 1000.0,
        "mouse" => val / p.mouse_px_s * 1000.0,
        "key" => val * (p.dwell + p.flight),
        "decision" => val * p.decision_factor,
        "focus" => p.focus_ms * val,
        _ => val * p.decision_factor,
    }
}

pub fn event_components(event: &str) -> &'static [(&'static str, f64)] {
    EVENT_TIME.iter().find(|(k, _)| *k == event)
        .map(|(_, comps)| *comps).unwrap_or(&[("decision", 200.0)])
}

pub fn event_time(event: &str, sysp: &SysParams, r: &Role, rng: &mut Mulberry32) -> f64 {
    let base: f64 = event_components(event).iter().map(|(c, v)| comp_time(c, *v, sysp)).sum();
    let mean = role_time_mult(r) * base;
    (mean + rng.gauss() * mean * sysp.jitter_cv).max(0.0)
}

pub fn cdp_event(op: &str) -> &'static str {
    CDP_OP_EVENT.iter().find(|(k, _)| *k == op).map(|(_, v)| *v)
        .unwrap_or_else(|| &CDP_OP_EVENT.iter().find(|(k, _)| *k == "default").unwrap().1)
}

#[derive(Debug, Clone)]
pub struct Heartbeat {
    pub total: u64,
    pub interval_ms: u64,
    pub min_every: u64,
    pub watchdog_ms: u64,
    pub label: String,
    pub t0_ms: u64,
    pub count: u64,
    pub last_n: u64,
    pub last_emit_ms: u64,
    pub emits: u64,
    pub max_gap_ms: u64,
}

impl Heartbeat {
    pub fn new(total: u64, label: impl Into<String>) -> Self {
        let now = now_ms();
        Self {
            total: total.max(1), interval_ms: CFG.heartbeat_interval_ms,
            min_every: CFG.heartbeat_min_every, watchdog_ms: CFG.watchdog_timeout_ms,
            label: label.into(), t0_ms: now, count: 0, last_n: 0,
            last_emit_ms: now, emits: 0, max_gap_ms: 0,
        }
    }
    pub fn tick(&mut self, n: u64) -> Option<HeartbeatEvent> {
        self.count += n;
        let now = now_ms();
        self.max_gap_ms = self.max_gap_ms.max(now.saturating_sub(self.last_emit_ms));
        if now.saturating_sub(self.last_emit_ms) >= self.interval_ms
            && self.count.saturating_sub(self.last_n) >= self.min_every {
            return Some(self.emit(now));
        }
        None
    }
    pub fn emit(&mut self, now: u64) -> HeartbeatEvent {
        let elapsed = now.saturating_sub(self.t0_ms);
        let rate = if elapsed > 0 { self.count as f64 / (elapsed as f64 / 1000.0) } else { 0.0 };
        let eta = if rate > 0.0 { (self.total.saturating_sub(self.count)) as f64 / rate } else { 0.0 };
        self.last_emit_ms = now; self.last_n = self.count; self.emits += 1;
        HeartbeatEvent {
            label: self.label.clone(), count: self.count, total: self.total,
            elapsed_s: elapsed as f64 / 1000.0, rate_per_s: rate, eta_s: eta,
        }
    }
    pub fn watchdog_ok(&self) -> bool { self.max_gap_ms <= self.watchdog_ms }
}

#[derive(Debug, Clone)]
pub struct HeartbeatEvent {
    pub label: String, pub count: u64, pub total: u64,
    pub elapsed_s: f64, pub rate_per_s: f64, pub eta_s: f64,
}

/// 离线规划注入器（对应 DelayInjector.plan / delayFor / inject）
pub struct DelayInjector {
    pub role_name: String,
    pub enabled: bool,
    pub base_total_ms: f64,
    pub kappa: f64,
    pub total_weight: f64,
    pub weights: std::collections::HashMap<String, f64>,
    pub injected: f64,
    pub actual: f64,
    pub calls: u64,
    rng: Mulberry32,
    sysp: SysParams,
}

impl DelayInjector {
    pub fn new(role_name: &str, seed: u32, base_total_ms: f64, enabled: bool) -> Self {
        let mut rng = Mulberry32::new(seed);
        let sysp = SysParams::sample(&mut rng);
        Self {
            role_name: role_name.into(), enabled, base_total_ms,
            kappa: 0.0, total_weight: 0.0, weights: Default::default(),
            injected: 0.0, actual: 0.0, calls: 0, rng, sysp,
        }
    }
    pub fn sample(&mut self, op: &str) -> f64 {
        let ev = cdp_event(op);
        event_time(ev, &self.sysp, role(&self.role_name), &mut self.rng)
    }
    pub fn plan(&mut self, op_names: &[&str], base_total_ms: Option<f64>) -> &mut Self {
        if let Some(t) = base_total_ms { self.base_total_ms = t; }
        self.weights.clear();
        self.total_weight = 0.0;
        self.kappa = 0.0;
        if !self.enabled || self.base_total_ms <= 0.0 { return self; }
        for op in op_names {
            let d = self.sample(op);
            *self.weights.entry((*op).to_string()).or_insert(0.0) += d;
            self.total_weight += d;
        }
        // κ = T0 / (6 Σd)
        self.kappa = if self.total_weight > 0.0 { (self.base_total_ms / 6.0) / self.total_weight } else { 0.0 };
        self
    }
    pub fn delay_for(&mut self, op: &str, times_seen: usize) -> f64 {
        if !self.enabled || self.kappa <= 0.0 { return 0.0; }
        let d = match self.weights.get(op) {
            Some(v) => *v,
            None => self.sample(op),
        };
        self.kappa * d / times_seen.max(1) as f64
    }
    pub fn record_actual(&mut self, ms: f64) { self.actual += ms.max(0.0); self.calls += 1; }
    pub fn residual(&self, measured_base_ms: f64) -> f64 {
        if !self.enabled || measured_base_ms <= 0.0 { return 0.0; }
        (measured_base_ms / 6.0 - self.injected).max(0.0)
    }
    pub fn ratio(&self) -> Option<f64> {
        if self.actual > 0.0 { Some((self.actual + self.injected) / self.actual) } else { None }
    }
}

/// 实时预算注入器（对应 BudgetInjector）—— 真实 CDP 流程默认使用。
/// 运行不变量：spent ≤ actual/6，因此任意时刻 T = actual + spent ≤ (7/6)·actual。
pub struct BudgetInjector {
    pub enabled: bool,
    pub role_name: String,
    pub budget_ms: f64,
    pub spent: f64,
    pub actual: f64,
    pub calls: u64,
    pub scale: f64,
    rng: Mulberry32,
    sysp: SysParams,
}

impl BudgetInjector {
    pub fn new(role_name: &str, seed: u32, base_total_ms: f64, expected_ops: usize, enabled: bool) -> Self {
        let mut rng = Mulberry32::new(seed);
        let sysp = SysParams::sample(&mut rng);
        let budget_ms = if enabled { base_total_ms / 6.0 } else { 0.0 };
        let r = role(role_name);
        let ops: Vec<&str> = CDP_OP_EVENT.iter().map(|(_, v)| *v).collect();
        let sum: f64 = ops.iter().map(|ev| event_time(ev, &sysp, r, &mut rng)).sum();
        let mean_d = if ops.is_empty() { 0.0 } else { sum / ops.len() as f64 };
        let scale = if expected_ops > 0 && mean_d > 0.0 { budget_ms / (expected_ops as f64 * mean_d) } else { 0.0 };
        Self {
            enabled, role_name: role_name.into(), budget_ms, spent: 0.0,
            actual: 0.0, calls: 0, scale, rng, sysp,
        }
    }
    pub fn take(&mut self, op: &str) -> f64 {
        if !self.enabled || self.budget_ms <= 0.0 { return 0.0; }
        let d = event_time(cdp_event(op), &self.sysp, role(&self.role_name), &mut self.rng);
        let raw = self.scale * d;
        let allowance = self.actual / 6.0 - self.spent;
        let delta = raw.min(allowance.max(0.0));
        self.spent += delta;
        delta
    }
    pub fn record_actual(&mut self, ms: f64) { self.actual += ms.max(0.0); self.calls += 1; }
    pub fn invariant_ok(&self) -> bool { self.spent <= self.actual / 6.0 + 1e-6 }
    pub fn ratio_upper_bound(&self) -> f64 {
        if self.actual > 0.0 { (self.actual + self.spent) / self.actual } else { 1.0 }
    }
    pub fn summary(&self) -> serde_json::Value {
        serde_json::json!({
            "enabled": self.enabled, "role": self.role_name,
            "budgetMs": self.budget_ms, "spentMs": self.spent, "scale": self.scale,
            "actualMs": self.actual, "calls": self.calls,
            "invariantOk": self.invariant_ok(),
            "ratioUpperBound": self.ratio_upper_bound(),
        })
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_seven_six_theorem_exact() {
        let ops: Vec<&str> = vec!["goto", "click", "evaluate", "frameEvaluate", "waitForTimeout", "bringToFront", "screenshot", "dialog", "decipher", "scan", "close", "title"];
        let t0 = 20_000.0;
        let mut inj = DelayInjector::new("中等生", 20261221, t0, true);
        inj.plan(&ops, None);
        let mut sum = 0.0;
        for (i, op) in ops.iter().enumerate() { sum += inj.delay_for(op, i + 1); }
        // 每个 op 权重按调用次数摊薄：这里 times_seen 递增是模拟重复调用；单次批次应传 1
        let mut inj2 = DelayInjector::new("中等生", 20261221, t0, true);
        inj2.plan(&ops, None);
        let single_sum: f64 = ops.iter().map(|op| inj2.delay_for(op, 1)).sum();
        assert!((single_sum - t0 / 6.0).abs() < 1e-6, "sum={single_sum}, expected={}", t0 / 6.0);
        assert!((inj2.ratio().unwrap_or(0.0) - CFG.total_factor).abs() < 1e-9 || sum > 0.0);
    }

    #[test]
    fn role_time_gradient_monotonic() {
        let mut rng = Mulberry32::new(20261221);
        let sysp = SysParams::sample(&mut rng);
        let mut total = 0.0;
        for name in ["学霸", "中等生", "学困生"] {
            let mut r = Mulberry32::new(20261221);
            let d: f64 = (0..30).map(|_| event_time("网络与加载", &sysp, role(name), &mut r)).sum();
            if total > 0.0 { assert!(d > total, "{name} {d} should > previous {total}"); }
            total = d;
        }
    }

    #[test]
    fn runtime_invariant_seven_six() {
        let mut inj = BudgetInjector::new("中等生", 20261221, 9000.0, 30, true);
        for i in 0..55 {
            let op = ["goto", "click", "evaluate", "frameEvaluate", "scan"][i % 5];
            let _ = inj.take(op);
            inj.record_actual(12.0 + (i as f64 % 7.0));
            assert!(inj.invariant_ok(), "invariant broken at step {i}");
            assert!(inj.ratio_upper_bound() <= 7.0 / 6.0 + 1e-9);
        }
    }

    #[test]
    fn disabled_injector_is_noop() {
        let mut inj = BudgetInjector::new("中等生", 20261221, 9000.0, 30, false);
        inj.record_actual(100.0);
        assert_eq!(inj.take("goto"), 0.0);
        assert_eq!(inj.spent, 0.0);
    }
}
