#!/usr/bin/env python3
"""MEOW Beta · 跨系统功能保留与兼容性检查

在 Windows / macOS / Linux 任一测试机上运行，检查：
  1. 平台与运行时依赖（WebView2 / WKWebView / WebKitGTK）
  2. 审美资产与前端文件完整性（ui/ 128 文件）
  3. IPC 兼容层与方法覆盖（shim.js / protocol.rs）
  4. 该平台已产出的安装包与 SHA-256
  5. 守护进程在线健康与版本（可选 --daemon）
  6. 需要在目标系统实机点击验证的功能清单

用法：
  python scripts/compat-check.py
  python scripts/compat-check.py --daemon http://127.0.0.1:17800 --out compat-windows.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORIGINAL = Path(r"C:\Users\17778\Desktop\meow\源码工程\chaoxing-desktop")
EXPECTED_UI_FILES = 128

CHECKLIST = [
    ("terms", "用户条款 v1.1 闸门：未签署时 launch-edge / extract 返回 TERMS_REQUIRED"),
    ("login", "登录态：未到达学习通页面不误报已登录；扫码后显示已登录"),
    ("window", "窗口控制：最小化 / 最大化 / 还原 / 关闭退出确认（桌面端）"),
    ("markdown", "MD 阅读器：预览 / 编辑 / 保存、KaTeX 公式与文档索引"),
    ("detection", "反检测面板：史莱姆动画、玫瑰图 v16、像素猫与双日志"),
    ("extract", "提取链路：启动系统浏览器 → 发现课程 → 提取 → 保存到提取文件夹"),
    ("storage", "存储与设置：八语、主题、提取目录、登录态清除"),
    ("uninstall", "卸载 / 下载 / 更新：卸载面板、打开目录、下载官方依赖、更新包应用"),
    ("mobile", "移动端：局域网浏览器打开守护进程 17800 控制台 + 8 位配对码"),
]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def run(cmd: list[str]) -> tuple[int, str]:
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
        return r.returncode, (r.stdout + r.stderr).strip()
    except (OSError, subprocess.SubprocessError) as e:
        return 1, str(e)


def check_assets() -> dict:
    ui = ROOT / "ui"
    files = sorted(p for p in ui.rglob("*") if p.is_file()) if ui.is_dir() else []
    result = {"total": len(files), "expected": EXPECTED_UI_FILES,
              "ok": len(files) == EXPECTED_UI_FILES, "byte_matches": 0, "diffs": []}
    if (ORIGINAL / "index.html").is_file():
        for p in files:
            ref = ORIGINAL / p.relative_to(ui)
            if ref.is_file() and sha256(p) == sha256(ref):
                result["byte_matches"] += 1
            else:
                result["diffs"].append(p.relative_to(ui).as_posix())
    else:
        result["baseline_note"] = "原版工程不在本机，跳过逐字节比对（可使用 docs/compare/parity-result.json）"
    return result


def check_ipc() -> dict:
    shim = ROOT / "crates" / "meow-shell" / "src" / "shim.js"
    proto = ROOT / "crates" / "meow-core" / "src" / "protocol.rs"
    shim_txt = shim.read_text(encoding="utf-8") if shim.is_file() else ""
    proto_txt = proto.read_text(encoding="utf-8") if proto.is_file() else ""
    methods = set(re.findall(r"'([A-Za-z][A-Za-z0-9-]{2,})'", shim_txt))
    declared = set(re.findall(r'"([A-Za-z][A-Za-z0-9-]{2,})"', proto_txt))
    return {"shim_methods_detected": len(methods), "protocol_methods_detected": len(declared),
            "ok": shim.is_file() and proto.is_file() and len(methods) >= 50 and len(declared) >= 50}


def check_platform(os_name: str) -> dict:
    d: dict = {"name": os_name, "arch": platform.machine(), "checks": []}
    add = lambda name, ok, detail: d["checks"].append({"name": name, "ok": bool(ok), "detail": detail})
    if os_name == "Windows":
        dist = ROOT / "dist" / "windows-x64"
        add("MEOW-Beta.exe", (dist / "MEOW-Beta.exe").is_file(), "系统 WebView2 Runtime 壳")
        add("meow-daemon.exe", (dist / "meow-daemon.exe").is_file(), "守护进程 / CDP 核心")
        add("WebView2Loader.dll", (dist / "WebView2Loader.dll").is_file(), "WebView2 加载器")
        ev = [p for p in [
            Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft" / "EdgeWebView" / "Application",
            Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft" / "EdgeWebView" / "Application",
            Path.home() / "AppData" / "Local" / "Microsoft" / "WebView2" / "Runtime",
        ] if p.is_dir()]
        add("WebView2 Runtime", bool(ev), str(ev[0]) if ev else "未检测到 Evergreen Runtime，需从 Microsoft 官网安装")
        add("NSIS 安装程序", any((ROOT / "dist").glob("*Windows*.exe")) or (ROOT / "installer" / "windows-meow-beta.nsi").is_file(),
            "installer/windows-meow-beta.nsi")
    elif os_name == "Darwin":
        code, out = run(["sw_vers"])
        add("macOS 版本", code == 0, out.replace("\n", " | "))
        app = ROOT / "dist" / "MEOW-Beta.app"
        add("MEOW-Beta.app", app.is_dir() or (ROOT / "dist" / "MEOW-Beta.app.zip").is_file(), "未构建时可在 Mac 上执行 bash scripts/build-macos.sh")
        add("WKWebView", True, "macOS 系统自带，无需额外运行时")
        if app.is_dir():
            code, out = run(["codesign", "-dv", str(app)])
            add("代码签名", code == 0 and "signature" in out, out.splitlines()[0] if out else "未签名")
    else:
        code, out = run(["pkg-config", "--modversion", "webkit2gtk-4.1"])
        add("WebKitGTK 4.1", code == 0, out or "未安装 libwebkit2gtk-4.1-dev")
        add("Linux 桌面二进制", (ROOT / "dist" / "linux-x64" / "MEOW-Beta").is_file() or any((ROOT / "dist").glob("*.deb")),
            "未构建时运行 bash scripts/build-docker.sh linux")
        add("dpkg-deb", shutil.which("dpkg-deb") is not None, "deb 打包工具")
    d["passed"] = all(c["ok"] for c in d["checks"])
    return d


def check_daemon(url: str) -> dict:
    out: dict = {"url": url, "online": False}
    try:
        with urllib.request.urlopen(url.rstrip("/") + "/health", timeout=3) as r:
            out["health"] = r.read().decode("utf-8", "replace")[:300]
            out["online"] = True
        req = urllib.request.Request(
            url.rstrip("/") + "/api",
            data=json.dumps({"method": "daemon-info", "params": {}}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=3) as r:
            out["daemon_info"] = json.loads(r.read().decode("utf-8", "replace"))
    except (urllib.error.URLError, OSError, ValueError) as e:
        out["error"] = str(e)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--daemon", default="", help="可选：在线守护进程地址，如 http://127.0.0.1:17800")
    ap.add_argument("--out", default="", help="输出报告路径（默认 releases/compat-<系统>.json）")
    args = ap.parse_args()

    os_name = platform.system()
    report = {
        "version": "1.1.4-beta",
        "host_platform": os_name,
        "python": platform.python_version(),
        "assets": check_assets(),
        "ipc": check_ipc(),
        "platform": check_platform(os_name),
        "daemon": check_daemon(args.daemon) if args.daemon else None,
        "functional_checklist": [{"id": i, "item": t, "status": "PENDING"} for i, t in CHECKLIST],
    }
    static_ok = report["assets"]["ok"] and report["ipc"]["ok"]
    report["static_passed"] = static_ok
    out = Path(args.out) if args.out else ROOT / "releases" / f"compat-{os_name.lower()}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"MEOW Beta 兼容性检查 · {os_name} ({platform.machine()})")
    print(f"  UI 资产：{report['assets']['total']}/{report['assets']['expected']}  " +
          (f"逐字节一致 {report['assets']['byte_matches']}" if "byte_matches" in report["assets"] else "跳过原版比对"))
    print(f"  IPC 覆盖：shim {report['ipc']['shim_methods_detected']} / protocol {report['ipc']['protocol_methods_detected']}")
    for c in report["platform"]["checks"]:
        print(f"  [{'OK' if c['ok'] else 'MISS'}] {c['name']}: {c['detail']}")
    if report["daemon"]:
        print(f"  守护进程：{'在线' if report['daemon']['online'] else '离线'}")
    print(f"  功能保留清单：{len(CHECKLIST)} 项待实机点击验证")
    print(f"报告：{out}")
    return 0 if static_ok else 1


if __name__ == "__main__":
    sys.exit(main())
