import SwiftUI
import WebKit

/// MEOW Beta · iOS 独立版主界面
/// 直接承载原版 ui/index.html（127 文件逐字节一致），零改动保留 UI 与 MD 阅读器。
struct ContentView: View {
    var body: some View {
        MeowUiWebView()
            .ignoresSafeArea(edges: .bottom)
    }
}

struct MeowUiWebView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let cc = WKWebViewConfiguration()
        let res = Bundle.main.resourceURL ?? Bundle.main.bundleURL
        _ = MeowBridge.initCore(lang: "zh-CN")

        // 在文档创建前注入 window.ipc 与原版 shim.js，保证 window.api 先于任何 UI 脚本就绪
        for rel in ["mobile-ipc.js", "embedded/shim.js"] {
            if let src = try? String(contentsOf: res.appendingPathComponent(rel), encoding: .utf8) {
                cc.userContentController.addUserScript(
                    WKUserScript(source: src, injectionTime: .atDocumentStart, forMainFrameOnly: true)
                )
            }
        }
        let web = WKWebView(frame: .zero, configuration: cc)
        web.scrollView.contentInsetAdjustmentBehavior = .never

        let assetsDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("MEOW", isDirectory: true)
        try? FileManager.default.createDirectory(at: assetsDir, withIntermediateDirectories: true)
        let bridge = MeowIpcBridge(uiWeb: web, resources: res, assetsDir: assetsDir)
        cc.userContentController.add(bridge, name: "ipc")
        context.coordinator.bridge = bridge

        let index = res.appendingPathComponent("ui/index.html")
        if FileManager.default.fileExists(atPath: index.path) {
            web.loadFileURL(index, allowingReadAccessTo: res)
        }
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator {
        var bridge: MeowIpcBridge?
    }
}
