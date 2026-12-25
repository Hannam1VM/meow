#!/usr/bin/env python3
"""移动端独立版兼容性检查：UI 零改动、MD 阅读器、window.api 覆盖、WebView 执行链。

用法：python scripts/mobile-compat-check.py [--json out.json]
"""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORIG = Path("C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop")
UI = ROOT / "ui"
SHIM = ROOT / "crates" / "meow-shell" / "src" / "shim.js"
PAGE_LIB = ROOT / "assets" / "embedded" / "page_lib.js"
ANDROID = ROOT / "platforms" / "android" / "src" / "main"
IOS = ROOT / "platforms" / "ios"
ANDROID_RES = ANDROID / "assets"
IOS_RES = IOS / "Meow" / "Resources"

# shim.js 的 window.api 方法 → Rust 守护进程 IPC 名（与 api.rs 一致）
SHIM_TO_RPC = {
    "launchEdge": "launch-edge", "setEdgeVisible": "set-edge-visible", "qrFetch": "qr-login-fetch",
    "releaseQrTab": "qr-login-release", "authFileInfo": "auth-file-info",
    "discoverCourses": "discover-courses", "planExtraction": "plan-extraction",
    "fontInspect": "font-inspect", "fontDecode": "font-decode",
    "feedbackList": "feedback-list", "feedbackSave": "feedback-save",
    "termsStatus": "terms-status", "termsSign": "terms-sign", "saveAuth": "save-auth",
    "restoreAuth": "restore-auth", "status": "status", "extract": "extract",
    "listPages": "list-pages", "scanCatalog": "scan-catalog", "scanKnowledge": "scan-knowledge",
    "scanHomeworkExams": "scan-homework-exams", "extractOpen": "extract-open",
    "saveFile": "save-file", "saveBatch": "save-batch", "saveToBin": "save-to-bin",
    "openBin": "open-bin", "openExternal": "open-external", "notify": "notify",
    "minimize": "window-minimize", "maximize": "window-maximize",
    "requestClose": "window-request-close", "setTitleBarTheme": "set-titlebar-theme",
    "setLanguage": "set-language", "envInfo": "env-info", "storageInfo": "storage-info",
    "pickExtractDir": "pick-extract-dir", "setExtractDir": "set-extract-dir",
    "pickBrowser": "pick-browser", "setBrowserPath": "set-browser-path",
    "deployDecipher": "deploy-decipher", "openAppDir": "open-app-dir",
    "clearAppData": "clear-app-data", "openUninstaller": "open-uninstaller",
    "cancelExtraction": "cancel-extraction", "jobStatus": "job-status",
    "confirmQuit": "confirm-quit", "readMdFile": "read-md-file", "openDoc": "open-doc",
    "pickMdFile": "pick-md-file", "writeMdFile": "write-md-file",
    "updateInfo": "update-info", "pickUpdatePackage": "pick-update-package",
    "applyUpdate": "apply-update", "restartApp": "restart-app", "openUpdateDir": "open-update-dir",
}


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def check_assets() -> dict:
    ui_files = [p for p in sorted(UI.rglob("*")) if p.is_file()]
    res = {"ui_count": len(ui_files), "byte_matches": 0, "diffs": []}
    for p in ui_files:
        rel = p.relative_to(UI)
        h = sha(p)
        ok = True
        for base in (ANDROID_RES, IOS_RES):
            q = base / "ui" / rel
            if not q.is_file() or sha(q) != h:
                ok = False
        if ORIG.joinpath("ui", rel).is_file() and sha(ORIG / "ui" / rel) != h:
            ok = False
        if ok:
            res["byte_matches"] += 1
        else:
            res["diffs"].append(rel.as_posix())
    for name, src in [("shim.js", SHIM), ("page_lib.js", PAGE_LIB), ("mobile_runtime.js", ROOT / "assets/embedded/mobile_runtime.js")]:
        for base in (ANDROID_RES, IOS_RES):
            q = base / "embedded" / name
            if not q.is_file() or sha(src) != sha(q):
                res["diffs"].append(f"{base.name}/{name}")
    res["ok"] = res["byte_matches"] == len(ui_files) and not res["diffs"]
    return res


def check_api_coverage() -> dict:
    shim_txt = SHIM.read_text(encoding="utf-8")
    block = re.search(r"var METHODS = \[(.*?)\];", shim_txt, re.S).group(1)
    methods = re.findall(r"'([a-zA-Z0-9-]+)'", block)
    kt = (ANDROID / "java/com/workbuddy/meow/MeowIpcBridge.kt").read_text(encoding="utf-8")
    swift = (IOS / "MeowIpcBridge.swift").read_text(encoding="utf-8")
    missing_kt, missing_swift = [], []
    for m in methods:
        rpc = SHIM_TO_RPC.get(m, m)
        if f'"{rpc}"' not in kt and m not in kt:
            missing_kt.append(m)
        if f'"{rpc}"' not in swift and f'case "{m}"' not in swift:
            missing_swift.append(m)
    return {
        "shim_methods": len(methods),
        "android_covered": len(methods) - len(missing_kt),
        "ios_covered": len(methods) - len(missing_swift),
        "android_missing": missing_kt,
        "ios_missing": missing_swift,
        "ok": not missing_kt and not missing_swift,
    }


def check_md_reader() -> dict:
    rust = (ROOT / "crates/meow-ffi/src/lib.rs").read_text(encoding="utf-8")
    keys = re.findall(r'\("([a-zA-Z]+)", "(docs/[^"]+|README\.md)"\)', rust)
    missing = []
    for key, rel in keys:
        for base in (ANDROID_RES, IOS_RES):
            if not (base / "docs" / rel).is_file():
                missing.append(f"{base.name}:{key}->{rel}")
    return {"doc_keys": len(keys), "missing": missing, "ok": len(keys) == 32 and not missing}


def check_webview_runtime() -> dict:
    kt = (ANDROID / "java/com/workbuddy/meow/MeowPageRuntime.kt").read_text(encoding="utf-8")
    ipc_kt = (ANDROID / "java/com/workbuddy/meow/MeowIpcBridge.kt").read_text(encoding="utf-8")
    mobile_ipc = (ANDROID_RES / "mobile-ipc.js").read_text(encoding="utf-8")
    swift = (IOS / "MeowPageRuntime.swift").read_text(encoding="utf-8")
    checks = {
        # Android 4.2+ 只暴露带 @JavascriptInterface 的方法；缺失会导致条款签字报「Android 桥接尚未就绪」
        "android_js_bridge_annotation": "@JavascriptInterface" in ipc_kt and "fun call(msg: String)" in ipc_kt,
        "android_js_bridge_wired": "window.AndroidMeow.call" in mobile_ipc,
        "android_webview_collect": "window.__meowMobile.collect()" in kt,
        "android_page_lib_inject": "embedded/page_lib.js" in kt,
        "android_qr": "window.__meowMobile.qrImage()" in kt,
        "android_no_cdp": "9222" not in kt and "CdpClient" not in kt,
        "ios_wkwebview_collect": "window.__meowMobile.collect()" in swift,
        "ios_page_lib_inject": "embedded/page_lib.js" in swift,
        "ios_qr": "window.__meowMobile.qrImage()" in swift,
        "ios_no_cdp": "9222" not in swift and "CdpClient" not in swift,
    }
    return {"checks": checks, "ok": all(checks.values())}


def check_doc_assets() -> bool:
    """逐项核验 MOBILE_DOC_MAP 的 32 个相对路径在 Android 释放后的根目录真实存在。"""
    ffi = (ROOT / "crates/meow-ffi/src/lib.rs").read_text(encoding="utf-8")
    block = re.search(r"MOBILE_DOC_MAP.*?&\[(.*?)\];", ffi, re.S)
    if not block:
        return False
    rels = re.findall(r'\("[^"]+",\s*"([^"]+)"\)', block.group(1))
    assets = ANDROID_RES / "docs"
    if len(rels) != 32:
        return False
    return all((assets / rel).is_file() for rel in rels) and 'copyTree(ctx, "docs", root)' in (
        ANDROID / "java/com/workbuddy/meow/MeowAssets.kt").read_text(encoding="utf-8")


def check_mobile_ui_and_env() -> dict:
    ui_dir = ANDROID_RES / "mobile-ui"
    css = (ui_dir / "mobile.css").read_text(encoding="utf-8")
    html = (ui_dir / "index.html").read_text(encoding="utf-8")
    js = (ui_dir / "mobile.js").read_text(encoding="utf-8")
    proj = ANDROID.parent.parent
    manifest = (ANDROID / "AndroidManifest.xml").read_text(encoding="utf-8")
    bridge = (ANDROID / "java/com/workbuddy/meow/MeowIpcBridge.kt").read_text(encoding="utf-8")
    main_kt = (ANDROID / "java/com/workbuddy/meow/MainActivity.kt").read_text(encoding="utf-8")
    python_kt = (ANDROID / "java/com/workbuddy/meow/MeowPython.kt").read_text(encoding="utf-8")
    gradle = (proj / "build.gradle.kts").read_text(encoding="utf-8")
    ffi = (ROOT / "crates/meow-ffi/src/lib.rs").read_text(encoding="utf-8")
    runtime_kt = (ANDROID / "java/com/workbuddy/meow/MeowPageRuntime.kt").read_text(encoding="utf-8")
    checks = {
        "portrait_layout": "--tab-h" in css and ".tabbar" in css and "@media (orientation: portrait)" in css and 'id="tabbar"' in html,
        "landscape_layout": "@media (orientation: landscape)" in css and ".rail" in css,
        "design_tokens": all(t in css for t in ("--primary:", "--radius:", "--shadow:", "--text-main:")),
        "mobile_ui_wired": "mobile-ui/index.html" in main_kt and "AndroidMeow" in main_kt,
        "launcher_icon": 'android:icon="@mipmap/ic_launcher"' in manifest and (ANDROID / "res/mipmap-xxxhdpi/ic_launcher.png").is_file(),
        "adaptive_icon": (ANDROID / "res/mipmap-anydpi-v26/ic_launcher.xml").is_file(),
        "terms_stable_log": "termsLogPath()" in bridge and "meow-terms-signatures.jsonl" in bridge,
        "rust_data_dir_override": 'MeowBridge.init("zh-CN", assetsDir.absolutePath)' in main_kt
            and "meow_init_ext" in ffi
            and "set_user_data_dir" in (ROOT / "crates/meow-core/src/platform.rs").read_text(encoding="utf-8"),
        "terms_faithful_response": "if (r.has(\"ok\")) r" in bridge and "terms::status_response" in ffi,
        "bundled_python": "com.chaquo.python" in gradle and "version = \"3.13\"" in gradle,
        "python_deps": 'install("numpy' in gradle and 'install("fonttools"' in gradle,
        "python_decipher_assets": (ANDROID_RES / "python/decipher/ref_bits.npy").is_file()
            and (ANDROID_RES / "python/decipher/ref_chars.json").is_file()
            and (ANDROID_RES / "python/decipher/mobile_decipher.py").is_file()
            and (ANDROID / "python/meow_decipher.py").is_file(),
        "python_auto_setup": "MeowPython.setup" in main_kt and "MeowBridge.envReport" in python_kt,
        "rust_env_info": '"env-info"' in ffi and '"font-decode"' in ffi,
        "ui_files_present": all((ui_dir / f).is_file() for f in ("index.html", "mobile.css", "mobile.js", "app.png")),
        "terms_sheet": "termsStatus" in js and "termsSign" in js and "termsMask" in html,
        "webview_main_thread": "handler.post" in bridge and "dispatch(id, method, args)" in bridge
            and "private fun onUi" in (ANDROID / "java/com/workbuddy/meow/MeowPageRuntime.kt").read_text(encoding="utf-8"),
        "detect_slime_panel": all(k in html for k in ("detPane", "detRose", "detVerdict", "panel.css", "rose.css",
            "rose-chart.js", "detection/panel.js", "data-tab=\"detect\""))
            and "DetPanel.init" in js,
        "md_reader_ui": all(k in html for k in ("readerMask", "readerNav", "readerContent", "md-view.js", "btnOpenReader"))
            and "window.__mdview.render" in js and "openReader" in js,
        "five_tabs": html.count('data-tab="detect"') == 2 and "repeat(5, 1fr)" in (ui_dir / "mobile.css").read_text(encoding="utf-8"),
        "doc_assets_resolved": check_doc_assets(),
        "credential_login": all(k in html for k in ("loginMask", "loginTabs", "loginAccount", "loginPassword", "loginRemember"))
            and "loginOpen" in js and "savedCredentials" in js and "loginByPhoneAndPwd" in runtime_kt,
        "crash_guard": (ANDROID / "java/com/workbuddy/meow/MeowCrashGuard.kt").is_file()
            and "MeowCrashGuard.install" in main_kt
            and "showDiagnostic" in main_kt
            and "catch (t: Throwable)" in python_kt
            and "catch (t: Throwable)" in bridge,
        "isolated_login_webview": "private val loginWeb: WebView" in runtime_kt
            and "showLoginPage(web: WebView)" in main_kt
            and "loginWeb.loadUrl(url)" in runtime_kt,
        "login_no_twitch": all(k in runtime_kt for k in (
            "cancelLoginTasks()", "loginPollTask", "loginReadyTask", "loginInjectedUrl",
            "autoSubmitAttempted", "isLoginActive()", "loginByPhoneAndPwd"))
            and "page.isLoginActive()" in bridge
            and "loginSubmitting" in js
            and "onLoginHint" in main_kt,
        "font_dynamic_decipher": (
            "fontB64s" in (ROOT / "assets/embedded/mobile_runtime.js").read_text(encoding="utf-8")
            and "decipherResult" in runtime_kt and "applyMapDeep" in runtime_kt
            and "scale=0.078" in (ROOT / "assets/optional/decipher/decipher.py").read_text(encoding="utf-8")
            and (ROOT / "assets/optional/decipher/ref_chars.json").is_file()
            and "live-outline" in (ROOT / "crates/meow-cdp/src/frames.rs").read_text(encoding="utf-8")
        ),
        "doc_loader_adaptive": (
            (UI / "doc-loader.js").is_file() and (ANDROID_RES / "ui/doc-loader.js").is_file()
            and "prepareMarkdown" in (UI / "md-view.js").read_text(encoding="utf-8")
            and "doc-loader.js" in html and "doc-loader.js" in (UI / "index.html").read_text(encoding="utf-8")
            and "setCurrentDoc" in js
        ),
        "question_type_fallback": all(k in PAGE_LIB.read_text(encoding="utf-8")
                                      for k in ("typeFromText", "【单选题】", "不定项选择题")),
        "webview_attach_once": (
            "fun attachLoginPage(web: WebView)" in main_kt
            and "loginHost?.attachLoginPage(loginWeb)" in runtime_kt
            and "WebView(ctx)" in runtime_kt
            and "removeView(web)" not in main_kt
        ),
        "webview_software_layer": (
            "v.setLayerType(View.LAYER_TYPE_SOFTWARE, null)" in runtime_kt
            and "eglSwapBuffersWithDamageKHR" in runtime_kt
        ),
        "ipc_off_main_thread": (
            "private val coreExecutor" in bridge
            and "if (method in heavyMethods) coreExecutor.execute(run)" in bridge
        ),
    }
    return {"checks": checks, "ok": all(checks.values())}


def check_js_syntax() -> dict:
    files = [
        ANDROID_RES / "mobile-ui/mobile.js",
        UI / "doc-loader.js",
        ROOT / "assets/embedded/mobile_runtime.js",
        ROOT / "assets/embedded/mobile_ipc.js",
        ROOT / "assets/embedded/mobile_ipc_ios.js",
        ANDROID_RES / "embedded/mobile_payload_classes.js",
        ANDROID_RES / "embedded/mobile_to_markdown.js",
        ANDROID_RES / "embedded/shim.js",
    ]
    bad = []
    for f in files:
        if not f.is_file():
            bad.append(str(f))
            continue
        try:
            r = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True)
            if r.returncode != 0:
                bad.append(f"{f.name}: {r.stderr.strip()[:200]}")
        except FileNotFoundError:
            return {"skipped": True, "ok": True, "note": "node 不可用，跳过 JS 语法检查"}
    return {"checked": len(files), "bad": bad, "ok": not bad}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", default="")
    args = ap.parse_args()
    report = {
        "version": "1.2-mobile-webview",
        "architecture": "Rust meow-ffi core + native WebView runtime (no CDP)",
        "assets": check_assets(),
        "api": check_api_coverage(),
        "md_reader": check_md_reader(),
        "webview": check_webview_runtime(),
        "mobile_ui_env": check_mobile_ui_and_env(),
        "js": check_js_syntax(),
    }
    report["ok"] = all(v["ok"] for k, v in report.items() if isinstance(v, dict) and "ok" in v)
    if args.json:
        Path(args.json).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
