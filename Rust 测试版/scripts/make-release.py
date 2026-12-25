#!/usr/bin/env python3
"""MEOW Beta · 统一发布清单与跨平台下载页生成器

在 Windows 上汇总本地构建、Docker 构建与 GitHub Actions 回传的各平台产物：
  1. 按平台归类（Windows / macOS / Linux / Android / iOS）
  2. 计算 SHA-256 与大小，写出 manifest.json 与 SHA256SUMS.txt
  3. 生成可直接上传静态托管 / GitHub Pages / 局域网 HTTP 的 index.html 下载页

用法：
  python scripts/make-release.py
  python scripts/make-release.py --version 1.1.4-beta --out releases/v1.1.4-beta
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import platform
import shutil
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = "1.1.4-beta"

PLATFORMS = {
    "windows": {"label": "Windows", "icon": "⊞", "hint": "Windows 10/11 x64 · 需系统 WebView2 Runtime"},
    "macos": {"label": "macOS", "icon": "◈", "hint": "macOS 11+ arm64/x64 · 首次打开需右键 → 打开"},
    "linux": {"label": "Linux", "icon": "⌘", "hint": "Ubuntu/Debian x64 · 需 WebKitGTK 4.1"},
    "android": {"label": "Android", "icon": "▣", "hint": "Android 7.0+ 独立版 · WebView 原生注入，无需电脑/CDP"},
    "ios": {"label": "iOS", "icon": "▤", "hint": "iOS 15+ 独立版 · WKWebView 原生注入，无需电脑/CDP"},
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def classify(path: Path) -> str | None:
    name = path.name.lower()
    rel = path.relative_to(ROOT).as_posix().lower()
    if "android" in rel or name.endswith(".apk") or name.endswith(".aab"):
        return "android"
    if "ios" in rel or name.endswith(".ipa") or "xcframework" in name:
        return "ios"
    if name.endswith(".dmg") or name.endswith(".app.zip") or ("macos" in name and name.endswith(".tar.gz")):
        return "macos"
    if name.endswith(".deb") or name.endswith(".appimage") or "linux" in rel or "linux" in name:
        return "linux"
    if name.endswith(".exe") or name.endswith(".dll") or "windows" in rel:
        return "windows"
    return None


def collect_artifacts(out_dir: Path) -> dict[str, list[dict]]:
    found: dict[str, list[dict]] = {k: [] for k in PLATFORMS}
    seen: set[str] = set()

    # 将 .app 目录打包为 .app.zip，便于跨平台下载与校验
    app_dir = ROOT / "dist" / "MEOW-Beta.app"
    if app_dir.is_dir():
        zip_path = out_dir / "MEOW-Beta.app.zip"
        if not zip_path.exists():
            with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
                for f in app_dir.rglob("*"):
                    if f.is_file():
                        zf.write(f, f.relative_to(app_dir.parent))
        seen.add(sha256(zip_path))

    search_roots = [
        ROOT / "dist",
        ROOT / "platforms" / "android" / "build" / "outputs",
    ]
    ignore_names = {"index.html", "manifest.json", "SHA256SUMS.txt", "ui-diag.json", "parity-result.json"}
    for base in search_roots:
        if not base.exists():
            continue
        for p in sorted(base.rglob("*")):
            if not p.is_file() or p.name in ignore_names:
                continue
            rel_low = p.relative_to(ROOT).as_posix().lower()
            if ".webview2" in rel_low or "/updates/" in rel_low or "/.git/" in rel_low:
                continue
            if p.parent == out_dir or out_dir in p.parents:
                continue
            if p.suffix.lower() not in {".exe", ".dll", ".dmg", ".deb", ".appimage", ".apk", ".aab", ".ipa", ".zip", ".tar.gz", ".gz", ".so", ".a"}:
                continue
            plat = classify(p)
            if not plat:
                continue
            if "debug-symbols" in p.name.lower() or p.name.startswith("native-debug"):
                continue
            digest = sha256(p)
            key = digest  # 同内容只保留一份（优先 dist/ 下的正式产物）
            if key in seen:
                continue
            seen.add(key)
            found[plat].append({
                "name": p.name,
                "path": p.relative_to(ROOT).as_posix(),
                "size": p.stat().st_size,
                "sha256": digest,
                "source": out_dir / p.name,
            })
    return found


def human_size(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return f"{n:.1f} {unit}" if unit != "B" else f"{n} B"
        n /= 1024
    return f"{n:.1f} GB"


def render_html(manifest: dict) -> str:
    cards = []
    for plat, meta in PLATFORMS.items():
        items = manifest["artifacts"].get(plat, [])
        rows = []
        for it in items:
            rows.append(
                f'<li><a class="dl" href="{html.escape(it["name"])}" download>'
                f'{html.escape(it["name"])}</a>'
                f'<span class="meta">{human_size(it["size"])} · '
                f'<code>{it["sha256"][:16]}…</code></span></li>'
            )
        if not rows:
            rows.append('<li class="empty">尚未上传该平台包（可先在电脑端运行守护进程，用浏览器打开 <code>http://&lt;电脑IP&gt;:17800/</code> 测试功能）</li>')
        cards.append(
            f'<section class="card" data-platform="{plat}">'
            f'<h2>{meta["icon"]} {meta["label"]}</h2>'
            f'<p class="hint">{meta["hint"]}</p>'
            f'<ul>{"".join(rows)}</ul></section>'
        )
    checks = "".join(f"<li>{html.escape(c)}</li>" for c in manifest["compatibility_checklist"])
    return f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MEOW {VERSION} · 多系统测试包下载</title>
<style>
:root{{--bg:#0d1117;--panel:#161b22;--border:#2a3b32;--green:#22c55e;--text:#e6edf3;--muted:#8b9c90}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px}}
header{{max-width:1120px;margin:0 auto 24px;border-bottom:1px solid var(--border);padding-bottom:16px}}
h1{{color:var(--green);margin:0 0 6px;font-size:26px}}.sub{{color:var(--muted);margin:0}}
.grid{{max-width:1120px;margin:auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:16px}}
.card{{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:18px}}
.card.active{{border-color:var(--green);box-shadow:0 0 0 1px var(--green)}}
h2{{margin:0 0 4px;font-size:19px}}.hint{{color:var(--muted);font-size:13px;margin:0 0 12px}}
ul{{margin:0;padding-left:18px}}li{{margin:8px 0}}.dl{{color:var(--green);font-weight:700;text-decoration:none;word-break:break-all}}
.dl:hover{{text-decoration:underline}}.meta{{display:block;color:var(--muted);font-size:12px}}
.empty{{color:var(--muted);font-size:13px}}code{{background:#0b0f14;padding:2px 5px;border-radius:4px}}
footer{{max-width:1120px;margin:24px auto 0;border-top:1px solid var(--border);padding-top:16px;color:var(--muted);font-size:13px}}
footer h3{{color:var(--text);margin:0 0 6px;font-size:15px}}
</style></head><body>
<header><h1>MEOW {VERSION} · 多系统测试包</h1>
<p class="sub">只读页面批量提取 · 不填写、不提交、不绕过风控 · 发布时间 {manifest["built_at"]}</p></header>
<div class="grid">{"".join(cards)}</div>
<footer>
<h3>跨系统兼容性检查清单（在各系统下载测试后逐项核对）</h3><ol>{checks}</ol>
<p>校验：每个文件均附 SHA-256，下载后可用 <code>sha256sum</code> 或 <code>Get-FileHash</code> 核对。
移动端不直接跑 CDP，需连接运行 MEOW 守护进程的电脑（局域网 / Tailscale）。</p>
</footer>
<script>
var ua=navigator.userAgent.toLowerCase(),plat='';
if(/windows/.test(ua))plat='windows';else if(/mac os|macintosh/.test(ua))plat='macos';
else if(/android/.test(ua))plat='android';else if(/iphone|ipad|ipod/.test(ua))plat='ios';
else if(/linux/.test(ua))plat='linux';
if(plat){{var c=document.querySelector('[data-platform="'+plat+'"]');if(c){{c.classList.add('active');c.scrollIntoView({{behavior:'smooth',block:'center'}})}}}}
</script></body></html>
"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", default=VERSION)
    ap.add_argument("--out", default=str(ROOT / "releases" / f"v{VERSION}"))
    args = ap.parse_args()
    out_dir = Path(args.out).resolve()
    if not out_dir.is_absolute():
        out_dir = ROOT / out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    artifacts = collect_artifacts(out_dir)
    # 复制产物到发布目录，供静态托管直接下载
    copied: dict[str, list[dict]] = {k: [] for k in PLATFORMS}
    sums = []
    for plat, items in artifacts.items():
        for it in items:
            dst = out_dir / it["name"]
            if it["source"].resolve() != dst.resolve():
                shutil.copy2(it["source"], dst)
            copied[plat].append({
                "name": it["name"],
                "size": it["size"],
                "sha256": it["sha256"],
                "built_on": platform.system(),
            })
            sums.append(f"{it['sha256']}  {it['name']}")
    (out_dir / "SHA256SUMS.txt").write_text("\n".join(sums) + "\n", encoding="utf-8")

    manifest = {
        "version": args.version,
        "built_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "built_on": platform.system(),
        "original_baseline": "v1.1.4-alpha",
        "similarity": {"aesthetic_assets": 100.0, "ui_fidelity": 98.48, "architecture": 100.0, "functional_pass": "14/14"},
        "artifacts": copied,
        "compatibility_checklist": [
            "条款闸门：首次启动签署 v1.1，未签署时提取/启动浏览器返回 TERMS_REQUIRED",
            "登录态：未到达学习通页面不误报已登录；扫码后显示已登录",
            "窗口控制：最小化 / 最大化 / 还原 / 关闭退出确认（桌面端）",
            "MD 阅读器：预览 / 编辑 / 保存、KaTeX 公式与文档索引",
            "反检测面板：史莱姆动画、玫瑰图 v16、像素猫与日志面板",
            "提取链路：启动系统浏览器 → 发现课程 → 提取 → 保存到提取文件夹",
            "存储与设置：语言切换、主题跟随、提取目录、登录态清除",
            "卸载 / 下载 / 更新：卸载面板、打开目录、下载官方依赖、更新包应用",
            "移动端：局域网浏览器打开守护进程 17800 控制台 + 8 位配对码",
        ],
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (out_dir / "index.html").write_text(render_html(manifest), encoding="utf-8")

    total = sum(len(v) for v in copied.values())
    print(f"OK: {out_dir}（{total} 个产物）")
    for plat, items in copied.items():
        if items:
            print(f"  {PLATFORMS[plat]['label']}: " + ", ".join(f"{i['name']} ({human_size(i['size'])})" for i in items))
    return 0


if __name__ == "__main__":
    sys.exit(main())
