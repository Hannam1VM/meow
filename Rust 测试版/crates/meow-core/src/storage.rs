//! 存储策略：产品写入独立「提取文件夹」（默认 文档/MEOW-提取），绝不写 bin/。
//! 与 modules/shared/storage-policy.js 逻辑一致。
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
pub struct StorageInfo {
    pub dir: String,
    pub is_default: bool,
    pub default_dir: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WriteResult {
    pub root: String,
    pub written: Vec<String>,
}

pub fn default_dir() -> PathBuf { super::platform::documents_dir().join("MEOW-提取") }

pub fn get(custom: Option<&str>) -> StorageInfo {
    let def = default_dir();
    let trimmed = custom.map(|s| s.trim()).filter(|s| !s.is_empty());
    StorageInfo {
        dir: trimmed.unwrap_or_else(|| def.to_str().unwrap_or("")).to_string(),
        is_default: trimmed.is_none(),
        default_dir: def.to_string_lossy().into_owned(),
    }
}

pub fn set(path: &Path) -> Result<String, String> {
    std::fs::create_dir_all(path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn ensure_first_run(custom: Option<&str>, env_file: &Path) -> String {
    let info = get(custom);
    let _ = std::fs::create_dir_all(&info.dir);
    if info.is_default {
        let _ = super::config::Config::set_env_value(env_file, "extractDir", serde_json::json!(info.dir));
    }
    info.dir
}

fn category(kind: &str) -> &'static str {
    match kind {
        "课程例题" | "knowledge" | "例题" => "课程例题",
        "作业" | "homework" => "作业",
        "考试" | "exam" => "考试",
        "章节测试" | "quiz" => "章节测试",
        _ => "其它",
    }
}

pub fn safe_name(raw: &str, index: usize) -> String {
    let mut s: String = raw.chars().map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect();
    s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    s = s.trim().chars().take(60).collect();
    if s.is_empty() { s = format!("结果_{:02}", index + 1); }
    if !s.to_lowercase().ends_with(".md") { s.push_str(".md"); }
    format!("{:02}_{}", index + 1, s)
}

pub fn write_results(root: &Path, files: &[super::protocol::ExtractedFile]) -> std::io::Result<WriteResult> {
    let mut written = Vec::new();
    for (i, f) in files.iter().enumerate() {
        let dir = root.join(category(&f.kind));
        std::fs::create_dir_all(&dir)?;
        let p = dir.join(safe_name(&f.name, i));
        std::fs::write(&p, f.content.as_bytes())?;
        written.push(p.to_string_lossy().into_owned());
    }
    Ok(WriteResult { root: root.to_string_lossy().into_owned(), written })
}

/// 从原版 Electron 的 LevelDB 预写日志中读取 localStorage 键值，供 WebView2 首次启动迁移。
/// 只解析 `0x01` (Put) / `0x00` (Delete) 记录与 `_file://` 命名空间，只读、零外部依赖。
pub fn legacy_local_storage() -> std::collections::BTreeMap<String, String> {
    let mut out = std::collections::BTreeMap::new();
    let dir = crate::platform::user_data_dir().join("Local Storage").join("leveldb");
    let Ok(entries) = std::fs::read_dir(&dir) else { return out; };
    let mut logs: Vec<std::path::PathBuf> = entries.flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("log"))
        .collect();
    logs.sort();
    const NS: &[u8] = b"_file://\x00\x01";
    for path in logs {
        let Ok(bytes) = std::fs::read(&path) else { continue; };
        let mut pos = 0usize;
        while pos + 7 <= bytes.len() {
            let len = u16::from_le_bytes([bytes[pos + 4], bytes[pos + 5]]) as usize;
            let kind = bytes[pos + 6];
            pos += 7;
            if pos + len > bytes.len() { break; }
            let rec = &bytes[pos..pos + len];
            pos += len;
            if kind != 1 || rec.len() < 12 { continue; } // 仅完整 WriteBatch（12 字节头：seq + count）
            let mut cur = 12usize;
            while cur < rec.len() {
                let tag = rec[cur];
                if tag != 0x01 && tag != 0x00 { break; }
                cur += 1;
                let Some((klen, kstart)) = read_varint(rec, cur) else { break; };
                let kend = kstart + klen;
                if kend > rec.len() { break; }
                let key = &rec[kstart..kend];
                let Some((vlen, vstart)) = read_varint(rec, kend) else { break; };
                let vend = vstart + vlen;
                if vend > rec.len() { break; }
                cur = vend;
                if !key.starts_with(NS) { continue; }
                let name = String::from_utf8_lossy(&key[NS.len()..]).into_owned();
                if name.is_empty() { continue; }
                if tag == 0x00 { out.remove(&name); continue; }
                // Chromium localStorage 值前缀 0x01 表示 UTF-16/字符串编码标志
                let raw = &rec[vstart..vend];
                let raw = raw.strip_prefix(&[0x01]).unwrap_or(raw);
                if let Ok(val) = std::str::from_utf8(raw) {
                    out.insert(name, val.to_string());
                }
            }
        }
    }
    out
}

fn read_varint(buf: &[u8], mut pos: usize) -> Option<(usize, usize)> {
    let mut val = 0usize;
    let mut shift = 0u32;
    for _ in 0..10 {
        let b = *buf.get(pos)?;
        pos += 1;
        val |= ((b & 0x7f) as usize) << shift;
        if b & 0x80 == 0 { return Some((val, pos)); }
        shift += 7;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn safe_filename_and_categories() {
        assert_eq!(safe_name("第一章: 例题/测试?", 0), "01_第一章_ 例题_测试_.md");
        assert_eq!(safe_name("", 4), "05_结果_05.md");
        assert_eq!(category("homework"), "作业");
        assert_eq!(category("exam"), "考试");
    }
    #[test]
    fn writes_into_category_folders() {
        let dir = std::env::temp_dir().join(format!("meow-storage-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let files = vec![super::super::protocol::ExtractedFile {
            name: "第一章".into(), kind: "作业".into(), content: "# OK".into(), source_url: None, raw: None,
        }];
        let r = write_results(&dir, &files).unwrap();
        assert_eq!(r.written.len(), 1);
        assert!(r.written[0].contains("作业"));
        assert_eq!(std::fs::read_to_string(&r.written[0]).unwrap(), "# OK");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
