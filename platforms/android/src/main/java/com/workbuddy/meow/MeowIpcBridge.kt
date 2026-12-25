package com.workbuddy.meow

import android.content.Context
import android.content.Intent
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * 原版 preload.js / shim.js 的 window.api 全量原生实现（Android 独立版）。
 * 所有页面采集走 MeowPageRuntime（WebView），所有业务规则走 Rust meow-ffi。
 */
class MeowIpcBridge(
    private val ctx: Context,
    private val assetsDir: File,
    private val uiWeb: android.webkit.WebView,
    private val page: MeowPageRuntime
) {
    private val handler = Handler(Looper.getMainLooper())
    /** Rust/Python 重活与文件读写放单线程后台，绝不占住主线程触发 ANR 或帧抖动；respond 会切回主线程。 */
    private val coreExecutor = Executors.newSingleThreadExecutor { r -> Thread(r, "meow-core-ipc") }
    private val heavyMethods = setOf(
        "open-doc", "read-md-file", "openDoc", "readMdFile", "write-md-file", "writeMdFile",
        "set-language", "setLanguage", "terms-status", "termsStatus", "terms-sign", "termsSign",
        "env-info", "envInfo", "storage-info", "storageInfo", "feedback-list", "feedbackSave",
        "feedback-save", "font-inspect", "fontInspect", "font-decode", "fontDecode",
        "delay-summary", "set-delay-role", "mobile-setup-status", "font-decipher", "env-report"
    )
    private var running = false
    private var stopped = false
    private var done = 0L
    private var total = 0L
    private var extractDir: File = defaultExtractDir()

    private fun defaultExtractDir(): File =
        ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS)?.let { File(it, "MEOW") }
            ?: File(assetsDir, "extract")

    /** 应用私有目录内固定条款签署日志：跨重启、跨升级可稳定读取，永不因 HOME 变化而重弹。 */
    private fun termsLogPath(): String = File(assetsDir, "meow-terms-signatures.jsonl").absolutePath

    /** 仅供 WebView JS 调用的入口：必须带 @JavascriptInterface，否则 Android 4.2+ 不暴露给 JS。 */
    @JavascriptInterface
    fun call(msg: String) {
        val req = try { JSONObject(msg) } catch (_: Exception) { return }
        val id = req.optInt("id", 0)
        val method = req.optString("method", "")
        val args = req.optJSONArray("args") ?: JSONArray()
        if (id == 0) {
            if (method == "window-drag" || method == "ui-diag") return
            return
        }
        // 关键：@JavascriptInterface 在 JavaBridge 线程执行，所有 WebView 方法必须在主线程调用；
        // 纯 Rust/Python/文件读写转后台单线程，避免文档加载或字体解密期间卡住 UI 造成 ANR/抖动。
        val run = Runnable {
            try {
                dispatch(id, method, args)
            } catch (t: Throwable) {
                android.util.Log.e("MeowIpc", "dispatch failed: $method", t)
                respond(id, jsonOf("ok" to false, "error" to (t.message ?: "未知错误")))
            }
        }
        if (method in heavyMethods) coreExecutor.execute(run) else handler.post(run)
    }

    /** 与桌面 flatten_response 等价：保留 data 嵌套，同时把 data 字段摊平到顶层。 */
    private fun respond(id: Int, resp: JSONObject) {
        val out = JSONObject(resp.toString())
        if (out.optBoolean("ok") && out.optJSONObject("data") != null) {
            val data = out.getJSONObject("data")
            for (k in data.keys()) if (!out.has(k)) out.put(k, data.get(k))
        }
        val js = "window.__meowResolve && window.__meowResolve($id, $out);"
        handler.post { runCatching { uiWeb.evaluateJavascript(js, null) } }
    }

    private fun emit(event: String, payload: JSONObject) {
        val js = "window.__meowEmit && window.__meowEmit('$event', $payload);"
        handler.post { runCatching { uiWeb.evaluateJavascript(js, null) } }
    }

    private fun core(method: String, params: JSONObject = JSONObject()): JSONObject {
        if (!params.has("docsDir")) params.put("docsDir", assetsDir.absolutePath)
        return MeowBridge.localCall(method, params)
    }

    private fun arg(args: JSONArray, i: Int): Any? = if (i < args.length()) args.get(i) else null

    /** 本机已保存的学习通账密（仅存于应用私有目录，不上传） */
    private fun savedCredentials(): JSONObject {
        val f = File(assetsDir, "meow-login.json")
        return try {
            if (f.isFile) JSONObject(f.readText(Charsets.UTF_8)) else JSONObject()
        } catch (_: Exception) { JSONObject() }
    }

    private fun dispatch(id: Int, m: String, args: JSONArray) {
        when (m) {
            // ---------- 桌面窗口能力在移动端的等价空操作 ----------
            "launch-edge", "set-edge-visible", "release-qr-tab", "qr-login-release", "set-browser-path",
            "deploy-decipher", "pick-browser", "set-titlebar-theme", "minimize",
            "maximize", "window-request-close", "window-minimize", "window-maximize",
            "confirm-quit", "restart-app", "window-drag" -> {
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true, "runtime" to "webview")))
            }

            // ---------- 登录与状态（WebView 直接访问学习通） ----------
            "status" -> page.status { respond(id, it) }
            "qr-login-fetch", "qrFetch" -> {
                val force = (arg(args, 0) as? JSONObject)?.optBoolean("forceRefresh", false)
                    ?: (arg(args, 0) as? Boolean) ?: false
                page.qrFetch(force) { respond(id, it) }
            }
            "login-open", "loginOpen" -> {
                if (page.isLoginActive()) {
                    respond(id, jsonOf("ok" to true, "active" to true, "loggedIn" to false))
                    return
                }
                val opt = arg(args, 0) as? JSONObject ?: JSONObject()
                val saved = savedCredentials()
                val mode = opt.optString("mode", "password")
                val account = opt.optString("account", saved.optString("account", ""))
                val password = opt.optString("password", saved.optString("password", ""))
                val auto = opt.optBoolean("autoSubmit", mode == "password")
                page.login(mode, account, password, auto) { respond(id, it) }
            }
            "login-close", "loginClose" -> {
                page.hideLogin()
                respond(id, jsonOf("ok" to true))
            }
            "credentials-get", "savedCredentials" -> respond(id, jsonOf("ok" to true, "data" to savedCredentials()))
            "credentials-save", "saveCredentials" -> {
                val o = arg(args, 0) as? JSONObject ?: JSONObject()
                val f = File(assetsDir, "meow-login.json")
                if (o.optBoolean("remember", false)) {
                    f.writeText(jsonOf(
                        "account" to o.optString("account", ""),
                        "password" to o.optString("password", ""),
                        "remember" to true
                    ).toString(), Charsets.UTF_8)
                } else {
                    f.delete()
                }
                respond(id, jsonOf("ok" to true, "remembered" to o.optBoolean("remember", false)))
            }
            "save-auth", "saveAuth" -> {
                page.flushCookies()
                val n = CookieManager.getInstance().getCookie("https://i.chaoxing.com")
                    ?.split(";")?.count { it.contains("=") } ?: 0
                respond(id, jsonOf("ok" to true, "data" to jsonOf(
                    "ok" to true, "path" to "Android CookieManager", "authSaved" to true, "cookies" to n, "count" to n
                )))
            }
            "restore-auth", "restoreAuth" -> {
                page.flushCookies()
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true, "count" to 1)))
            }
            "auth-file-info" -> {
                val f = File(assetsDir, "cookies")
                respond(id, jsonOf("ok" to true, "file" to f.absolutePath, "exists" to f.exists(), "size" to 0))
            }

            // ---------- 课程发现与题目搜罗 ----------
            "discover-courses", "plan-extraction", "scan-catalog", "scan-knowledge",
            "scan-homework-exams", "list-pages" -> page.scanPayloads { r ->
                val urls = r.optJSONArray("urls") ?: JSONArray()
                val items = JSONArray()
                val courses = JSONArray()
                for (i in 0 until urls.length()) {
                    val u = urls.optString(i)
                    val cls = core("classify-payload", jsonOf("text" to "", "url" to u))
                        .optJSONObject("payload") ?: JSONObject()
                    val label = cls.optString("label", "含题页面")
                    val item = jsonOf("url" to u, "title" to label, "kind" to cls.optString("group", "quiz"),
                        "label" to label, "payload" to cls)
                    items.put(item)
                    val cid = u.split("courseId=").getOrNull(1)?.split("&")?.firstOrNull() ?: "default"
                    var course: JSONObject? = null
                    for (j in 0 until courses.length()) {
                        if (courses.getJSONObject(j).optString("id") == cid) course = courses.getJSONObject(j)
                    }
                    if (course == null) {
                        course = jsonOf("id" to cid, "name" to label, "selected" to true, "items" to JSONArray())
                        courses.put(course)
                    }
                    course.getJSONArray("items").put(item)
                }
                val data = when (m) {
                    "discover-courses" -> jsonOf("ok" to true, "courses" to courses, "count" to courses.length(), "stopped" to false)
                    "scan-knowledge" -> jsonOf("ok" to true, "items" to items, "count" to items.length())
                    "list-pages" -> jsonOf("ok" to true, "pages" to urls)
                    else -> jsonOf("ok" to true, "items" to items, "pages" to items, "count" to items.length(),
                        "skippedHomework" to 0, "skippedExams" to 0, "stopped" to false)
                }
                emit("discover-progress", jsonOf("done" to courses.length(), "total" to courses.length(), "label" to "发现完成"))
                emit("plan-progress", jsonOf("done" to items.length(), "total" to items.length(), "label" to "计划就绪"))
                respond(id, jsonOf("ok" to true, "data" to data))
            }

            "extract", "extract-open" -> {
                if (running) {
                    respond(id, jsonOf("ok" to false, "error" to "已有提取任务运行中"))
                    return
                }
                val list = (arg(args, 0) as? JSONArray) ?: JSONArray()
                val waitMs = (arg(args, 1) as? Number)?.toLong() ?: 9000L
                val mode = (arg(args, 2) as? String) ?: "knowledge"
                val opts = arg(args, 3) as? JSONObject ?: JSONObject()
                val urls = ArrayList<String>()
                val meta = HashMap<String, JSONObject>()
                for (i in 0 until list.length()) {
                    val v = list.get(i)
                    val u = when (v) {
                        is String -> v
                        is JSONObject -> v.optString("url")
                        else -> ""
                    }
                    if (u.isNotEmpty()) { urls.add(u); if (v is JSONObject) meta[u] = v }
                }
                val items = opts.optJSONArray("items")
                if (items != null) for (i in 0 until items.length()) {
                    val item = items.getJSONObject(i)
                    val u = item.optString("url")
                    if (u.isNotEmpty()) meta[u] = item
                }
                running = true; stopped = false; done = 0; total = urls.size.toLong()
                val results = JSONArray()
                fun next(i: Int) {
                    if (stopped || i >= urls.size) {
                        running = false
                        emit("progress", jsonOf("done" to done, "total" to total, "label" to "提取完成"))
                        respond(id, jsonOf("ok" to true, "data" to jsonOf(
                            "ok" to true, "results" to results, "count" to results.length(), "stopped" to stopped
                        )))
                        return
                    }
                    val url = urls[i]
                    emit("progress", jsonOf("done" to done, "total" to total, "label" to url))
                    emit("progress-heartbeat", jsonOf("url" to url, "done" to done))
                    try {
                        page.collect(url, waitMs) { r ->
                            try {
                                val row = JSONObject(r.toString())
                                val info = meta[url]
                                if (info != null) {
                                    if (info.has("kind")) row.put("kind", info.get("kind"))
                                    if (info.has("title")) row.put("label", info.get("title"))
                                    if (info.has("course")) row.put("course", info.get("course"))
                                }
                                row.put("mode", mode)
                                results.put(row)
                                done++
                                emit("result-stream", jsonOf("ok" to row.optBoolean("ok"), "done" to done, "total" to total, "result" to row))
                            } catch (t: Throwable) {
                                android.util.Log.e("MeowIpc", "collect row failed: $url", t)
                                results.put(jsonOf("ok" to false, "url" to url, "error" to (t.message ?: "单条结果异常")))
                                done++
                            }
                            next(i + 1)
                        }
                    } catch (t: Throwable) {
                        android.util.Log.e("MeowIpc", "collect launch failed: $url", t)
                        results.put(jsonOf("ok" to false, "url" to url, "error" to (t.message ?: "页面采集启动失败")))
                        done++
                        next(i + 1)
                    }
                }
                next(0)
            }
            "cancel-extraction", "cancelExtraction" -> {
                stopped = true
                page.cancel()
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true)))
            }
            "job-status", "jobStatus" -> respond(id, jsonOf("ok" to true, "data" to jsonOf(
                "running" to running, "stopped" to stopped, "done" to done, "total" to total
            )))

            // ---------- 文件保存与 MD 阅读器 ----------
            "save-file", "save-batch", "save-to-bin" -> {
                val files = if (m == "save-file") {
                    val arr = JSONArray(); arr.put(jsonOf(
                        "name" to ((arg(args, 0) as? String) ?: "MEOW.md"),
                        "kind" to "课程例题",
                        "content" to ((arg(args, 1) as? String) ?: "")
                    )); arr
                } else arg(args, 0) as? JSONArray ?: JSONArray()
                extractDir.mkdirs()
                val saved = JSONArray()
                for (i in 0 until files.length()) {
                    val f = files.optJSONObject(i) ?: continue
                    val name = (f.optString("name", "MEOW.md")).replace(Regex("[/\\\\:*?\"<>|]"), "_")
                    val out = File(extractDir, name)
                    out.writeText(f.optString("content", ""), Charsets.UTF_8)
                    saved.put(jsonOf("name" to name, "path" to out.absolutePath, "kind" to f.optString("kind", "")))
                }
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true, "files" to saved, "dir" to extractDir.absolutePath)))
            }
            "open-doc", "read-md-file", "openDoc", "readMdFile", "write-md-file", "writeMdFile",
            "set-language", "setLanguage", "terms-status", "termsStatus", "terms-sign", "termsSign",
            "env-info", "envInfo", "storage-info", "storageInfo", "feedback-list", "feedbackSave",
            "feedback-save", "font-inspect", "fontInspect", "font-decode", "fontDecode",
            "delay-summary", "set-delay-role" -> {
                val rpc = when (m) {
                    "openDoc" -> "open-doc"; "readMdFile" -> "read-md-file"
                    "writeMdFile" -> "write-md-file"; "setLanguage" -> "set-language"
                    "termsStatus" -> "terms-status"; "termsSign" -> "terms-sign"
                    "envInfo" -> "env-info"; "storageInfo" -> "storage-info"
                    "feedbackSave" -> "feedback-save"; "feedbackList" -> "feedback-list"
                    "fontInspect" -> "font-inspect"; "fontDecode" -> "font-decode"
                    else -> m
                }
                val p = JSONObject()
                when (rpc) {
                    "open-doc", "read-md-file" -> {
                        p.put("docsDir", assetsDir.absolutePath)
                        val raw = arg(args, 0) as? String ?: ""
                        p.put("path", if (rpc == "read-md-file" && raw.startsWith("/")) "local:$raw" else raw)
                    }
                    "write-md-file" -> {
                        p.put("path", File(extractDir, (arg(args, 0) as? String) ?: "MEOW.md").absolutePath)
                        p.put("content", arg(args, 1) as? String ?: "")
                    }
                    "set-language" -> p.put("lang", arg(args, 0) as? String ?: "zh-CN")
                    "terms-status" -> p.put("termsLog", termsLogPath())
                    "terms-sign" -> {
                        p.put("termsLog", termsLogPath())
                        if (arg(args, 0) is JSONObject) {
                            val o = arg(args, 0) as JSONObject
                            for (k in o.keys()) if (k != "termsLog") p.put(k, o.get(k))
                        }
                    }
                    "font-decode" -> {
                        val text = arg(args, 0)?.toString() ?: ""
                        val map = MeowPython.decipherFont(arg(args, 1))
                        p.put("text", text)
                        if (map != null) p.put("map", map)
                    }
                    else -> {}
                }
                val r = core(rpc, p)
                if (rpc == "env-info") {
                    r.put("cdp", false)
                    r.put("runtime", "webview")
                    r.put("browser", "系统 WebView")
                    r.put("docsDir", assetsDir.absolutePath)
                    r.put("extractDir", extractDir.absolutePath)
                }
                if (rpc == "storage-info") r.put("dir", extractDir.absolutePath)
                // Rust 核心已返回规范 ok/data 结构：直接透传，绝不把 ok=false 伪装成成功
                respond(id, if (r.has("ok")) r else jsonOf("ok" to true, "data" to r))
            }
            "mobile-setup-status" -> respond(id, jsonOf("ok" to true, "data" to MeowPython.status()))
            "font-decipher" -> {
                val map = MeowPython.decipherFont(arg(args, 0))
                respond(id, jsonOf("ok" to (map != null), "data" to (map ?: JSONObject())))
            }
            "pick-md-file", "pickMdFile", "pick-extract-dir", "pickExtractDir", "pick-update-package", "pickUpdatePackage" -> {
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to false, "canceled" to true)))
            }
            "set-extract-dir", "setExtractDir" -> {
                val d = arg(args, 0) as? String ?: ""
                if (d.isNotEmpty()) extractDir = File(d)
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true, "dir" to extractDir.absolutePath)))
            }

            // ---------- 系统能力 ----------
            "open-external", "openExternal" -> {
                val url = arg(args, 0) as? String ?: ""
                try {
                    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true)))
                } catch (e: Exception) {
                    respond(id, jsonOf("ok" to false, "error" to (e.message ?: "未知错误")))
                }
            }
            "notify" -> {
                Toast.makeText(ctx, arg(args, 0)?.toString().orEmpty(), Toast.LENGTH_SHORT).show()
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true)))
            }
            "open-bin", "openBin", "open-app-dir", "openAppDir", "open-update-dir", "openUpdateDir" -> {
                extractDir.mkdirs()
                val uri = androidx.core.content.FileProvider.getUriForFile(
                    ctx, "${ctx.packageName}.fileprovider", extractDir
                )
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "resource/folder")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                try { ctx.startActivity(intent) } catch (_: Exception) {}
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true, "path" to extractDir.absolutePath)))
            }
            "clear-app-data", "clearAppData" -> {
                extractDir.deleteRecursively()
                extractDir.mkdirs()
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true)))
            }
            "open-uninstaller", "openUninstaller" -> {
                val intent = Intent(Intent.ACTION_DELETE, Uri.parse("package:${ctx.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(intent)
                respond(id, jsonOf("ok" to true, "data" to jsonOf("ok" to true)))
            }
            "update-info", "updateInfo" -> respond(id, jsonOf("ok" to true, "data" to jsonOf(
                "ok" to true, "current" to MeowBridge.version(), "latest" to MeowBridge.version(), "upToDate" to true
            )))
            "apply-update", "applyUpdate" -> respond(id, jsonOf("ok" to true, "data" to jsonOf(
                "ok" to false, "message" to "移动端请通过应用商店更新"
            )))
            else -> {
                val r = core(m, JSONObject())
                respond(id, if (r.optBoolean("ok")) jsonOf("ok" to true, "data" to r) else jsonOf("ok" to false, "error" to "移动端不支持: $m"))
            }
        }
    }
}
