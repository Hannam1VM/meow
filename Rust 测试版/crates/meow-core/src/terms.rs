//! 用户条款 v1.1 闸门：先滚动读完全文 → 勾选同意 → 签名 → 主进程二次校验 → JSONL 本地留痕。
//! 与 main.js terms-status / terms-sign / termsGate 行为一致。
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const TERMS_VERSION: &str = "1.1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignatureRecord {
    pub ts: String,
    pub app_version: String,
    pub terms_version: String,
    pub signature: String,
    pub read_complete: bool,
    pub locale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TermsStatus {
    pub accepted: bool,
    pub version: String,
    pub count: usize,
    pub signed_versions: Vec<String>,
    pub log: String,
}

pub fn log_path() -> PathBuf { super::platform::user_data_dir().join("meow-terms-signatures.jsonl") }

pub fn read_records(path: &Path) -> Vec<SignatureRecord> {
    std::fs::read_to_string(path).ok().map(|s| {
        s.lines().filter(|l| !l.trim().is_empty())
            .filter_map(|l| serde_json::from_str::<SignatureRecord>(l).ok()).collect()
    }).unwrap_or_default()
}

pub fn terms_accepted(path: &Path) -> bool {
    read_records(path).iter().any(|r| {
        r.terms_version == TERMS_VERSION && r.read_complete && !r.signature.trim().is_empty()
    })
}

pub fn status(path: &Path) -> TermsStatus {
    let recs = read_records(path);
    let mut versions: Vec<String> = recs.iter().map(|r| r.terms_version.clone()).collect();
    versions.sort(); versions.dedup();
    TermsStatus {
        accepted: terms_accepted(path), version: TERMS_VERSION.into(),
        count: recs.len(), signed_versions: versions,
        log: path.to_string_lossy().into_owned(),
    }
}

/// 统一 IPC 响应：同时给出 ok / data / 顶层 accepted，供 WebView 与桌面壳共用。
pub fn status_response(path: &Path) -> serde_json::Value {
    let st = status(path);
    serde_json::json!({
        "ok": true,
        "accepted": st.accepted,
        "version": st.version,
        "data": st,
    })
}

/// 签署响应：原生写入失败时如实返回 ok=false，杜绝前端“假成功”导致条款反复弹出。
pub fn sign_response(path: &Path, payload: &serde_json::Value, app_version: &str) -> serde_json::Value {
    match sign(path, payload, app_version) {
        Ok(rec) => serde_json::json!({"ok": true, "data": {"record": rec, "accepted": true}}),
        Err(e) => serde_json::json!({"ok": false, "error": e, "accepted": false}),
    }
}

pub fn terms_gate(path: &Path) -> Result<(), &'static str> {
    if terms_accepted(path) { Ok(()) } else { Err("TERMS_REQUIRED") }
}

/// 主进程二次校验：必须 read_complete == true 且签名非空（≤80 字符）
pub fn sign(path: &Path, payload: &serde_json::Value, app_version: &str) -> Result<SignatureRecord, String> {
    let signature = payload.get("signature").and_then(|v| v.as_str())
        .unwrap_or("").trim().chars().take(80).collect::<String>();
    if signature.is_empty() { return Err("签名不能为空".into()); }
    if payload.get("readComplete").and_then(|v| v.as_bool()) != Some(true) {
        return Err("请先完整阅读用户条款".into());
    }
    let rec = SignatureRecord {
        ts: now_iso(), app_version: app_version.into(), terms_version: TERMS_VERSION.into(),
        signature, read_complete: true,
        locale: payload.get("locale").and_then(|v| v.as_str()).unwrap_or("").into(),
    };
    if let Some(p) = path.parent() { std::fs::create_dir_all(p).map_err(|e| e.to_string())?; }
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(path).map_err(|e| e.to_string())?;
    writeln!(f, "{}", serde_json::to_string(&rec).unwrap()).map_err(|e| e.to_string())?;
    Ok(rec)
}

fn now_iso() -> String {
    // 无 chrono 依赖：由系统时间换算 UTC ISO-8601
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    let days = secs / 86400;
    let rem = secs % 86400;
    let (y, m, d) = civil_from_days(days as i64);
    let (hh, mm, ss) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gate_and_signature() {
        let p = std::env::temp_dir().join(format!("meow-terms-test-{}.jsonl", std::process::id()));
        let _ = std::fs::remove_file(&p);
        assert_eq!(terms_gate(&p), Err("TERMS_REQUIRED"));
        assert!(sign(&p, &serde_json::json!({"signature":"me","readComplete":false}), "1.1.4-beta").is_err());
        assert!(sign(&p, &serde_json::json!({"signature":"me","readComplete":true,"locale":"zh-CN"}), "1.1.4-beta").is_ok());
        assert!(terms_gate(&p).is_ok());
        assert_eq!(status(&p).accepted, true);
        let _ = std::fs::remove_file(&p);
    }
}
