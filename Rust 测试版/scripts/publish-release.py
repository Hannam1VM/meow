#!/usr/bin/env python3
"""MEOW Beta · 测试包上传与分发

在 Windows 上把 releases/<version>/ 中的多系统测试包发布出去，供 macOS / iOS / Linux 下载测试：
  serve   启动 HTTP 下载服务（默认 127.0.0.1；--host <局域网IP> 可供手机/其他系统访问）
  github  通过 gh CLI 上传到 GitHub Releases（含下载页与 SHA256SUMS）
  package 打包成单一 zip，便于上传到网盘或拷贝到测试机

用法：
  python scripts/publish-release.py serve --host 192.168.1.100 --port 18080
  python scripts/publish-release.py github --repo <owner>/<repo>
  python scripts/publish-release.py package
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import shutil
import socket
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_VERSION = "1.2"


def ensure_release(ver: str, rebuild: bool) -> Path:
    out = ROOT / "releases" / f"v{ver}"
    if rebuild or not (out / "manifest.json").is_file():
        subprocess.run([sys.executable, str(ROOT / "scripts" / "make-release.py"),
                        "--version", ver, "--out", str(out)], check=True)
    if not out.is_dir():
        raise SystemExit(f"发布目录不存在：{out}")
    return out


def lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


def cmd_serve(args) -> int:
    out = ensure_release(args.version, args.rebuild)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(out))
    httpd = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    url = f"http://{args.host if args.host != '127.0.0.1' else lan_ip()}:{args.port}/"
    print(f"MEOW Beta 下载页：{url}")
    print(f"发布目录：{out}")
    print("提示：同局域网的 macOS / iOS / Linux 设备打开该地址即可下载对应测试包；Ctrl+C 停止。")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止下载服务")
    return 0


def find_gh() -> str:
    found = shutil.which("gh")
    if found:
        return found
    for p in (Path.home() / "WorkBuddy/2026-12-18-19-23-11/chaoxing-desktop/.tools/bin/gh.exe",):
        if p.is_file():
            return str(p)
    raise SystemExit("未找到 gh CLI，请先安装并登录：https://cli.github.com/  →  gh auth login")


def gh_release(gh: str, tag: str, title: str, notes: str, files: list[str],
               repo: str, prerelease: bool) -> int:
    cmd = [gh, "release", "create", tag, "--title", title, "--notes", notes]
    if repo:
        cmd += ["--repo", repo]
    if prerelease:
        cmd += ["--prerelease"]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 and "already_exists" not in (r.stderr + r.stdout).lower():
        print(r.stderr, file=sys.stderr)
        return 1
    up = [gh, "release", "upload", tag] + files + (["--repo", repo] if repo else []) + ["--clobber"]
    r2 = subprocess.run(up, capture_output=True, text=True)
    if r2.returncode != 0:
        print(r2.stderr, file=sys.stderr)
        return 1
    print(f"OK: 已上传 {len(files)} 个文件到 GitHub Release {tag}")
    return 0


def cmd_github(args) -> int:
    out = ensure_release(args.version, args.rebuild)
    gh = find_gh()
    tag = args.tag or f"v{args.version}"
    files = [str(p) for p in sorted(out.iterdir()) if p.is_file()]
    return gh_release(gh, tag, f"MEOW {args.version} · 多系统测试包",
                      "在 Windows 汇总构建，供 macOS / iOS / Linux 下载测试。校验见 SHA256SUMS.txt。",
                      files, args.repo, args.prerelease)


def cmd_split(args) -> int:
    """PC 端与移动端分开生成清单/下载页/zip，并分别上传到两个 GitHub Release。"""
    out = ensure_release(args.version, args.rebuild)
    subprocess.run([sys.executable, str(ROOT / "scripts" / "make-release.py"),
                    "--version", args.version, "--out", str(out), "--split"], check=True)
    if args.no_upload:
        return 0
    gh = find_gh()
    notes = (
        "## MEOW {v} · {label}\n\n"
        "同步 Rust 核心题目提取修复（全 frame 收集 / iframe 题目 / 自动切含题 tab / 课程与作业考试扫描）。\n"
        "源码同步分支：`rust-beta`（<https://github.com/Hannam1VM/meow/tree/rust-beta>）。\n"
        "校验：见 `SHA256SUMS.txt`，下载页见 `index.html`。\n"
    )
    for group, label in (("pc", "PC 端"), ("mobile", "移动端")):
        gdir = out / group
        manifest = json.loads((gdir / "manifest.json").read_text(encoding="utf-8"))
        names = {a["name"] for items in manifest["artifacts"].values() for a in items}
        names |= {"index.html", "manifest.json", "SHA256SUMS.txt"}
        files = [str(gdir / n) for n in sorted(names)]
        bundle = ROOT / "dist" / f"MEOW-v{args.version}-{group.upper()}.zip"
        if bundle.is_file():
            files.append(str(bundle))
        tag = f"v{args.version}-{group}"
        rc = gh_release(gh, tag, f"MEOW {args.version} · {label}（题目提取修复版）",
                        notes.format(v=args.version, label=label), files, args.repo, True)
        if rc != 0:
            return rc
    return 0


def build_clean_assets(version: str) -> dict[str, list[str]]:
    """生成干净的 v1.2 分端资产：每端仅一个命名清晰的平台包 + README.md。"""
    import hashlib
    out = ROOT / "dist" / f"v{version}"
    out.mkdir(parents=True, exist_ok=True)
    readme = ROOT / "README.md"
    out_readme = out / "README.md"
    if readme.is_file():
        shutil.copy2(readme, out_readme)
    pc_zip = out / f"meow-v{version}-windows-x86_64.zip"
    win = ROOT / "dist" / "windows-x64"
    with zipfile.ZipFile(pc_zip, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in ("MEOW-Beta.exe", "meow-daemon.exe", "meow_ffi.dll", "WebView2Loader.dll"):
            p = win / name
            if p.is_file():
                zf.write(p, name)
        if readme.is_file():
            zf.write(readme, "README.md")
        # 通用动态字体解密器与参考字模：PC 端随包布置，脱离本机原版工程目录
        decipher = ROOT / "assets" / "optional" / "decipher"
        for name in ("decipher.py", "ref_chars.json", "ref_bits.npy"):
            p = decipher / name
            if p.is_file():
                zf.write(p, "decipher/" + name)
    mobile_apk = out / f"meow-v{version}-android-arm64.apk"
    src_apk = ROOT / "dist" / "android" / "MeowBeta-release.apk"
    if src_apk.is_file():
        shutil.copy2(src_apk, mobile_apk)
    out_readme = out / "README.md"
    if readme.is_file() and readme.resolve() != out_readme.resolve():
        shutil.copy2(readme, out_readme)
    sums = []
    for p in sorted(out.iterdir()):
        if p.is_file() and p.name != "SHA256SUMS.txt":
            sums.append(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}")
    (out / "SHA256SUMS.txt").write_text("\n".join(sums) + "\n", encoding="utf-8")
    groups: dict[str, list[str]] = {"pc": [str(pc_zip)], "mobile": []}
    if mobile_apk.is_file():
        groups["mobile"] = [str(mobile_apk)]
    if readme.is_file():
        groups["pc"].append(str(out_readme))
        groups["mobile"].append(str(out_readme))
    return groups


def cmd_clean(args) -> int:
    """按 v1.2 干净资产规则打包并上传到 PC / 移动端两个 Release。"""
    groups = build_clean_assets(args.version)
    if args.no_upload:
        for g, files in groups.items():
            print(f"  {g}: " + ", ".join(Path(f).name for f in files))
        return 0
    gh = find_gh()
    notes = (
        "## MEOW {v} · {label}\n\n"
        "- 主线：`main` 分支（tag `v1.2`）；后续修复均基于 v1.2。\n"
        "- 包含：全 frame 题目提取与正确 `enc` 的目录/作业/考试扫描修复。\n"
        "- 校验：GitHub 自动显示每个资产的 `sha256` 摘要；本地清单见 `SHA256SUMS.txt`。\n"
        "- 文档与更新记录见 `README.md`。\n"
    )
    for group, label in (("pc", "PC 端"), ("mobile", "移动端")):
        tag = f"v{args.version}-{group}"
        rc = gh_release(gh, tag, f"MEOW {args.version} · {label}",
                        notes.format(v=args.version, label=label),
                        groups[group], args.repo, False)
        if rc != 0:
            return rc
    return 0


def cmd_package(args) -> int:
    out = ensure_release(args.version, args.rebuild)
    dest = ROOT / "dist" / f"MEOW-v{args.version}-release-bundle.zip"
    dest.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(out.iterdir()):
            if p.is_file():
                zf.write(p, p.name)
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    active = sum(1 for v in manifest["artifacts"].values() if v)
    print(f"OK: {dest} ({dest.stat().st_size} bytes, {active} 个平台有产物)")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--version", default=DEFAULT_VERSION)
    ap.add_argument("--rebuild", action="store_true", help="重新生成清单与下载页")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("serve", help="启动 HTTP 下载服务")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=18080)
    p.set_defaults(func=cmd_serve)
    p = sub.add_parser("github", help="上传到 GitHub Releases")
    p.add_argument("--repo", default="")
    p.add_argument("--tag", default="")
    p.add_argument("--prerelease", action="store_true")
    p.set_defaults(func=cmd_github)
    p = sub.add_parser("package", help="打成单一 zip 便于转移上传")
    p.set_defaults(func=cmd_package)
    p = sub.add_parser("split", help="PC 端与移动端分开打包并分别上传到 GitHub Release")
    p.add_argument("--repo", default="")
    p.add_argument("--no-upload", action="store_true", help="只生成分组目录与 zip，不上传")
    p.set_defaults(func=cmd_split)
    p = sub.add_parser("clean", help="v1.2 干净资产：每端仅一个命名清晰的平台包 + README.md")
    p.add_argument("--repo", default="")
    p.add_argument("--no-upload", action="store_true", help="只生成干净资产，不上传")
    p.set_defaults(func=cmd_clean)
    args = ap.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
