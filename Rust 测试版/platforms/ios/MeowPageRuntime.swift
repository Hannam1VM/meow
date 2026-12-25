import Foundation
import WebKit

/// MEOW iOS 独立版页面运行时：WKWebView 替代桌面 CDP。
/// 注入原版 page_lib.js + mobile_runtime.js，直接访问学习通并搜罗题目。
final class MeowPageRuntime: NSObject, WKScriptMessageHandler {
    let web: WKWebView
    private var evalSeq = 1
    private var evalCallbacks: [Int: (String) -> Void] = [:]
    private var pending: (([String: Any]) -> Void)?
    private var phase = "idle"
    private var waitMs: Double = 9000
    private var stopped = false
    private weak var owner: MeowIpcBridge?

    init(owner: MeowIpcBridge, resources: URL) {
        self.owner = owner
        let cc = WKWebViewConfiguration()
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                 "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        cc.applicationNameForUserAgent = ua
        let scripts = [
            "embedded/page_lib.js",
            "embedded/mobile_payload_classes.js",
            "embedded/mobile_to_markdown.js",
            "embedded/mobile_runtime.js"
        ]
        for rel in scripts {
            if let src = try? String(contentsOf: resources.appendingPathComponent(rel), encoding: .utf8) {
                cc.userContentController.addUserScript(
                    WKUserScript(source: src, injectionTime: .atDocumentStart, forMainFrameOnly: false)
                )
            }
        }
        cc.userContentController.add(MeowEvalProxy(self), name: "meowEval")
        self.web = WKWebView(frame: .zero, configuration: cc)
        super.init()
        self.web.navigationDelegate = self
        self.web.load(URLRequest(url: URL(string: "about:blank")!))
    }

    private final class MeowEvalProxy: NSObject, WKScriptMessageHandler {
        weak var parent: MeowPageRuntime?
        init(_ p: MeowPageRuntime) { parent = p }
        func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
            guard let d = m.body as? [String: Any], let id = d["id"] as? Int,
                  let json = d["json"] as? String else { return }
            parent?.resolveEval(id, json)
        }
    }

    private func resolveEval(_ id: Int, _ json: String) {
        DispatchQueue.main.async { self.evalCallbacks.removeValue(forKey: id)?(json) }
    }

    private func evalPromise(_ expr: String, _ cb: @escaping (String) -> Void) {
        let id = evalSeq; evalSeq += 1
        evalCallbacks[id] = cb
        let js = "Promise.resolve(\(expr)).then(function(v){" +
                 "window.webkit.messageHandlers.meowEval.postMessage({id:\(id)," +
                 "json:JSON.stringify(v === undefined ? null : v)});" +
                 "}).catch(function(e){window.webkit.messageHandlers.meowEval.postMessage({id:\(id)," +
                 "json:JSON.stringify({__err:String(e)})});});"
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    private func value(_ raw: String?) -> Any? {
        guard let s = raw, let d = s.data(using: .utf8) else { return nil }
        return try? JSONSerialization.jsonObject(with: d)
    }

    private func obj(_ raw: String?) -> [String: Any]? {
        guard let v = value(raw) as? [String: Any], v["__err"] == nil else { return nil }
        return v
    }

    private func finish(_ data: [String: Any]) {
        phase = "idle"
        let cb = pending
        pending = nil
        DispatchQueue.main.async { cb?(data) }
    }

    private func onTargetReady(_ p: String) {
        guard pending != nil else { return }
        if p == "collect" {
            evalPromise("window.__meowMobile.collect()") { [weak self] raw in
                guard let self = self else { return }
                guard let data = self.obj(raw) else {
                    self.finish(["ok": false, "error": "页面采集失败或未找到题目"])
                    return
                }
                let url = data["url"] as? String ?? self.web.url?.absoluteString ?? ""
                let md = self.owner?.toMarkdown(data) ?? ""
                self.finish([
                    "ok": true, "input": url, "label": data["title"] as? String ?? "提取结果",
                    "kind": "knowledge", "data": data, "markdown": md
                ])
            }
        } else if p == "scan" {
            evalPromise("window.__meowMobile.scanPayloads()") { [weak self] raw in
                guard let self = self else { return }
                let urls = self.value(raw) as? [String] ?? []
                self.finish(["ok": true, "urls": urls, "count": urls.count])
            }
        } else if p == "qr" {
            readQr(false)
        }
    }

    private func readQr(_ force: Bool) {
        evalPromise("window.__meowMobile.qrState()") { [weak self] raw in
            guard let self = self else { return }
            let st = self.obj(raw) ?? [:]
            let need = force || (st["expired"] as? Bool ?? false) || ((st["src"] as? String) ?? "").isEmpty
            if need {
                self.web.evaluateJavaScript("window.__meowMobile.refreshQr()", completionHandler: nil)
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.readQrImage(st) }
            } else {
                self.readQrImage(st)
            }
        }
    }

    private func readQrImage(_ st: [String: Any]) {
        evalPromise("window.__meowMobile.qrImage()") { [weak self] raw in
            guard let self = self else { return }
            guard let dataUrl = self.value(raw) as? String, dataUrl.hasPrefix("data:") else {
                self.finish(["ok": false, "error": "登录页尚未加载出二维码，请稍候重试",
                             "url": st["url"] as? String ?? ""])
                return
            }
            let src = st["src"] as? String ?? ""
            let uuid = src.split(separator: "uuid=").dropFirst().first?.split(separator: "&").first.map(String.init) ?? ""
            self.finish(["ok": true, "dataUrl": dataUrl, "uuid": uuid, "src": src,
                         "url": st["url"] as? String ?? "", "expired": st["expired"] as? Bool ?? false,
                         "tip": st["tip"] as? String ?? "", "loggedIn": false])
        }
    }

    func status(_ cb: @escaping ([String: Any]) -> Void) {
        pending = cb; phase = "status"
        evalPromise("window.__meowMobile.status()") { [weak self] raw in
            guard let self = self else { return }
            let st = self.obj(raw) ?? ["loggedIn": false, "message": "未登录", "runtime": "webview"]
            self.finish(["ok": true, "data": st])
        }
    }

    func qrFetch(_ force: Bool, _ cb: @escaping ([String: Any]) -> Void) {
        pending = cb; phase = "qr"
        if let u = URL(string: "https://passport2.chaoxing.com/login") { web.load(URLRequest(url: u)) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self = self, self.phase == "qr", self.pending != nil else { return }
            self.finish(["ok": false, "error": "登录页加载超时，请检查网络"])
        }
    }

    func scanPayloads(_ cb: @escaping ([String: Any]) -> Void) {
        pending = cb; phase = "scan"
        let u = web.url?.absoluteString ?? ""
        if u.isEmpty || u == "about:blank" || u.contains("passport2.chaoxing.com") {
            if let home = URL(string: "https://i.chaoxing.com") { web.load(URLRequest(url: home)) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
                guard let self = self, self.phase == "scan", self.pending != nil else { return }
                self.finish(["ok": true, "urls": [], "count": 0])
            }
        } else {
            onTargetReady("scan")
        }
    }

    func collect(_ url: String, waitMs: Double, _ cb: @escaping ([String: Any]) -> Void) {
        stopped = false; pending = cb; phase = "collect"
        self.waitMs = min(max(waitMs, 800), 30000)
        guard let u = URL(string: url) else {
            finish(["ok": false, "input": url, "error": "无效 URL"])
            return
        }
        web.load(URLRequest(url: u))
        DispatchQueue.main.asyncAfter(deadline: .now() + self.waitMs / 1000 + 15) { [weak self] in
            guard let self = self, self.phase == "collect", self.pending != nil else { return }
            self.finish(["ok": false, "input": url, "error": "页面加载超时"])
        }
    }

    func cancel() {
        stopped = true
        finish(["ok": true, "stopped": true])
    }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {}
}

extension MeowPageRuntime: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url?.absoluteString, !url.isEmpty else { return }
        let p = phase
        if (p == "collect" || p == "qr" || p == "scan") && pending != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + (p == "collect" ? waitMs / 1000 : 1.2)) {
                [weak self] in self?.onTargetReady(p)
            }
        }
    }
}
