//! 跨平台路径与能力探测（Windows / macOS / Linux / iOS / Android / HarmonyOS）。
use std::path::PathBuf;
use std::sync::OnceLock;

/// 移动端由宿主传入应用私有目录（Android filesDir / iOS Documents），
/// 避免 HOME 环境变量在沙箱里指向不可写或每次启动变化的路径。
static USER_DATA_OVERRIDE: OnceLock<PathBuf> = OnceLock::new();

pub fn set_user_data_dir(dir: impl Into<PathBuf>) -> bool {
    let dir = dir.into();
    if dir.as_os_str().is_empty() { return false; }
    USER_DATA_OVERRIDE.set(dir).is_ok()
}

pub fn user_data_override() -> Option<&'static PathBuf> {
    USER_DATA_OVERRIDE.get()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os { Windows, Macos, Linux, Ios, Android, HarmonyOs, Unknown }

pub fn current_os() -> Os {
    match std::env::consts::OS {
        "windows" => Os::Windows,
        "macos" => Os::Macos,
        "linux" => Os::Linux,
        "ios" => Os::Ios,
        "android" => Os::Android,
        _ => Os::Unknown,
    }
}

pub fn os_name() -> &'static str {
    match current_os() {
        Os::Windows => "Windows", Os::Macos => "macOS", Os::Linux => "Linux",
        Os::Ios => "iOS", Os::Android => "Android", Os::HarmonyOs => "HarmonyOS",
        Os::Unknown => "Unknown",
    }
}

pub fn user_data_dir() -> PathBuf {
    if let Some(p) = user_data_override() { return p.clone(); }
    if let Some(p) = std::env::var_os("MEOW_USER_DATA") { return PathBuf::from(p); }
    match current_os() {
        Os::Windows => std::env::var_os("APPDATA").map(|v| PathBuf::from(v).join("meow"))
            .unwrap_or_else(|| home().join("AppData/Roaming/meow")),
        Os::Macos => home().join("Library/Application Support/meow"),
        Os::Linux | Os::HarmonyOs => std::env::var_os("XDG_CONFIG_HOME").map(|v| PathBuf::from(v).join("meow"))
            .unwrap_or_else(|| home().join(".config/meow")),
        Os::Ios | Os::Android => home().join("meow"),
        Os::Unknown => home().join(".meow"),
    }
}

pub fn documents_dir() -> PathBuf {
    if let Some(p) = user_data_override() { return p.join("Documents"); }
    if let Some(p) = std::env::var_os("MEOW_DOCUMENTS") { return PathBuf::from(p); }
    match current_os() {
        Os::Windows => home().join("Documents"),
        Os::Macos => home().join("Documents"),
        Os::Android | Os::Ios | Os::HarmonyOs => home().join("Documents"),
        _ => home().join("Documents"),
    }
}

pub fn home() -> PathBuf {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}

/// 是否具备本地 CDP 守护进程运行环境（桌面端 = 是；移动端 = 否，走远端守护进程）
pub fn can_run_local_daemon() -> bool {
    matches!(current_os(), Os::Windows | Os::Macos | Os::Linux | Os::HarmonyOs)
}

/// 系统浏览器候选路径（不捆绑 Chromium，是体积从 211MB 降到 ~10MB 的关键）
pub fn browser_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    match current_os() {
        Os::Windows => {
            let pf = std::env::var_os("PROGRAMFILES").map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("C:/Program Files"));
            let pf86 = std::env::var_os("PROGRAMFILES(X86)").map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("C:/Program Files (x86)"));
            let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
                .unwrap_or_else(|| home().join("AppData/Local"));
            for base in [pf, pf86] {
                out.push(base.join("Microsoft/Edge/Application/msedge.exe"));
                out.push(base.join("Google/Chrome/Application/chrome.exe"));
                out.push(base.join("Chromium/Application/chrome.exe"));
            }
            out.push(local.join("Microsoft/Edge/Application/msedge.exe"));
            out.push(local.join("Google/Chrome/Application/chrome.exe"));
        }
        Os::Macos => {
            out.push(PathBuf::from("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"));
            out.push(PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
            out.push(PathBuf::from("/Applications/Chromium.app/Contents/MacOS/Chromium"));
            out.push(PathBuf::from("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"));
        }
        Os::Linux | Os::HarmonyOs => {
            for name in ["microsoft-edge", "microsoft-edge-stable", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser"] {
                out.push(PathBuf::from("/usr/bin").join(name));
                out.push(PathBuf::from("/usr/local/bin").join(name));
                out.push(PathBuf::from("/opt").join(name));
            }
        }
        _ => {}
    }
    out
}

pub fn find_browser(explicit: Option<&str>) -> Option<PathBuf> {
    let mut extra = Vec::new();
    if let Some(p) = explicit { extra.push(PathBuf::from(p)); }
    if let Ok(p) = std::env::var("CX_EDGE") { extra.push(PathBuf::from(p)); }
    if let Ok(p) = std::env::var("MEOW_BROWSER") { extra.push(PathBuf::from(p)); }
    for p in extra { if p.is_file() { return Some(p); } }
    if let Some(p) = browser_candidates().into_iter().find(|p| p.is_file()) { return Some(p); }
    registry_browser()
}

/// 注册表兜底：HKLM / HKCU App Paths\msedge.exe（与原版 main.js findEdge 一致）
#[cfg(windows)]
pub fn registry_browser() -> Option<PathBuf> {
    use std::process::Command;
    for hive in ["HKLM", "HKCU"] {
        let key = format!(r"{hive}\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe");
        let out = Command::new("reg")
            .args(["query", &key, "/ve"])
            .output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            if let Some((_, rest)) = line.split_once("REG_SZ") {
                let p = PathBuf::from(rest.trim());
                if p.is_file() { return Some(p); }
            }
        }
    }
    None
}

#[cfg(not(windows))]
pub fn registry_browser() -> Option<PathBuf> { None }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn data_dir_bootstraps() {
        let d = user_data_dir();
        assert!(!d.as_os_str().is_empty());
        assert!(can_run_local_daemon() || matches!(current_os(), Os::Ios | Os::Android));
    }
}
