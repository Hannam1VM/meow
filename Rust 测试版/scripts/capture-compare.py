#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""在原版 Electron 与 Rust Beta 同尺寸、同状态下采集窗口截图，供 parity-check.py 计算视觉相似度。

说明：
- 采集期间临时最小化遮挡窗口并在 finally 中恢复，避免其它应用遮挡导致假差异。
- 本沙箱环境下 WebView2 渲染进程需要 --no-sandbox，Beta 启动时自动附带。
- 预先启动隔离 Edge 占用 9222（全新临时 profile，无学习通 Cookie），使原版与 Beta 的
  登录状态判定处于同一基线；Beta 的「未到学习通不误报已登录」修正因此得以保留。
- 通过 CDP 在页面加载前把 requestAnimationFrame 时间戳固定为常数，使玫瑰图（史莱姆）
  的 rAF 动画相位与 CSS 动画一样冻结在同一帧，避免跨引擎启动时间差造成伪差异。
"""
from __future__ import annotations

import argparse
import base64
import ctypes
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
from ctypes import wintypes
from pathlib import Path

from PIL import ImageGrab

user32 = ctypes.windll.user32
user32.SetProcessDPIAware()

SW_RESTORE = 9
SW_MINIMIZE = 6
WM_CLOSE = 0x0010
HWND_TOPMOST = wintypes.HWND(-1)
HWND_NOTOPMOST = wintypes.HWND(-2)
SWP_SHOWWINDOW = 0x0040
SWP_NOMOVE = 0x0002
SWP_NOSIZE = 0x0001
GWL_EXSTYLE = -20
WS_EX_TOPMOST = 0x0008

EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def all_windows() -> list[tuple[int, str]]:
    out: list[tuple[int, str]] = []

    def cb(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            n = user32.GetWindowTextLengthW(hwnd)
            buf = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, buf, n + 1)
            out.append((hwnd, buf.value))
        return True

    user32.EnumWindows(EnumProc(cb), 0)
    return out


def find_windows(pid: int) -> list[int]:
    found: list[int] = []
    for hwnd, title in all_windows():
        wpid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
        if wpid.value == pid and ("MEOW" in title or not title):
            found.append(hwnd)
    return found


def rect(hwnd: int) -> tuple[int, int, int, int]:
    r = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return (r.left, r.top, r.right, r.bottom)


def client_bbox(hwnd: int) -> tuple[int, int, int, int]:
    r = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(r))
    pt = wintypes.POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(pt))
    return (pt.x, pt.y, pt.x + r.right, pt.y + r.bottom)


def overlaps(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> bool:
    return not (a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1])


class CdpWs:
    """最小 CDP WebSocket 客户端（无第三方依赖）。"""

    def __init__(self, url: str):
        rest = url.split("://", 1)[1]
        hostport, path = rest.split("/", 1)
        host, port = hostport.split(":")
        self.s = socket.create_connection((host, int(port)), timeout=8)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f"GET /{path} HTTP/1.1\r\nHost: {hostport}\r\nUpgrade: websocket\r\n"
               f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.s.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.s.recv(4096)
        if b"101" not in buf.split(b"\r\n", 1)[0]:
            raise RuntimeError("CDP websocket handshake failed")
        self.buf = buf.split(b"\r\n\r\n", 1)[1]
        self.seq = 0

    def _read(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise EOFError("CDP websocket closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def call(self, method: str, params: dict | None = None):
        self.seq += 1
        cid = self.seq
        payload = json.dumps({"id": cid, "method": method, "params": params or {}}).encode()
        mask = os.urandom(4)
        head = bytearray([0x81])
        n = len(payload)
        if n < 126:
            head.append(0x80 | n)
        elif n < 65536:
            head.append(0x80 | 126)
            head += struct.pack("!H", n)
        else:
            head.append(0x80 | 127)
            head += struct.pack("!Q", n)
        self.s.sendall(bytes(head) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))
        while True:
            b0, b1 = self._read(2)
            opcode, length = b0 & 0x0F, b1 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read(8))[0]
            data = self._read(length)
            if opcode != 1:
                continue
            msg = json.loads(data.decode("utf-8"))
            if msg.get("id") == cid:
                return msg

    def eval(self, expr: str):
        r = self.call("Runtime.evaluate", {"expression": expr, "returnByValue": True})
        return r.get("result", {}).get("result", {}).get("value")

    def close(self):
        try:
            self.s.close()
        except Exception:
            pass


def legacy_local_storage() -> dict[str, str]:
    """只读解析 Electron Local Storage/leveldb/*.log 的 WriteBatch（与 meow_core::storage 一致）。"""
    out: dict[str, str] = {}
    directory = Path.home() / "AppData/Roaming/meow/Local Storage/leveldb"
    if not directory.is_dir():
        return out

    def varint(buf: bytes, pos: int) -> tuple[int, int] | None:
        val, shift = 0, 0
        while pos < len(buf) and shift < 35:
            b = buf[pos]
            pos += 1
            val |= (b & 0x7F) << shift
            if not (b & 0x80):
                return val, pos
            shift += 7
        return None

    ns = b"_file://\x00\x01"
    for log in sorted(directory.glob("*.log")):
        buf = log.read_bytes()
        pos = 0
        while pos + 7 <= len(buf):
            length = struct.unpack_from("<H", buf, pos + 4)[0]
            kind = buf[pos + 6]
            pos += 7
            if pos + length > len(buf):
                break
            rec = buf[pos:pos + length]
            pos += length
            if kind != 1 or len(rec) < 12:
                continue
            cur = 12
            while cur < len(rec):
                tag = rec[cur]
                if tag not in (0x00, 0x01):
                    break
                cur += 1
                kv = varint(rec, cur)
                if not kv:
                    break
                klen, kstart = kv
                kend = kstart + klen
                if kend > len(rec):
                    break
                key = rec[kstart:kend]
                vv = varint(rec, kend)
                if not vv:
                    break
                vlen, vstart = vv
                vend = vstart + vlen
                if vend > len(rec):
                    break
                cur = vend
                if not key.startswith(ns):
                    continue
                name = key[len(ns):].decode("utf-8", "replace")
                if not name:
                    continue
                if tag == 0x00:
                    out.pop(name, None)
                    continue
                raw = rec[vstart:vend]
                if raw.startswith(b"\x01"):
                    raw = raw[1:]
                try:
                    out[name] = raw.decode("utf-8")
                except UnicodeDecodeError:
                    pass
    return out


def freeze_animations(cdp_port: int, url_hint: str, legacy: dict[str, str] | None = None) -> bool:
    """在页面加载前固定 rAF 时间戳、提供旧版配置内存基线并重加载，使两版动画与布局相位一致。"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list", timeout=2) as r:
            targets = json.loads(r.read().decode("utf-8"))
        page = next((t for t in targets if t.get("type") == "page" and url_hint in t.get("url", "")), None)
        if not page:
            return False
        ws = CdpWs(page["webSocketDebuggerUrl"])
        try:
            ws.call("Page.enable")
            # 仅在内存层补齐旧配置（Beta 已通过 shim 迁移）；不写回用户磁盘 localStorage
            legacy_js = json.dumps(legacy or {}, ensure_ascii=False)
            script = (
                "(() => {"
                f" var legacy = {legacy_js};"
                " var origGet = Storage.prototype.getItem;"
                " Storage.prototype.getItem = function(k) {"
                "   var v = origGet.call(this, k);"
                "   return (v === null && Object.prototype.hasOwnProperty.call(legacy, k)) ? legacy[k] : v;"
                " };"
                " var T = 1000000; var orig = window.requestAnimationFrame.bind(window);"
                " window.requestAnimationFrame = function(cb) { return orig(function(){ cb(T); }); };"
                " })();"
            )
            ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": script})
            ws.call("Page.reload", {"ignoreCache": False})
            deadline = time.time() + 10
            while time.time() < deadline:
                try:
                    if ws.eval("document.readyState === 'complete' && !!(document.querySelector('canvas') || window.api)"):
                        return True
                except Exception:
                    pass
                time.sleep(0.2)
            return False
        finally:
            ws.close()
    except Exception as e:
        print(f"freeze_animations({cdp_port}) skipped: {e}")
        return False


def start_isolated_edge() -> tuple[subprocess.Popen | None, str | None]:
    """若 9222 空闲则启动无学习通 Cookie 的隔离 Edge，使两版登录状态基线一致；
    若用户已有 Edge 占用 9222 则直接复用该会话（两版都会连接同一 Edge）。"""
    try:
        with urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=1) as r:
            if r.status == 200:
                print("reusing existing Edge on 9222 as shared baseline")
                return None, None
    except Exception:
        pass
    cands = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    edge = next((c for c in cands if Path(c).is_file()), None)
    if not edge:
        raise RuntimeError("未找到系统 Edge")
    profile = tempfile.mkdtemp(prefix="meow-compare-edge-")
    env = os.environ.copy()
    env.pop("ELECTRON_RUN_AS_NODE", None)
    env.pop("NODE_OPTIONS", None)
    proc = subprocess.Popen([
        edge, "--remote-debugging-port=9222", f"--user-data-dir={profile}",
        "--no-first-run", "--no-default-browser-check", "--disable-sync",
        "--headless=new", "--disable-gpu", "--no-sandbox", "about:blank",
    ], cwd=str(Path(edge).parent), env=env)
    deadline = time.time() + 15
    while time.time() < deadline:
        try:
            with urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=1) as r:
                if r.status == 200:
                    return proc, profile
        except Exception:
            time.sleep(0.25)
    proc.terminate()
    shutil.rmtree(profile, ignore_errors=True)
    raise RuntimeError("隔离 Edge 9222 未就绪")


def capture(exe: Path, out: Path, wait: float, x: int, y: int, w: int, h: int,
            env_extra: dict | None = None, cdp_port: int | None = None,
            url_hint: str = "", legacy: dict[str, str] | None = None) -> None:
    env = os.environ.copy()
    # 宿主把 Electron 强制切到 Node 模式时会导致原版秒退
    env.pop("ELECTRON_RUN_AS_NODE", None)
    env.pop("NODE_OPTIONS", None)
    if env_extra:
        env.update(env_extra)
    # 冻结 CSS 动画到同一帧，避免史莱姆/像素猫相位差造成伪差异
    argv = [str(exe), "--force-prefers-reduced-motion"]
    if cdp_port:
        argv.append(f"--remote-debugging-port={cdp_port}")
    proc = subprocess.Popen(argv, cwd=str(exe.parent), env=env)
    # 把鼠标移出窗口，避免悬停 tooltip 造成偶发伪差异
    user32.SetCursorPos(1900, 1000)
    minimized: list[int] = []
    hwnd = None
    try:
        deadline = time.time() + 25
        while time.time() < deadline:
            wins = find_windows(proc.pid)
            for cand in wins:
                r = rect(cand)
                if r[2] - r[0] >= 900 and r[3] - r[1] >= 600:
                    hwnd = cand
                    break
            if hwnd:
                break
            time.sleep(0.3)
        if hwnd is None:
            raise RuntimeError(f"未找到 {exe.name} 主窗口")

        # 以 1320×860 DIP 为共同基准，按窗口 DPI 换算物理像素，保证 Electron/WebView2 的 CSS 视口一致
        dpi = user32.GetDpiForWindow(hwnd) or 96
        scale = dpi / 96.0
        pw, ph = round(w * scale), round(h * scale)
        user32.ShowWindow(hwnd, SW_RESTORE)
        user32.SetWindowPos(hwnd, HWND_TOPMOST, x, y, pw, ph, SWP_SHOWWINDOW)
        target_rect = (x, y, x + pw, y + ph)
        for other, title in all_windows():
            if other == hwnd or title in ("Program Manager", "NVIDIA GeForce Overlay"):
                continue
            if user32.GetWindowLongW(other, GWL_EXSTYLE) & WS_EX_TOPMOST:
                continue
            if overlaps(rect(other), target_rect) and rect(other)[2] - rect(other)[0] > 200:
                user32.ShowWindow(other, SW_MINIMIZE)
                minimized.append(other)
        # 最小化其它窗口后重新assert目标窗口，防止其被连带最小化
        user32.ShowWindow(hwnd, SW_RESTORE)
        user32.SetWindowPos(hwnd, HWND_TOPMOST, x, y, pw, ph, SWP_SHOWWINDOW)
        if cdp_port and url_hint:
            time.sleep(1.0)
            if freeze_animations(cdp_port, url_hint, legacy):
                print(f"frozen rAF phase & legacy baseline for {exe.name} via CDP {cdp_port}")
        time.sleep(wait)
        # 迭代校正窗口外框，使两款应用的客户端区域（CSS 视口）像素级对齐
        want = (x, y, x + pw, y + ph)
        for _ in range(3):
            if rect(hwnd)[2] - rect(hwnd)[0] < 900:
                user32.ShowWindow(hwnd, SW_RESTORE)
                user32.SetWindowPos(hwnd, HWND_TOPMOST, x, y, pw, ph, SWP_SHOWWINDOW)
                time.sleep(0.3)
            box = client_bbox(hwnd)
            dx, dy = want[0] - box[0], want[1] - box[1]
            dw, dh = (want[2] - want[0]) - (box[2] - box[0]), (want[3] - want[1]) - (box[3] - box[1])
            or_ = rect(hwnd)
            user32.SetWindowPos(hwnd, HWND_TOPMOST, or_[0] + dx, or_[1] + dy,
                                or_[2] - or_[0] + dw, or_[3] - or_[1] + dh, SWP_SHOWWINDOW)
            time.sleep(0.4)
        time.sleep(0.6)
        if rect(hwnd)[2] - rect(hwnd)[0] < 900:
            user32.ShowWindow(hwnd, SW_RESTORE)
            user32.SetWindowPos(hwnd, HWND_TOPMOST, x, y, pw, ph, SWP_SHOWWINDOW)
            time.sleep(0.5)
        box = client_bbox(hwnd)
        if box[2] - box[0] < 900:
            raise RuntimeError(f"{exe.name} 窗口仍处于最小化/异常状态: {box}")
        user32.SetCursorPos(1900, 1000)
        time.sleep(0.3)
        out.parent.mkdir(parents=True, exist_ok=True)
        shot = ImageGrab.grab(bbox=box)
        # 排除 DWM 圆角窗口外 2px 的桌面壁纸/投影像素（非应用 UI，避免伪差异）
        shot = shot.crop((2, 2, shot.width - 2, shot.height - 2))
        shot.save(out)
        print(f"captured {exe.name} -> {out} (bbox={box}, saved={shot.size})")
    finally:
        if hwnd:
            user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE)
        for other in minimized:
            user32.ShowWindow(other, SW_RESTORE)
        for h in find_windows(proc.pid):
            user32.PostMessageW(h, WM_CLOSE, 0, 0)
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait(timeout=5)
        time.sleep(1.0)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--orig", type=Path, default=Path(r"C:/Users/17778/Desktop/meow/源码工程/chaoxing-desktop/dist/win-unpacked/MEOW.exe"))
    ap.add_argument("--beta", type=Path, default=Path(__file__).resolve().parent.parent / "dist/windows-x64/MEOW-Beta.exe")
    ap.add_argument("--dir", type=Path, default=Path(__file__).resolve().parent.parent / "docs/compare")
    ap.add_argument("--wait", type=float, default=5.0)
    args = ap.parse_args()
    args.dir.mkdir(parents=True, exist_ok=True)
    args.beta = args.beta.resolve()
    legacy = legacy_local_storage()
    print(f"legacy localStorage baseline: {sorted(legacy)}")
    edge_proc, edge_profile = start_isolated_edge()
    try:
        capture(args.orig, args.dir / "orig.png", args.wait, 80, 40, 1320, 860,
                cdp_port=9235, url_hint="index.html", legacy=legacy)
        capture(args.beta, args.dir / "beta.png", args.wait, 80, 40, 1320, 860,
                {"MEOW_CAPTURE_FREEZE": "1",
                 "MEOW_BIND": "127.0.0.1:17801",
                 "MEOW_FRESH_WEBVIEW": "compare"})
    finally:
        if edge_proc is not None:
            edge_proc.terminate()
            try:
                edge_proc.wait(timeout=6)
            except subprocess.TimeoutExpired:
                edge_proc.kill()
        if edge_profile:
            shutil.rmtree(edge_profile, ignore_errors=True)
        time.sleep(0.5)
    diag = Path.home() / "AppData/Roaming/meow/ui-diag.json"
    if diag.is_file():
        shutil.copy2(diag, args.dir / "ui-diag.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
