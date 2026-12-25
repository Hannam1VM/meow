//! 字体反混淆：优先使用缓存 map.json（离线降级，零 Python 依赖），
//! 可选调用原版 decipher.py 通过 stdin JSON 解密新字体。
use serde_json::Value;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::io::Write;

pub struct FontDecipher {
    pub font_dir: PathBuf,
    pub decipher_py: Option<PathBuf>,
}

impl Default for FontDecipher {
    fn default() -> Self {
        Self { font_dir: PathBuf::from("fonts"), decipher_py: None }
    }
}

impl FontDecipher {
    pub fn cached_maps(&self) -> Vec<(String, Value)> {
        let mut out = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&self.font_dir) {
            for e in entries.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) == Some("json")
                    && p.file_name().and_then(|s| s.to_str()).map(|s| s.contains(".map.")).unwrap_or(false) {
                    if let Ok(raw) = std::fs::read_to_string(&p) {
                        if let Ok(v) = serde_json::from_str(&raw) { out.push((p.to_string_lossy().into_owned(), v)); }
                    }
                }
            }
        }
        out
    }

    /// 对应 core.js applyMapDeep(obj, map)
    pub fn apply_map_deep(&self, obj: &mut Value, map: &Value) {
        match obj {
            Value::String(s) => {
                let mut out = String::with_capacity(s.len());
                for ch in s.chars() {
                    let key = format!("{:04x}", ch as u32);
                    let mapped = map.get(&key).or_else(|| map.get(&ch.to_string()))
                        .and_then(|v| v.as_str()).map(|s| s.to_string());
                    out.push_str(&mapped.unwrap_or(ch.to_string()));
                }
                *s = out;
            }
            Value::Array(a) => for v in a { self.apply_map_deep(v, map); },
            Value::Object(o) => for v in o.values_mut() { self.apply_map_deep(v, map); },
            _ => {}
        }
    }

    pub fn looks_garbled(s: &str) -> bool {
        let garbled = Self::garbled_chars(s);
        let total = s.chars().filter(|c| !c.is_whitespace()).count().max(1);
        garbled as f64 / total as f64 > 0.25
    }

    pub fn garbled_chars(s: &str) -> usize {
        s.chars().filter(|c| {
            let u = *c as u32;
            (0xE000..=0xF8FF).contains(&u) || (0xF0000..=0x10FFFF).contains(&u)
        }).count()
    }

    pub fn readability(s: &str) -> f64 {
        let total = s.chars().filter(|c| !c.is_whitespace()).count();
        if total == 0 { return 0.0; }
        let good = s.chars().filter(|c| c.is_ascii_alphanumeric() || c.is_ascii_punctuation() || ('\u{4E00}'..='\u{9FFF}').contains(c)).count();
        good as f64 / total as f64
    }

    /// 半 Rust 半 Python：调用原版 resources/decipher/decipher.py 解密新字体
    /// stdin: {"font_base64": "..."}，stdout: {"ok":true,"map":{...}}
    pub fn decipher_with_python(&self, payload: &Value, timeout_ms: u64) -> Option<Value> {
        let py_script = self.decipher_py.as_ref()?;
        let dir = py_script.parent()?;
        if !py_script.is_file() || !dir.join("ref_bits.npy").is_file() || !dir.join("ref_chars.json").is_file() {
            return None;
        }
        let py = find_python()?;
        let mut child = Command::new(&py).arg(py_script)
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().ok()?;
        if let Some(mut stdin) = child.stdin.take() {
            let mut line = serde_json::to_string(payload).ok()?;
            line.push('\n');
            stdin.write_all(line.as_bytes()).ok()?;
        }
        let out = std::thread::spawn(move || {
            use std::io::Read;
            let mut s = String::new();
            if let Some(mut stdout) = child.stdout.take() { let _ = stdout.read_to_string(&mut s); }
            let _ = child.wait();
            s
        });
        let start = std::time::Instant::now();
        while start.elapsed().as_millis() < timeout_ms as u128 {
            if out.is_finished() {
                let raw = out.join().ok()?;
                return serde_json::from_str(&raw).ok();
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        None
    }

    /// 查找字体缓存文件（对应 core.js cachedFontB64s）
    pub fn cached_font_files(&self) -> Vec<PathBuf> {
        std::fs::read_dir(&self.font_dir).ok().map(|rd| rd.flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().and_then(|s| s.to_str()).map(|e| e == "b64" || e == "ttf" || e == "woff" || e == "woff2").unwrap_or(false))
            .collect()).unwrap_or_default()
    }
}

/// 查找可用的 Python 3（CX_PYTHON → WorkBuddy 内置 → PATH）
pub fn find_python() -> Option<String> {
    use std::path::Path;
    if let Ok(p) = std::env::var("CX_PYTHON") {
        if Path::new(&p).is_file() { return Some(p); }
    }
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let base = Path::new(&home).join(".workbuddy/binaries/python/versions");
        if let Ok(rd) = std::fs::read_dir(&base) {
            let mut dirs: Vec<_> = rd.flatten().map(|e| e.path()).collect();
            dirs.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
            for d in dirs {
                for name in ["python.exe", "python3.exe", "python"] {
                    let p = d.join(name);
                    if p.is_file() { return Some(p.to_string_lossy().into_owned()); }
                }
            }
        }
    }
    for name in ["python", "python3", "py"] {
        if let Ok(out) = Command::new(name).args(["-c", "import sys;print(sys.executable)"]).output() {
            if out.status.success() && !out.stdout.is_empty() {
                return Some(String::from_utf8_lossy(&out.stdout).trim().to_string());
            }
        }
    }
    None
}

/// 将原版 Python 解密器与参考位图部署到 userData/decipher/（按需，不占安装包）
pub fn deploy_decipher_assets() -> Option<PathBuf> {
    let dest = meow_core::platform::user_data_dir().join("decipher");
    std::fs::create_dir_all(&dest).ok()?;
    let candidates = [
        PathBuf::from("assets/optional/decipher"),
        PathBuf::from("decipher"),
        PathBuf::from("ui/resources/decipher"),
        PathBuf::from("resources/decipher"),
        std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("decipher"))).unwrap_or_default(),
        PathBuf::from("C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop/resources/decipher"),
    ];
    let mut src = None;
    for c in candidates { if c.join("decipher.py").is_file() { src = Some(c); break; } }
    let src = src?;
    for name in ["decipher.py", "ref_chars.json", "ref_bits.npy"] {
        let s = src.join(name);
        let d = dest.join(name);
        // decipher.py 必须覆盖旧版本：旧版依赖 Pillow 且缓存优先，新版为通用动态轮廓解密
        if s.is_file() && (name == "decipher.py" || !d.is_file()) {
            std::fs::copy(&s, &d).ok()?;
        }
    }
    Some(dest.join("decipher.py"))
}

pub fn default_font_dir() -> PathBuf {
    let dir = meow_core::platform::user_data_dir().join("fonts");
    let _ = std::fs::create_dir_all(&dir);
    // 首次启动从内嵌 UI 的 fonts/ 导入既有 map.json 与 ttf 缓存
    let base = meow_core::platform::user_data_dir();
    if let Ok(rd) = std::fs::read_dir(&base) {
        for e in rd.flatten() {
            let name = e.file_name();
            if !name.to_string_lossy().starts_with("ui-") { continue; }
            let ui_fonts = e.path().join("fonts");
            if let Ok(frd) = std::fs::read_dir(&ui_fonts) {
                for fe in frd.flatten() {
                    let p = fe.path();
                    let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if (fname.contains(".map.json") || fname.ends_with(".ttf")) && !dir.join(fname).exists() {
                        let _ = std::fs::copy(&p, dir.join(fname));
                    }
                }
            }
        }
    }
    dir
}

pub fn font_looks_garbled(s: &str) -> bool { FontDecipher::looks_garbled(s) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deep_map_and_garble_detection() {
        use serde_json::json;
        let dec = FontDecipher::default();
        let mut obj = json!({"q": "", "arr": [""]});
        let map = json!({"e000": "A", "e001": "B", "e002": "C"});
        dec.apply_map_deep(&mut obj, &map);
        assert_eq!(obj["q"], "AB");
        assert_eq!(obj["arr"][0], "C");
        assert!(font_looks_garbled(""));
        assert!(!font_looks_garbled("正确答案是 A"));
        assert!(FontDecipher::readability("正确答案是 A") > 0.9);
    }
}
