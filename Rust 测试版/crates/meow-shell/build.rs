//! 将原版 app.ico（字节级一致）嵌入 Windows 可执行文件资源，
//! 使资源管理器 / 任务栏 / 开始菜单的 exe 图标与 V1.1.4 阿尔法先锋版一致。
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let ico = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../ui/app.ico");
    println!("cargo:rerun-if-changed={}", ico.display());
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("gnu") {
        println!("cargo:warning=非 GNU Windows 工具链跳过 windres 图标嵌入");
        return;
    }
    let Some(windres) = find_windres() else {
        println!("cargo:warning=未找到 windres，跳过 exe 图标嵌入（窗口图标仍使用原版 app.png）");
        return;
    };

    // windres 内部调用 gcc -E，中文路径会解析失败；复制到 ASCII OUT_DIR 下编译资源
    let out = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let work = out.join("meow-icon");
    if std::fs::create_dir_all(&work).is_err() {
        return;
    }
    let local_ico = work.join("app.ico");
    let rc = work.join("meow.rc");
    let res = work.join("meow.res");
    if std::fs::copy(&ico, &local_ico).is_err() || std::fs::write(&rc, "1 ICON \"app.ico\"\n").is_err() {
        return;
    }
    let ok = Command::new(&windres)
        .current_dir(&work)
        .args(["-i", "meow.rc", "-O", "coff", "-o", "meow.res"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if ok && res.is_file() {
        println!("cargo:rustc-link-arg={}", res.display());
    } else {
        println!("cargo:warning=windres 编译图标资源失败，跳过 exe 图标嵌入");
    }
}

fn find_windres() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("MEOW_WINDRES") {
        let p = PathBuf::from(p);
        if p.is_file() { return Some(p); }
    }
    for name in ["windres", "x86_64-w64-mingw32-windres"] {
        if let Ok(out) = Command::new(name).arg("--version").output() {
            if out.status.success() { return Some(PathBuf::from(name)); }
        }
    }
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    let mut candidates = Vec::new();
    if !home.is_empty() {
        candidates.push(PathBuf::from(&home).join(
            ".rustup/toolchains/stable-x86_64-pc-windows-gnu/lib/rustlib/x86_64-pc-windows-gnu/bin/self-contained/windres.exe"));
    }
    candidates.push(PathBuf::from("D:/Dev-Cpp/MinGW64/bin/windres.exe"));
    candidates.push(PathBuf::from("C:/MinGW/bin/windres.exe"));
    candidates.into_iter().find(|p| p.is_file())
}
