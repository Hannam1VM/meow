//! 反脚本侦测面板与马尔可夫时序引擎（对应 modules/detection/*）。
//! 保留 Δmin / CV / H / max(P_ij) / CUSUM / EWMA / Poisson χ² / KS / β / η / ε / σ 参数语义，
//! 并内嵌原版 JS 作为自检参照与浏览器端面板数据源。
use serde::Serialize;
use std::collections::HashMap;

pub const EMBEDDED_DETECTOR_JS: &str = include_str!("../../../assets/embedded/anti-script-detector.js");
pub const EMBEDDED_MARKOV_JS: &str = include_str!("../../../assets/embedded/markov-temporal.js");
pub const EMBEDDED_DELAY_MODEL_JS: &str = include_str!("../../../assets/embedded/delay-model.js");

#[derive(Debug, Clone, Serialize)]
pub struct DetectorParams {
    pub delta_min_ms: f64,
    pub cv_threshold: f64,
    pub h_threshold: f64,
    pub max_pj_threshold: f64,
    pub min_trans_samples: usize,
    pub cusum_k: f64,
    pub cusum_h: f64,
    pub ewma_lambda: f64,
    pub ewma_sigma_mult: f64,
    pub poisson_alpha: f64,
    pub ks_alpha: f64,
    pub w1: f64, pub w2: f64, pub w3: f64, pub w4: f64,
    pub block_threshold: f64,
    pub review_threshold: f64,
    pub baseline_mu_ms: f64,
    pub baseline_sigma_ms: f64,
    pub beta: f64, pub eta: f64, pub epsilon: f64,
}

impl Default for DetectorParams {
    fn default() -> Self {
        Self {
            delta_min_ms: 800.0, cv_threshold: 0.35, h_threshold: 2.0,
            max_pj_threshold: 0.8, min_trans_samples: 20,
            cusum_k: 0.5, cusum_h: 4.0, ewma_lambda: 0.2, ewma_sigma_mult: 3.0,
            poisson_alpha: 0.01, ks_alpha: 0.05,
            w1: 0.30, w2: 0.25, w3: 0.25, w4: 0.20,
            block_threshold: 0.6, review_threshold: 0.3,
            baseline_mu_ms: 3000.0, baseline_sigma_ms: 1500.0,
            beta: 1.0, eta: 0.5, epsilon: 0.35,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DetectionReport {
    pub n: usize,
    pub mu_ms: f64,
    pub sigma_ms: f64,
    pub cv: f64,
    pub delta_min_violations: usize,
    pub entropy_bits: f64,
    pub max_pij: f64,
    pub cusum_max: f64,
    pub ewma_max_z: f64,
    pub risk_score: f64,
    pub disposition: String,
}

fn mean(a: &[f64]) -> f64 { if a.is_empty() { 0.0 } else { a.iter().sum::<f64>() / a.len() as f64 } }
fn std(a: &[f64]) -> f64 {
    if a.len() < 2 { return 0.0; }
    let m = mean(a);
    (a.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (a.len() - 1) as f64).sqrt()
}
fn clamp(x: f64, lo: f64, hi: f64) -> f64 { x.clamp(lo, hi) }

pub fn analyze(intervals: &[f64], pages: &[String], p: &DetectorParams) -> DetectionReport {
    let mu = mean(intervals);
    let sigma = std(intervals);
    let cv = if mu > 0.0 { sigma / mu } else { 0.0 };
    let delta_min_violations = intervals.iter().filter(|&&d| d < p.delta_min_ms).count();

    // 页面序列熵 H（bit）
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for s in pages { *counts.entry(s.as_str()).or_insert(0) += 1; }
    let n = pages.len().max(1) as f64;
    let h_bits: f64 = -counts.values().map(|&c| {
        let prob = c as f64 / n;
        prob * prob.log2()
    }).sum::<f64>();

    // max(P_ij)
    let mut trans: HashMap<(&str, &str), usize> = HashMap::new();
    let mut row_totals: HashMap<&str, usize> = HashMap::new();
    for w in pages.windows(2) {
        *trans.entry((w[0].as_str(), w[1].as_str())).or_insert(0) += 1;
        *row_totals.entry(w[0].as_str()).or_insert(0) += 1;
    }
    let mut max_pij = 0.0_f64;
    for (&from, &tot) in row_totals.iter().filter(|(_, &tot)| tot >= p.min_trans_samples) {
        for (key, &c) in trans.iter().filter(|((a, _), _)| *a == from) {
            let _ = key;
            max_pij = max_pij.max(c as f64 / tot as f64);
        }
    }

    // CUSUM（对数间隔稳定方差）
    let sigma0 = p.baseline_sigma_ms.max(1.0);
    let mu0 = p.baseline_mu_ms.max(1.0);
    let k = p.cusum_k * sigma0;
    let h = p.cusum_h * sigma0;
    let mut cusum_pos = 0.0_f64;
    let mut cusum_max = 0.0_f64;
    for &d in intervals {
        let x = (d.max(1.0)).ln() * mu0 / sigma0;
        cusum_pos = (cusum_pos + x - mu0 - k).max(0.0);
        cusum_max = cusum_max.max(cusum_pos);
        if cusum_pos > h { cusum_pos = 0.0; }
    }

    // EWMA 3σ_z
    let mut z = 0.0_f64;
    let mut ewma_max_z = 0.0_f64;
    for &d in intervals {
        z = p.ewma_lambda * d + (1.0 - p.ewma_lambda) * z;
        let sz = sigma0 * (p.ewma_lambda / (2.0 - p.ewma_lambda)).sqrt();
        ewma_max_z = ewma_max_z.max((z - mu0).abs() / sz.max(1e-6));
    }

    // CV < 0.35 过于规律 → 可疑；Δmin 违规直接判可疑
    let s1 = if delta_min_violations > 0 { 1.0 } else { clamp((p.cv_threshold - cv).max(0.0) / p.cv_threshold, 0.0, 1.0) };
    let s2 = clamp((p.h_threshold - h_bits).max(0.0) / p.h_threshold, 0.0, 1.0);
    let s3 = clamp((max_pij - p.max_pj_threshold).max(0.0) / (1.0 - p.max_pj_threshold).max(1e-6), 0.0, 1.0);
    let s4 = clamp(cusum_max / h.max(1e-6), 0.0, 1.0).max(
        clamp((ewma_max_z - p.ewma_sigma_mult).max(0.0) / p.ewma_sigma_mult, 0.0, 1.0));
    let risk = p.w1 * s1 + p.w2 * s2 + p.w3 * s3 + p.w4 * s4;
    let disposition = if risk >= p.block_threshold { "block" }
        else if risk >= p.review_threshold { "review" } else { "pass" }.to_string();

    DetectionReport {
        n: intervals.len(), mu_ms: mu, sigma_ms: sigma, cv, delta_min_violations,
        entropy_bits: h_bits, max_pij, cusum_max, ewma_max_z, risk_score: risk, disposition,
    }
}

/// softmax(-β·cost + η·sim) + ε-平滑，保证转移矩阵严格正、不可约且 max(P_ij) < 0.8
pub fn smoothed_transition(cost: &[f64], sim: &[f64], p: &DetectorParams) -> Vec<f64> {
    let n = cost.len().max(1);
    let mut logits: Vec<f64> = (0..n).map(|i| {
        -p.beta * cost.get(i).copied().unwrap_or(0.0) + p.eta * sim.get(i).copied().unwrap_or(0.0)
    }).collect();
    let max_l = logits.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    for l in &mut logits { *l = (*l - max_l).exp(); }
    let sum: f64 = logits.iter().sum();
    for l in &mut logits { *l = *l / sum; }
    let eps = p.epsilon.clamp(0.0, 0.99);
    logits.iter().map(|v| (1.0 - eps) * v + eps / n as f64).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn smoothed_markov_ergodic() {
        let p = DetectorParams::default();
        let t = smoothed_transition(&[1.0, 2.0, 100.0], &[0.5, 0.2, 0.1], &p);
        assert_eq!(t.len(), 3);
        assert!(t.iter().all(|&v| v > 0.0));
        assert!(t.iter().all(|&v| v < 0.8));
        assert!((t.iter().sum::<f64>() - 1.0).abs() < 1e-9);
    }
    #[test]
    fn rhythmic_script_scores_higher_than_human_like() {
        let p = DetectorParams::default();
        let script = analyze(&vec![50.0; 40], &vec!["a".into(); 41], &p);
        let human = analyze(&(0..40).map(|i| 3000.0 + ((i * 137) % 1800) as f64 - 900.0).collect::<Vec<_>>(),
            &["a".into(), "b".into(), "c".into(), "d".into(), "e".into(), "f".into()]
                .iter().cycle().take(41).cloned().collect::<Vec<_>>(), &p);
        assert!(script.risk_score > human.risk_score);
        assert_eq!(script.disposition, "block");
        assert_eq!(human.disposition, "pass");
    }
}
