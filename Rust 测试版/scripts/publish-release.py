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
DEFAULT_VERSION = "1.1.4-beta"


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


def cmd_github(args) -> int:
    out = ensure_release(args.version, args.rebuild)
    if not shutil.which("gh"):
        raise SystemExit("未找到 gh CLI，请先安装并登录：https://cli.github.com/  →  gh auth login")
    tag = args.tag or f"v{args.version}"
    files = [str(p) for p in sorted(out.iterdir()) if p.is_file()]
    cmd = ["gh", "release", "create", tag, "--title", f"MEOW {args.version} · 多系统测试包",
           "--notes", "在 Windows 汇总构建，供 macOS / iOS / Linux 下载测试。校验见 SHA256SUMS.txt。"]
    if args.repo:
        cmd += ["--repo", args.repo]
    if args.prerelease:
        cmd += ["--prerelease"]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 and "already_exists" not in (r.stderr + r.stdout).lower():
        print(r.stderr, file=sys.stderr)
        return 1
    up = ["gh", "release", "upload", tag] + files + (["--repo", args.repo] if args.repo else []) + ["--clobber"]
    r2 = subprocess.run(up, capture_output=True, text=True)
    if r2.returncode != 0:
        print(r2.stderr, file=sys.stderr)
        return 1
    print(f"OK: 已上传 {len(files)} 个文件到 GitHub Release {tag}")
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
    args = ap.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
