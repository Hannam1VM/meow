#!/usr/bin/env python3
"""MEOW Rust Beta 实机功能回归：通过 WebView2 CDP 真实点击原版按钮并校验原生窗口状态。

覆盖用户反馈的窗口控制、登录状态、MD 阅读器，以及新增的卸载/更新/下载逻辑。
"""
import argparse
import base64
import json
import os
import socket
import struct
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

import win32con
import win32gui
import win32process

ROOT = Path(__file__).resolve().parent.parent
EXE = ROOT / "dist/windows-x64/MEOW-Beta.exe"
CDP_PORT = 9229
HTTP_PORT = 17899


def http_json(url, timeout=3):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def wait_until(fn, timeout=30.0, interval=0.25, desc="condition"):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
            if last:
                return last
        except Exception as e:
            last = e
        time.sleep(interval)
    raise TimeoutError(f"timeout waiting {desc}: {last}")


class Ws:
    def __init__(self, url):
        rest = url.split("://", 1)[1]
        hostport, path = rest.split("/", 1)
        host, port = hostport.split(":")
        self.s = socket.create_connection((host, int(port)), timeout=10)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f"GET /{path} HTTP/1.1\r\nHost: {hostport}\r\nUpgrade: websocket\r\n"
               f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.s.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.s.recv(4096)
        if b"101" not in buf.split(b"\r\n", 1)[0]:
            raise RuntimeError("ws handshake failed: " + buf[:200].decode(errors="replace"))
        self.buf = buf.split(b"\r\n\r\n", 1)[1]
        self.seq = 0

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise EOFError("ws closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send(self, text):
        payload = text.encode()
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
        head += mask
        self.s.sendall(bytes(head) + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))

    def recv(self):
        while True:
            b0, b1 = self._read(2)
            opcode, length = b0 & 0x0F, b1 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read(8))[0]
            data = self._read(length)
            if opcode == 1:
                return data.decode("utf-8")
            if opcode == 9:
                self.s.sendall(bytes([0x8A, 0x80]) + os.urandom(4))

    def call(self, method, params=None):
        self.seq += 1
        cid = self.seq
        self.send(json.dumps({"id": cid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.recv())
            if msg.get("id") == cid:
                return msg

    def evaluate(self, expr, await_promise=True):
        r = self.call("Runtime.evaluate", {
            "expression": expr, "awaitPromise": await_promise,
            "returnByValue": True, "userGesture": True,
        })
        if "exceptionDetails" in r.get("result", {}):
            raise RuntimeError("JS exception: " + json.dumps(r["result"]["exceptionDetails"], ensure_ascii=False))
        return r.get("result", {}).get("result", {}).get("value")

    def close(self):
        try:
            self.s.close()
        except Exception:
            pass


def is_maximized(hwnd):
    return win32gui.GetWindowPlacement(hwnd)[1] == win32con.SW_SHOWMAXIMIZED


def find_hwnd(pid):
    found = []
    def cb(hwnd, _):
        _, wpid = win32process.GetWindowThreadProcessId(hwnd)
        if wpid == pid and win32gui.IsWindowVisible(hwnd) and "MEOW" in win32gui.GetWindowText(hwnd):
            found.append(hwnd)
    win32gui.EnumWindows(cb, None)
    return found[0] if found else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--wait", type=float, default=8.0)
    args = ap.parse_args()
    env = os.environ.copy()
    env.pop("ELECTRON_RUN_AS_NODE", None)
    env.pop("NODE_OPTIONS", None)
    env["MEOW_BIND"] = f"127.0.0.1:{HTTP_PORT}"
    env["MEOW_FRESH_WEBVIEW"] = f"verify-{int(time.time())}"
    env["MEOW_DEBUG_WEBVIEW"] = "1"
    env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
        "--no-sandbox --disable-gpu-sandbox --remote-debugging-port=%d" % CDP_PORT)
    proc = subprocess.Popen([str(EXE)], cwd=str(EXE.parent), env=env)
    ws = None
    results = []
    canary = EXE.parent / "meow-update-verify.txt"
    try:
        wait_until(lambda: http_json(f"http://127.0.0.1:{HTTP_PORT}/health"), 25, desc="daemon health")
        target = wait_until(lambda: next(
            (t for t in http_json(f"http://127.0.0.1:{CDP_PORT}/json/list")
             if t.get("type") == "page" and f"127.0.0.1:{HTTP_PORT}/ui/index.html" in t.get("url", "")),
            None), 35, desc="webview2 page")
        ws = Ws(target["webSocketDebuggerUrl"])
        wait_until(lambda: ws.evaluate("!!(window.api && document.readyState === 'complete')"), 25, desc="ui ready")
        hwnd = wait_until(lambda: find_hwnd(proc.pid), 20, desc="window hwnd")
        time.sleep(args.wait)

        def check(name, cond, detail=""):
            results.append((name, bool(cond), detail))
            print(("PASS" if cond else "FAIL"), name, detail, flush=True)

        # 1. 窗口控制按钮（真实点击原版 DOM 按钮 + Win32 窗口状态）
        ws.evaluate("document.getElementById('winMin').click()")
        minimized = wait_until(lambda: win32gui.IsIconic(hwnd), 4, 0.1, "minimize")
        check("winMin -> IsIconic", minimized)
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        wait_until(lambda: not win32gui.IsIconic(hwnd), 4, 0.1, "restore from minimize")
        ws.evaluate("document.getElementById('winMax').click()")
        zoomed = wait_until(lambda: is_maximized(hwnd), 4, 0.1, "maximize")
        check("winMax -> IsZoomed", zoomed,
              "dataset.maxed=" + str(ws.evaluate("document.getElementById('winMax').dataset.maxed")))
        ws.evaluate("document.getElementById('winMax').click()")
        restored = wait_until(lambda: not is_maximized(hwnd), 4, 0.1, "restore from maximize")
        check("winMax again -> restore", restored,
              "dataset.maxed=" + str(ws.evaluate("document.getElementById('winMax').dataset.maxed")))

        # 2. 登录状态：没有学习通页面时绝不误报已登录
        st = ws.evaluate("window.api.status()")
        check("status -> no false login", isinstance(st, dict) and st.get("loggedIn") is not True,
              json.dumps(st, ensure_ascii=False)[:180])

        # 3. MD 阅读器：打开内嵌文档 + 预览/编辑切换
        doc = ws.evaluate("window.api.openDoc('features')")
        ok_doc = isinstance(doc, dict) and doc.get("ok") is True and len(doc.get("content", "")) > 100
        check("openDoc('features')", ok_doc, "len=" + str(len(doc.get("content", ""))) if isinstance(doc, dict) else "")
        ws.evaluate("document.querySelector('[data-doc=\"features\"]') && document.querySelector('[data-doc=\"features\"]').click()")
        time.sleep(0.6)
        check("MD preview rendered", ws.evaluate("!!document.querySelector('#editor .mv') && document.getElementById('mdTitle').textContent.length > 0"),
              "title=" + str(ws.evaluate("document.getElementById('mdTitle').textContent")))
        ws.evaluate("document.getElementById('btnMdEdit').click()")
        time.sleep(0.4)
        check("MD edit toggles", ws.evaluate("document.getElementById('btnMdEdit').classList.contains('act')"))

        # 4. 卸载逻辑
        ws.evaluate("document.getElementById('btnOpenUninstall').click()")
        time.sleep(0.4)
        check("uninstall overlay", ws.evaluate("document.getElementById('uninstallOverlay').classList.contains('open')"))
        un = ws.evaluate("window.api.openUninstaller()")
        check("openUninstaller -> PORTABLE (green build)", isinstance(un, dict) and un.get("message") == "PORTABLE",
              json.dumps(un, ensure_ascii=False))
        api_un = http_json(f"http://127.0.0.1:{HTTP_PORT}/api", timeout=4) if False else None
        cleared = ws.evaluate("window.api.clearAppData()")
        check("clearAppData", isinstance(cleared, dict) and cleared.get("ok") is True,
              json.dumps(cleared, ensure_ascii=False)[:160])

        # 5. 更新/下载逻辑
        ui = ws.evaluate("window.api.updateInfo()")
        check("updateInfo", isinstance(ui, dict) and ui.get("ok") is True
              and isinstance(ui.get("packages"), list) and ui.get("currentVersion"),
              json.dumps({k: ui.get(k) for k in ("currentVersion", "packages", "updateDir")}, ensure_ascii=False)[:200])
        pkg = ROOT / "dist/windows-x64/updates/meow-verify-update.zip"
        pkg.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(pkg, "w") as z:
            z.writestr("meow-update-verify.txt", "MEOW update apply verification")
        if canary.exists():
            canary.unlink()
        res = ws.evaluate("window.api.applyUpdate(%s)" % json.dumps(str(pkg)))
        check("applyUpdate unpacks to app dir", isinstance(res, dict) and res.get("ok") is True
              and canary.is_file(), json.dumps(res, ensure_ascii=False)[:160])
        if canary.exists():
            canary.unlink()
        if pkg.exists():
            pkg.unlink()

        # 6. 关闭按钮走退出确认
        ws.evaluate("document.getElementById('winClose').click()")
        time.sleep(0.4)
        check("winClose -> ask-exit overlay", ws.evaluate("document.getElementById('exitOverlay').classList.contains('open')"))
        ws.evaluate("document.getElementById('exitStay').click()")
        time.sleep(0.2)
        check("exitStay dismisses overlay", not ws.evaluate("document.getElementById('exitOverlay').classList.contains('open')"))

        bad = [r for r in results if not r[1]]
        print(f"\nSUMMARY: {len(results) - len(bad)}/{len(results)} passed")
        return 1 if bad else 0
    finally:
        if ws:
            ws.close()
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    sys.exit(main())
