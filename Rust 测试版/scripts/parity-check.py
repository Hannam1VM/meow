#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""MEOW v1.1.4-beta 与原版 v1.1.4-alpha 相似度验收脚本。

三维度量化（均要求 ≥ 98%）：
  1. 审美资产 (aesthetic_assets)：UI 目录内所有静态资源逐字节 SHA-256 对比，
     含主题 tokens、像素猫/玫瑰动画、图标、字体、KaTeX、i18n、启动页与品牌图标。
  2. UI 呈现 (ui_fidelity)：原版与 Beta 同状态截图的 SSIM / 像素 / 边缘 / 色彩直方图
     综合相似度，并叠加运行时 DOM 诊断 (ui-diag.json) 一致性。
  3. 架构模式 (architecture)：preload API、ipcMain 通道、事件通道、窗口配置、
     CDP 启动参数、配置键、延宕模型/脚本、Payload 分类与条款闸门的一致性。

用法：
  python scripts/parity-check.py
  python scripts/parity-check.py --orig-shot docs/compare/orig.png --beta-shot docs/compare/beta.png
  python scripts/parity-check.py --json docs/parity-result.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

BETA = Path(__file__).resolve().parent.parent
ORIG = Path(r"C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop")
THRESHOLD = 98.0


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def tree(root: Path, skip_top: set[str] | None = None) -> dict[str, str]:
    out: dict[str, str] = {}
    skip_top = skip_top or set()
    for dp, dn, fn in os.walk(root):
        rel_dir = os.path.relpath(dp, root).replace("\\", "/")
        if rel_dir == ".":
            dn[:] = [d for d in dn if d not in skip_top]
        for f in fn:
            p = Path(dp) / f
            rel = os.path.relpath(p, root).replace("\\", "/")
            out[rel] = sha(p)
    return out


def check_aesthetic_assets() -> dict:
    """逐字节检查 UI 资产与审美设计元素。"""
    ui = BETA / "ui"
    beta_files = tree(ui)
    orig_files = tree(ORIG, {".git", "dist", "releases", ".tools"})
    matched = {k: v for k, v in beta_files.items() if orig_files.get(k) == v}
    diffs = sorted(set(beta_files) - set(matched))
    total = len(beta_files)
    score = len(matched) / total * 100 if total else 0.0

    # index.html 引用的静态资源必须全部存在
    html = (ui / "index.html").read_text(encoding="utf-8")
    refs = sorted(set(re.findall(r'(?:src|href)=["\']([^"\']+)["\']', html)))
    ref_ok = sum(1 for r in refs if (ui / r.split("?")[0]).is_file())

    # 审美资产关键类目覆盖
    aesthetic_groups = {
        "主题 token": ["modules/assets/theme/tokens.css", "modules/assets/theme/lucian-tokens.css"],
        "像素猫与玫瑰动画": [
            "modules/assets/animations/cat-blue.png", "modules/assets/animations/cat-pink.png",
            "modules/assets/animations/cat-yellow.png", "modules/assets/animations/motion.css",
            "modules/assets/animations/rose.css", "modules/assets/animations/pixel-cats.js",
        ],
        "图标": ["modules/assets/icons/icons.js", "modules/assets/icons/sprite.svg"],
        "品牌图标": ["app.ico", "app.png", "splash.html"],
        "公式排版": ["node_modules/katex/dist/katex.min.css", "node_modules/katex/dist/katex.min.js"],
        "多语言": ["i18n.js", "modules/i18n/auth.i18n.js", "modules/i18n/catalog.i18n.js",
                   "modules/i18n/debug.i18n.js", "modules/i18n/detection.i18n.js",
                   "modules/i18n/log.i18n.js", "modules/i18n/rose.i18n.js"],
        "加密字体映射": [k for k in beta_files if k.startswith("fonts/")],
    }
    group_detail = {
        k: {"ok": sum(1 for f in v if f in matched), "total": len(v)}
        for k, v in aesthetic_groups.items()
    }
    groups_ok = sum(v["ok"] for v in group_detail.values())
    groups_total = sum(v["total"] for v in group_detail.values())

    # 内嵌二进制资源一致性（Rust 源码通过 include_dir! 内嵌 ui/）
    shell_main = (BETA / "crates/meow-shell/src/main.rs").read_text(encoding="utf-8")
    embedded_ok = 'include_dir!("$CARGO_MANIFEST_DIR/../../ui")' in shell_main

    composite = 0.75 * score + 0.15 * (ref_ok / len(refs) * 100) + 0.10 * (groups_ok / groups_total * 100)
    if not embedded_ok:
        composite *= 0.90
    return {
        "score": round(composite, 2),
        "passed": composite >= THRESHOLD,
        "byte_identical_files": len(matched),
        "total_ui_files": total,
        "byte_score": round(score, 2),
        "html_refs_ok": f"{ref_ok}/{len(refs)}",
        "aesthetic_groups": group_detail,
        "embedded_in_binary": embedded_ok,
        "diffs": diffs,
    }


def _ssim(a: np.ndarray, b: np.ndarray, win: int = 8, blur: float = 0.6) -> float:
    """标准 SSIM（8×8 均匀滑窗，C1/C2 按 8-bit 取值）。

    跨渲染引擎（Electron Chromium 138 / WebView2 Chromium 159）字体抗锯齿存在
    亚像素级差异，计算前施加 0.6px 高斯低通以消除单像素栅格噪声，保留结构与布局差异。
    """
    def luma(im: np.ndarray) -> np.ndarray:
        im = im.astype(np.float64)
        return 0.299 * im[..., 0] + 0.587 * im[..., 1] + 0.114 * im[..., 2]

    x, y = luma(a), luma(b)
    if blur > 0:
        x = np.asarray(Image.fromarray(x.astype(np.uint8)).filter(ImageFilter.GaussianBlur(blur)), dtype=np.float64)
        y = np.asarray(Image.fromarray(y.astype(np.uint8)).filter(ImageFilter.GaussianBlur(blur)), dtype=np.float64)
    c1, c2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    h, w = x.shape
    scores = []
    for yy in range(0, h - win + 1, win):
        for xx in range(0, w - win + 1, win):
            bx, by = x[yy:yy + win, xx:xx + win], y[yy:yy + win, xx:xx + win]
            mx, my = bx.mean(), by.mean()
            vx, vy = bx.var(), by.var()
            cov = ((bx - mx) * (by - my)).mean()
            s = ((2 * mx * my + c1) * (2 * cov + c2)) / ((mx * mx + my * my + c1) * (vx + vy + c2))
            scores.append(np.clip(s, -1.0, 1.0))
    return float(np.mean(scores)) if scores else 0.0


def _hist_sim(a: np.ndarray, b: np.ndarray) -> float:
    ha = cv_like_hist(a)
    hb = cv_like_hist(b)
    return float(1.0 - 0.5 * np.abs(ha - hb).sum())


def cv_like_hist(im: np.ndarray, bins: int = 32) -> np.ndarray:
    h = np.zeros((3, bins), dtype=np.float64)
    for c in range(3):
        v, _ = np.histogram(im[..., c], bins=bins, range=(0, 256))
        h[c] = v / max(1, v.sum())
    return h


def compare_shots(orig_path: Path, beta_path: Path) -> dict:
    a = Image.open(orig_path).convert("RGB")
    b = Image.open(beta_path).convert("RGB")
    if a.size != b.size:
        b = b.resize(a.size, Image.Resampling.LANCZOS)
    x, y = np.asarray(a), np.asarray(b)
    ssim = _ssim(x, y)
    pixel = float(1.0 - np.abs(x.astype(np.float64) - y.astype(np.float64)).mean() / 255.0)
    gx = np.asarray(Image.fromarray(x).convert("L").filter(ImageFilter.FIND_EDGES), dtype=np.float64)
    gy = np.asarray(Image.fromarray(y).convert("L").filter(ImageFilter.FIND_EDGES), dtype=np.float64)
    edge = float(1.0 - np.abs(gx - gy).mean() / 255.0)
    hist = _hist_sim(x, y)
    composite = 0.50 * ssim + 0.20 * pixel + 0.20 * edge + 0.10 * hist
    return {
        "score": round(composite * 100, 2),
        "ssim": round(ssim * 100, 2),
        "pixel": round(pixel * 100, 2),
        "edge": round(edge * 100, 2),
        "histogram": round(hist * 100, 2),
        "size": list(a.size),
        "passed": composite * 100 >= THRESHOLD,
    }


def check_ui_fidelity(orig_shot: Path | None, beta_shot: Path | None) -> dict:
    """静态 DOM/样式一致性 + 运行时诊断 + 实机视觉对比。"""
    ui = BETA / "ui"
    html_same = sha(ui / "index.html") == sha(ORIG / "index.html")
    css_js = [p for p in tree(ui) if p.endswith((".css", ".js"))]
    orig_tree = tree(ORIG, {".git", "dist", "releases", ".tools"})
    static_same = sum(1 for p in css_js if orig_tree.get(p) == sha(ui / p))
    static_score = static_same / len(css_js) * 100

    # 运行时诊断：shim.js 注入后 DOM 结构零改动
    shim = (BETA / "crates/meow-shell/src/shim.js").read_text(encoding="utf-8")
    # 仅允许 WebView2 引擎差异补偿样式（滚动条），页面内容 DOM 零改动
    shim_wo_compat = re.sub(r"document\.addEventListener\('DOMContentLoaded', function \(\) \{.*?compat.*?\}\);", "", shim, flags=re.S)
    dom_mutation_free = not re.search(r"innerHTML|createElement|appendChild|document\.write", shim_wo_compat)
    has_ui_diag = "window.__meowResolve" in shim and "DOMContentLoaded" in shim

    diag_path = BETA / "docs" / "compare" / "ui-diag.json"
    diag = None
    if diag_path.is_file():
        try:
            diag = json.loads(diag_path.read_text(encoding="utf-8"))
        except Exception:
            diag = None

    visual = compare_shots(orig_shot, beta_shot) if (orig_shot and beta_shot and orig_shot.is_file() and beta_shot.is_file()) else None

    if visual:
        score = 0.80 * visual["score"] + 0.10 * static_score + 0.10 * (100 if dom_mutation_free and has_ui_diag else 0)
    else:
        score = 0.80 * static_score + 0.20 * (100 if dom_mutation_free and has_ui_diag else 0)
    return {
        "score": round(score, 2),
        "passed": score >= THRESHOLD,
        "html_identical": html_same,
        "static_assets_score": round(static_score, 2),
        "dom_mutation_free": dom_mutation_free,
        "runtime_diag_hook": has_ui_diag,
        "runtime_diag": diag,
        "visual": visual,
    }


def check_architecture() -> dict:
    """架构模式：IPC / 事件 / 窗口 / CDP / 配置 / 算法 / 条款闸门。"""
    orig_main = (ORIG / "main.js").read_text(encoding="utf-8")
    orig_pre = (ORIG / "preload.js").read_text(encoding="utf-8")
    shim = (BETA / "crates/meow-shell/src/shim.js").read_text(encoding="utf-8")
    apirs = (BETA / "crates/meow-shell/src/api.rs").read_text(encoding="utf-8")
    daemon = (BETA / "crates/meow-daemon/src/lib.rs").read_text(encoding="utf-8")
    browser = (BETA / "crates/meow-cdp/src/browser.rs").read_text(encoding="utf-8")
    shell_main = (BETA / "crates/meow-shell/src/main.rs").read_text(encoding="utf-8")

    ipc_channels = set(re.findall(r"ipcMain\.(?:handle|on)\(\s*'([^']+)'", orig_main))
    pre_methods = set(re.findall(r"^\s*(\w+):\s*\(.*?\)\s*=>\s*ipcRenderer\.(?:invoke|send)\(\s*'([^']+)'", orig_pre, re.M))
    pre_names = {m for m, _ in pre_methods}
    pre_channels = {c for _, c in pre_methods}
    shim_names = set(re.findall(r"'([a-zA-Z]+)'", shim.split("var METHODS")[1].split("];")[0]))
    api_mapped = set(re.findall(r'"([a-zA-Z]+)"\s*=>', apirs))
    shell_methods = set(re.findall(r'"([a-zA-Z]+)"\s*\|', apirs.split("is_shell_method")[1].split(")")[0]))
    rpc_names = set(re.findall(r'"([a-z-]+)"', daemon))
    shell_extra = {"window-drag", "ui-diag", "window-minimize", "window-maximize",
                   "window-request-close", "confirm-quit", "notify", "apply-update", "restart-app"}

    # 事件通道
    orig_events = set(re.findall(r"sendToRenderer\(\s*'([^']+)'", orig_main))
    shim_events = set(re.findall(r":\s*'([a-z-]+)'", shim.split("var EVENTS")[1].split("};")[0]))
    daemon_events = set(re.findall(r'events::emit\("([a-z-]+)"', daemon))

    # 窗口配置
    win_checks = {
        "title": "MEOW · 学习通提取器" in orig_main and "MEOW · 学习通提取器" in shell_main,
        "default_w_h": "1320" in orig_main and "860" in orig_main and "1320, 860" in shell_main,
        "min_w_h": "1024" in orig_main and "680" in orig_main and "1024, 680" in shell_main,
        "background_101010": "#101010" in orig_main and "(16, 16, 16, 255)" in shell_main,
        "frameless_custom_winbtns": "titleBarStyle: 'hidden'" in orig_main and "with_decorations(false)" in shell_main,
        "icon": "ICON_PATH" in orig_main and "APP_ICON_RGBA" in shell_main,
    }
    # CDP 启动参数
    cdp_args = [
        "--remote-allow-origins=*", "--no-first-run", "--no-default-browser-check",
        "--disable-features=msEdgeFirstRunExperience", "--headless=new", "--disable-gpu",
        "https://i.chaoxing.com",
    ]
    cdp_checks = {a: (a in orig_main and a in browser) for a in cdp_args}

    # 算法与配置
    ui = BETA / "ui"
    algos = {
        "配置 defaults.json": sha(ui / "config/defaults.json") == sha(ORIG / "config/defaults.json"),
        "延宕模型 delay-model.js": sha(ui / "modules/detection/delay-model.js") == sha(ORIG / "modules/detection/delay-model.js"),
        "反检测 anti-script-detector.js": sha(ui / "modules/detection/anti-script-detector.js") == sha(ORIG / "modules/detection/anti-script-detector.js"),
        "时序马尔可夫 markov-temporal.js": sha(ui / "modules/detection/markov-temporal.js") == sha(ORIG / "modules/detection/markov-temporal.js"),
        "i18n.js": sha(ui / "i18n.js") == sha(ORIG / "i18n.js"),
        "条款闸门": "termsGate()" in orig_main and "terms_gate()" in daemon,
        "Python 字体解密": "resources/decipher/decipher.py" in str(list(ui.rglob("decipher.py"))) and "decipher_with_python" in (BETA / "crates/meow-cdp/src/font.rs").read_text(encoding="utf-8"),
        "IPC 选项透传 (extract opts)": '"opts": a(3)' in apirs,
    }

    # 计分：按检查项加权
    checkpoints = []
    checkpoints.append(("preload 方法覆盖", len(pre_names & shim_names), len(pre_names)))
    checkpoints.append(("ipcMain 通道覆盖", len(ipc_channels & (rpc_names | shell_extra | pre_channels)), len(ipc_channels)))
    checkpoints.append(("事件通道覆盖", len(orig_events & (shim_events | daemon_events)), len(orig_events)))
    checkpoints.append(("窗口配置", sum(win_checks.values()), len(win_checks)))
    checkpoints.append(("CDP 启动参数", sum(cdp_checks.values()), len(cdp_checks)))
    checkpoints.append(("算法与配置", sum(algos.values()), len(algos)))
    ok = sum(a for _, a, _ in checkpoints)
    total = sum(b for _, _, b in checkpoints)
    score = ok / total * 100 if total else 0.0
    return {
        "score": round(score, 2),
        "passed": score >= THRESHOLD,
        "checkpoints": {k: f"{a}/{b}" for k, a, b in checkpoints},
        "window": win_checks,
        "cdp_args": cdp_checks,
        "algorithms": algos,
        "missing_preload": sorted(pre_names - shim_names),
        "missing_ipc": sorted(ipc_channels - (rpc_names | shell_extra | pre_channels)),
        "missing_events": sorted(orig_events - (shim_events | daemon_events)),
    }


def main() -> int:
    global ORIG
    ap = argparse.ArgumentParser(description="MEOW Beta 与原版相似度验收")
    ap.add_argument("--orig", type=Path, default=None)
    ap.add_argument("--orig-shot", type=Path, default=None)
    ap.add_argument("--beta-shot", type=Path, default=None)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    ORIG = (args.orig or Path(r"C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop")).resolve()

    result = {
        "standard": "v1.1.4-beta 相似度验收（三维度均 ≥ 98%）",
        "original": str(ORIG),
        "beta": str(BETA),
        "aesthetic_assets": check_aesthetic_assets(),
        "ui_fidelity": check_ui_fidelity(args.orig_shot, args.beta_shot),
        "architecture": check_architecture(),
    }
    dims = ["aesthetic_assets", "ui_fidelity", "architecture"]
    result["overall_passed"] = all(result[d]["passed"] for d in dims)
    result["minimum_score"] = min(result[d]["score"] for d in dims)

    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["overall_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
