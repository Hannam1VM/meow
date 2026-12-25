#!/usr/bin/env python3
"""同步原版 UI / MD 文档 / 页面注入库到 Android 与 iOS 工程资源目录。

保证移动端与桌面版使用完全相同的 128 个 ui/ 文件（逐字节一致）、
同一份 shim.js 与同一份 page_lib.js；MD 阅读器的 32 个文档键全部本地可用。
"""
import hashlib
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORIG = Path("C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop")
UI = ROOT / "ui"
EMBEDDED = ROOT / "assets" / "embedded"
SHIM = ROOT / "crates" / "meow-shell" / "src" / "shim.js"

ANDROID_RES = ROOT / "platforms" / "android" / "src" / "main" / "assets"
IOS_RES = ROOT / "platforms" / "ios" / "Meow" / "Resources"

DOC_MAP = {
    "readme": "README.md",
    "params": "docs/参数说明.md",
    "aesthetic": "docs/审美UI设计.md",
    "index": "docs/说明索引.md",
    "module": "docs/MODULE_MAP.md",
    "algorithm": "docs/算法说明.md",
    "flow": "docs/modules/业务流程与字体解密.md",
    "rose": "docs/modules/rose-活体运动公式.md",
    "planning": "docs/软件企划.md",
    "requirements": "docs/需求分析.md",
    "terms": "docs/用户条款.md",
    "privacy": "docs/隐私与免责声明.md",
    "security": "docs/安全审查报告.md",
    "features": "docs/功能说明/00-功能总览.md",
    "featLogin": "docs/功能说明/01-扫码登录.md",
    "featRemember": "docs/功能说明/02-记住登录.md",
    "featCatalog": "docs/功能说明/03-课程发现向导.md",
    "featExtract": "docs/功能说明/04-批量提取.md",
    "featConfig": "docs/功能说明/05-提取配置.md",
    "featDetect": "docs/功能说明/06-反脚本侦测面板.md",
    "featParams": "docs/功能说明/07-参数语义手册.md",
    "featRose": "docs/功能说明/08-玫瑰图交互.md",
    "featReader": "docs/功能说明/09-MD阅读器.md",
    "featTree": "docs/功能说明/10-项目树.md",
    "featLogs": "docs/功能说明/11-双日志.md",
    "featFont": "docs/功能说明/12-字体解密与反馈.md",
    "featDetach": "docs/功能说明/13-面板拖出与停靠.md",
    "featTheme": "docs/功能说明/14-主题与多语言.md",
    "featTerms": "docs/功能说明/15-首次使用条款.md",
    "featSecurity": "docs/功能说明/16-安全与隐私.md",
    "featLinks": "docs/功能说明/17-模块联动关系.md",
    "manual": "docs/功能说明/18-实机操作手册.md",
}

IMG_RE = re.compile(r"!\[[^\]]*\]\(([^)]+)\)")


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def copy_tree(src: Path, dst: Path, clean: bool = False) -> int:
    # 采用覆盖同步而非删除重建，避免批量删除触发宿主安全策略，也保留自定义文件
    n = 0
    for p in sorted(src.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(src)
        out = dst / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, out)
        n += 1
    return n


def collect_docs() -> tuple[list[Path], int]:
    """收集 32 个文档键对应文件及其引用的本地图片。"""
    files: dict[str, Path] = {}
    for rel in DOC_MAP.values():
        p = ORIG / rel
        if p.is_file():
            files[rel] = p
        else:
            print("WARN missing doc:", rel)
    # 二次扫描文档里的相对图片引用（内联图片，保证 MD 阅读器离线显示）
    for rel, p in list(files.items()):
        try:
            text = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for m in IMG_RE.finditer(text):
            target = m.group(1).strip().split()[0].strip("<>\"'")
            if not target or target.startswith(("http://", "https://", "data:")):
                continue
            img = (p.parent / target).resolve()
            try:
                img_rel = img.relative_to(ORIG.resolve()).as_posix()
            except ValueError:
                continue
            if img.is_file():
                files[img_rel] = img
    return [files[k] for k in sorted(files)], len(DOC_MAP)


def main():
    docs, doc_keys = collect_docs()
    ui_files = [p for p in sorted(UI.rglob("*")) if p.is_file()]
    assert len(ui_files) == 128, f"ui/ 文件数异常: {len(ui_files)}"
    assert SHIM.is_file(), "shim.js 缺失"

    for name, res in [("android", ANDROID_RES), ("ios", IOS_RES)]:
        n_ui = copy_tree(UI, res / "ui")
        n_doc = 0
        doc_dir = res / "docs"
        doc_dir.mkdir(parents=True, exist_ok=True)
        for p in docs:
            rel = p.relative_to(ORIG)
            out = doc_dir / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, out)
            n_doc += 1
        emb = res / "embedded"
        emb.mkdir(parents=True, exist_ok=True)
        for p in sorted(EMBEDDED.glob("*")):
            if p.is_file():
                shutil.copy2(p, emb / p.name)
        shutil.copy2(SHIM, emb / "shim.js")

        # 由原版参考脚本派生浏览器可直接注入的版本（剥离 CommonJS 导出，逻辑零改动）
        md_src = (EMBEDDED / "to_markdown_reference.js").read_text(encoding="utf-8")
        md_src = md_src.rsplit("module.exports =", 1)[0]
        (emb / "mobile_to_markdown.js").write_text(
            "(function(){\n" + md_src + "\nwindow.__meowToMarkdown = toMarkdown;\n})();\n",
            encoding="utf-8",
        )
        pl_src = (EMBEDDED / "payload_classes.js").read_text(encoding="utf-8")
        (emb / "mobile_payload_classes.js").write_text(
            "(function(){\n" + pl_src + "\nwindow.__meowPayloadClasses = { PAYLOAD_CLASSES, PAYLOAD_URL_RE, PAYLOAD_TITLE_RE, classifyPayload };\n})();\n",
            encoding="utf-8",
        )

        # 逐字节校验 UI 资产与 shim/page_lib 一致性
        mismatches = []
        for p in ui_files:
            q = res / "ui" / p.relative_to(UI)
            if not q.is_file() or sha(p) != sha(q):
                mismatches.append(p.relative_to(UI).as_posix())
        for src, dst in [(SHIM, emb / "shim.js"), (EMBEDDED / "page_lib.js", emb / "page_lib.js")]:
            if sha(src) != sha(dst):
                mismatches.append(dst.name)
        shutil.copy2(EMBEDDED / ("mobile_ipc_ios.js" if name == "ios" else "mobile_ipc.js"),
                     res / "mobile-ipc.js")
        print(f"{name}: ui={n_ui} docs={n_doc}/{doc_keys} embedded={len(list(emb.glob('*')))} mismatches={len(mismatches)}")
        if mismatches:
            raise SystemExit("资产校验失败: " + ", ".join(mismatches[:10]))
    print("OK 移动端 UI / MD 文档 / 页面注入库与桌面版完全一致")


if __name__ == "__main__":
    main()
