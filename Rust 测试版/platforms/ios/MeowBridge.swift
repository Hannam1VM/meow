import Foundation

/// MEOW iOS 原生桥接：本地 C ABI（meow-ffi）+ 远端守护进程 HTTP 双通道。
@_silgen_name("meow_version") func c_meow_version() -> UnsafeMutablePointer<CChar>!
@_silgen_name("meow_init") func c_meow_init(_ lang: UnsafePointer<CChar>!) -> UnsafeMutablePointer<CChar>!
@_silgen_name("meow_call_json") func c_meow_call_json(_ method: UnsafePointer<CChar>!, _ params: UnsafePointer<CChar>!) -> UnsafeMutablePointer<CChar>!
@_silgen_name("meow_free_string") func c_meow_free_string(_ ptr: UnsafeMutablePointer<CChar>!)

enum MeowBridge {
    static func version() -> String {
        let p = c_meow_version()
        defer { c_meow_free_string(p) }
        return String(cString: p!)
    }

    static func initCore(lang: String = "zh-CN") -> [String: Any] {
        let p = lang.withCString { c_meow_init($0) }
        defer { c_meow_free_string(p) }
        return jsonDict(String(cString: p!)) ?? [:]
    }

    static func localCall(_ method: String, _ params: [String: Any] = [:]) -> [String: Any]? {
        let pj = (try? JSONSerialization.data(withJSONObject: params)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let p = method.withCString { m in pj.withCString { j in c_meow_call_json(m, j) } }
        defer { c_meow_free_string(p) }
        return jsonDict(String(cString: p!))
    }

    /// 调用桌面/服务器守护进程（59 个 IPC 端点），支持局域网与 Tailscale
    static func remoteCall(host: String, token: String, method: String, params: [String: Any] = [:]) async -> [String: Any] {
        guard let url = URL(string: host.trimmingCharacters(in: .whitespacesAndNewlines) + "/api") else {
            return ["ok": false, "error": "无效守护进程地址"]
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let body: [String: Any] = ["method": method, "params": params]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            return jsonDict(String(data: data, encoding: .utf8) ?? "") ?? ["ok": false, "error": "解析失败"]
        } catch {
            return ["ok": false, "error": error.localizedDescription]
        }
    }

    private static func jsonDict(_ s: String) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any]
    }
}
