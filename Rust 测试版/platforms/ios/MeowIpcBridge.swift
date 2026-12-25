import Foundation
import WebKit
import UIKit

/// 原版 preload.js / shim.js 的 window.api 全量原生实现（iOS 独立版）。
/// 页面采集走 MeowPageRuntime（WKWebView），业务规则走 Rust meow-ffi。
final class MeowIpcBridge: NSObject, WKScriptMessageHandler {
    let uiWeb: WKWebView
    var page: MeowPageRuntime!
    let resources: URL
    let assetsDir: URL
    private var running = false
    private var stopped = false
    private var done = 0
    private var total = 0
    private var extractDir: URL

    init(uiWeb: WKWebView, resources: URL, assetsDir: URL) {
        self.uiWeb = uiWeb
        self.resources = resources
        self.assetsDir = assetsDir
        self.extractDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
            .appendingPathComponent("MEOW", isDirectory: true)
        try? FileManager.default.createDirectory(at: extractDir, withIntermediateDirectories: true)
        super.init()
        self.page = MeowPageRuntime(owner: self, resources: resources)
    }

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "ipc", let text = message.body as? String,
              let data = text.data(using: .utf8),
              let req = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let id = req["id"] as? Int ?? 0
        if id == 0 { return }
        let method = req["method"] as? String ?? ""
        let args = req["args"] as? [Any] ?? []
        DispatchQueue.main.async { self.dispatch(id: id, m: method, args: args) }
    }

    private func respond(_ id: Int, _ resp: [String: Any]) {
        var out = resp
        if out["ok"] as? Bool == true, let data = out["data"] as? [String: Any] {
            for (k, v) in data where out[k] == nil { out[k] = v }
        }
        guard let json = try? JSONSerialization.data(withJSONObject: out),
              let js = String(data: json, encoding: .utf8) else { return }
        uiWeb.evaluateJavaScript("window.__meowResolve && window.__meowResolve(\(id), \(js));", completionHandler: nil)
    }

    private func emit(_ event: String, _ payload: [String: Any]) {
        guard let json = try? JSONSerialization.data(withJSONObject: payload),
              let js = String(data: json, encoding: .utf8) else { return }
        uiWeb.evaluateJavaScript("window.__meowEmit && window.__meowEmit('\(event)', \(js));", completionHandler: nil)
    }

    func core(_ method: String, _ params: [String: Any] = [:]) -> [String: Any] {
        var p = params
        if p["docsDir"] == nil { p["docsDir"] = assetsDir.appendingPathComponent("docs").path }
        return MeowBridge.localCall(method, p) ?? ["ok": false, "error": "Rust 核心返回为空"]
    }

    func toMarkdown(_ result: [String: Any]) -> String {
        let r = core("result-to-markdown", ["result": result, "onlyAnswers": false])
        return r["markdown"] as? String ?? ""
    }

    private func a(_ args: [Any], _ i: Int) -> Any? { i < args.count ? args[i] : nil }

    private func dispatch(id: Int, m: String, args: [Any]) {
        switch m {
        case "launch-edge", "set-edge-visible", "release-qr-tab", "qr-login-release", "set-browser-path",
             "deploy-decipher", "pick-browser", "set-titlebar-theme", "minimize",
             "maximize", "window-request-close", "window-minimize", "window-maximize",
             "confirm-quit", "restart-app", "window-drag":
            respond(id, ["ok": true, "data": ["ok": true, "runtime": "webview"]])

        case "status":
            page.status { respond(id, $0) }

        case "qr-login-fetch", "qrFetch":
            let force = (a(args, 0) as? [String: Any])?["forceRefresh"] as? Bool
                ?? (a(args, 0) as? Bool) ?? false
            page.qrFetch(force) { respond(id, $0) }

        case "save-auth", "saveAuth":
            let n = HTTPCookieStorage.shared.cookies?.filter {
                $0.domain.contains("chaoxing.com")
            }.count ?? 0
            respond(id, ["ok": true, "data": ["ok": true, "authSaved": true,
                                              "cookies": n, "count": n, "path": "WKHTTPCookieStore"]])

        case "restore-auth", "restoreAuth":
            respond(id, ["ok": true, "data": ["ok": true, "count": 1]])

        case "auth-file-info":
            respond(id, ["ok": true, "file": assetsDir.path, "exists": true, "size": 0])

        case "discover-courses", "plan-extraction", "scan-catalog", "scan-knowledge",
             "scan-homework-exams", "list-pages":
            page.scanPayloads { [weak self] r in
                guard let self = self else { return }
                let urls = r["urls"] as? [String] ?? []
                var items: [[String: Any]] = []
                var courses: [[String: Any]] = []
                for u in urls {
                    let cls = self.core("classify-payload", ["text": "", "url": u])["payload"] as? [String: Any] ?? [:]
                    let label = cls["label"] as? String ?? "含题页面"
                    let item: [String: Any] = ["url": u, "title": label,
                        "kind": cls["group"] as? String ?? "quiz", "label": label, "payload": cls]
                    items.append(item)
                    let cid = u.split(separator: "courseId=").dropFirst().first?
                        .split(separator: "&").first.map(String.init) ?? "default"
                    if let idx = courses.firstIndex(where: { ($0["id"] as? String) == cid }) {
                        var list = courses[idx]["items"] as? [[String: Any]] ?? []
                        list.append(item); courses[idx]["items"] = list
                    } else {
                        courses.append(["id": cid, "name": label, "selected": true, "items": [item]])
                    }
                }
                let data: [String: Any]
                switch m {
                case "discover-courses":
                    data = ["ok": true, "courses": courses, "count": courses.count, "stopped": false]
                case "scan-knowledge":
                    data = ["ok": true, "items": items, "count": items.count]
                case "list-pages":
                    data = ["ok": true, "pages": urls]
                default:
                    data = ["ok": true, "items": items, "pages": items, "count": items.count,
                            "skippedHomework": 0, "skippedExams": 0, "stopped": false]
                }
                self.emit("discover-progress", ["done": courses.count, "total": courses.count, "label": "发现完成"])
                self.emit("plan-progress", ["done": items.count, "total": items.count, "label": "计划就绪"])
                respond(id, ["ok": true, "data": data])
            }

        case "extract", "extract-open":
            if running { respond(id, ["ok": false, "error": "已有提取任务运行中"]); return }
            let list = a(args, 0) as? [Any] ?? []
            let waitMs = (a(args, 1) as? NSNumber)?.doubleValue ?? 9000
            let mode = a(args, 2) as? String ?? "knowledge"
            var urls: [String] = []
            var meta: [String: [String: Any]] = [:]
            for v in list {
                if let s = v as? String { urls.append(s) }
                else if let o = v as? [String: Any], let u = o["url"] as? String {
                    urls.append(u); meta[u] = o
                }
            }
            running = true; stopped = false; done = 0; total = urls.count
            var results: [[String: Any]] = []
            func next(_ i: Int) {
                if stopped || i >= urls.count {
                    running = false
                    emit("progress", ["done": done, "total": total, "label": "提取完成"])
                    respond(id, ["ok": true, "data": ["ok": true, "results": results,
                                                      "count": results.count, "stopped": stopped]])
                    return
                }
                let url = urls[i]
                emit("progress", ["done": done, "total": total, "label": url])
                emit("progress-heartbeat", ["url": url, "done": done])
                page.collect(url, waitMs: waitMs) { [weak self] r in
                    guard let self = self else { return }
                    var row = r
                    if let info = meta[url] {
                        for k in ["kind", "title", "course"] {
                            if let v = info[k] { row[k == "title" ? "label" : k] = v }
                        }
                    }
                    row["mode"] = mode
                    results.append(row)
                    self.done += 1
                    self.emit("result-stream", ["ok": row["ok"] as? Bool ?? false,
                        "done": self.done, "total": self.total, "result": row])
                    next(i + 1)
                }
            }
            next(0)

        case "cancel-extraction", "cancelExtraction":
            stopped = true; page.cancel()
            respond(id, ["ok": true, "data": ["ok": true]])

        case "job-status", "jobStatus":
            respond(id, ["ok": true, "data": ["running": running, "stopped": stopped,
                                              "done": done, "total": total]])

        case "save-file", "save-batch", "save-to-bin":
            let list: [[String: Any]]
            if m == "save-file" {
                list = [["name": a(args, 0) as? String ?? "MEOW.md", "kind": "课程例题",
                         "content": a(args, 1) as? String ?? ""]]
            } else {
                list = a(args, 0) as? [[String: Any]] ?? []
            }
            var saved: [[String: Any]] = []
            for f in list {
                let name = (f["name"] as? String ?? "MEOW.md")
                    .replacingOccurrences(of: "[^\\w\\u4e00-\\u9fa5.\\-]", with: "_", options: .regularExpression)
                let out = extractDir.appendingPathComponent(name)
                try? (f["content"] as? String ?? "").write(to: out, atomically: true, encoding: .utf8)
                saved.append(["name": name, "path": out.path, "kind": f["kind"] as? String ?? ""])
            }
            respond(id, ["ok": true, "data": ["ok": true, "files": saved, "dir": extractDir.path]])

        case "open-doc", "read-md-file", "openDoc", "readMdFile", "write-md-file", "writeMdFile",
             "set-language", "setLanguage", "terms-status", "termsStatus", "terms-sign", "termsSign",
             "env-info", "envInfo", "storage-info", "storageInfo", "feedback-list",
             "feedback-save", "feedbackSave", "font-inspect", "fontInspect", "font-decode", "fontDecode",
             "delay-summary", "set-delay-role":
            let rpc: String
            switch m {
            case "openDoc": rpc = "open-doc"
            case "readMdFile": rpc = "read-md-file"
            case "writeMdFile": rpc = "write-md-file"
            case "setLanguage": rpc = "set-language"
            case "termsStatus": rpc = "terms-status"
            case "termsSign": rpc = "terms-sign"
            case "envInfo": rpc = "env-info"
            case "storageInfo": rpc = "storage-info"
            case "feedbackSave": rpc = "feedback-save"
            case "feedbackList": rpc = "feedback-list"
            case "fontInspect": rpc = "font-inspect"
            case "fontDecode": rpc = "font-decode"
            default: rpc = m
            }
            var p: [String: Any] = [:]
            if rpc == "open-doc" || rpc == "read-md-file" {
                var raw = a(args, 0) as? String ?? ""
                if rpc == "read-md-file" && raw.hasPrefix("/") { raw = "local:" + raw }
                p["path"] = raw
            } else if rpc == "write-md-file" {
                p["path"] = extractDir.appendingPathComponent(a(args, 0) as? String ?? "MEOW.md").path
                p["content"] = a(args, 1) as? String ?? ""
            } else if rpc == "set-language" {
                p["lang"] = a(args, 0) as? String ?? "zh-CN"
            } else if rpc == "terms-sign", let o = a(args, 0) as? [String: Any] {
                p = o
            } else if rpc == "font-decode" {
                p["text"] = a(args, 0) ?? ""
                p["fonts"] = a(args, 1) ?? []
            }
            var r = core(rpc, p)
            if rpc == "env-info" { r["cdp"] = false; r["runtime"] = "webview"; r["browser"] = "WKWebView" }
            if rpc == "storage-info" { r["dir"] = extractDir.path }
            respond(id, ["ok": true, "data": r])

        case "pick-md-file", "pickMdFile", "pick-extract-dir", "pickExtractDir",
             "pick-update-package", "pickUpdatePackage":
            respond(id, ["ok": true, "data": ["ok": false, "canceled": true]])

        case "set-extract-dir", "setExtractDir":
            if let d = a(args, 0) as? String, !d.isEmpty { extractDir = URL(fileURLWithPath: d) }
            respond(id, ["ok": true, "data": ["ok": true, "dir": extractDir.path]])

        case "open-external", "openExternal":
            if let s = a(args, 0) as? String, let u = URL(string: s) {
                UIApplication.shared.open(u, options: [:], completionHandler: nil)
                respond(id, ["ok": true, "data": ["ok": true]])
            } else {
                respond(id, ["ok": false, "error": "无效链接"])
            }

        case "notify":
            let msg = a(args, 0) as? String ?? ""
            DispatchQueue.main.async {
                let vc = UIAlertController(title: "MEOW Beta", message: msg, preferredStyle: .alert)
                vc.addAction(UIAlertAction(title: "好", style: .default))
                UIApplication.shared.windows.first?.rootViewController?.present(vc, animated: true)
            }
            respond(id, ["ok": true, "data": ["ok": true]])

        case "open-bin", "openBin", "open-app-dir", "openAppDir", "open-update-dir", "openUpdateDir":
            respond(id, ["ok": true, "data": ["ok": true, "path": extractDir.path]])

        case "clear-app-data", "clearAppData":
            try? FileManager.default.removeItem(at: extractDir)
            try? FileManager.default.createDirectory(at: extractDir, withIntermediateDirectories: true)
            respond(id, ["ok": true, "data": ["ok": true]])

        case "open-uninstaller", "openUninstaller":
            respond(id, ["ok": true, "data": ["ok": true, "message": "iOS 请在主屏幕长按图标删除"]])

        case "update-info", "updateInfo":
            respond(id, ["ok": true, "data": ["ok": true, "current": MeowBridge.version(),
                                              "latest": MeowBridge.version(), "upToDate": true]])

        case "apply-update", "applyUpdate":
            respond(id, ["ok": true, "data": ["ok": false, "message": "移动端请通过 App Store 更新"]])

        default:
            let r = core(m)
            respond(id, r["ok"] as? Bool == true
                ? ["ok": true, "data": r]
                : ["ok": false, "error": "移动端不支持: \(m)"])
        }
    }
}
