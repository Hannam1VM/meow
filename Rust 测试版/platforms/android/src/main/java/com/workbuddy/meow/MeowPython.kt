package com.workbuddy.meow

import android.content.Context
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/**
 * 随安装包预置的 Python 3.13 运行环境（Chaquopy）+ 字体反混淆依赖。
 * Android 安装是原子过程，因此把 CPython / numpy / Pillow / fontTools / decipher.py
 * 全部内置在 APK 内，首次启动自动释放到应用私有目录并自检，用户无需手动布置任何环境。
 */
object MeowPython {
    private const val ASSET_DIR = "python/decipher"
    private const val MARKER = "meow-python-v1.2-1"
    private val lock = Any()

    @Volatile
    private var ready = false
    @Volatile
    private var status: JSONObject = JSONObject().put("ok", false)
        .put("python", false).put("deps", false).put("fontMaps", 0)
        .put("runtime", "部署中").put("stage", "init")

    private lateinit var decipherDir: File

    fun setup(ctx: Context, root: File): JSONObject = synchronized(lock) {
        decipherDir = File(root, "python/decipher")
        val marker = File(decipherDir, ".version")
        try {
            updateStage("runtime", "正在启用内置 Python 3.13")
            if (!Python.isStarted()) {
                Python.start(AndroidPlatform(ctx.applicationContext))
            }
            updateStage("assets", "正在释放字体解密资源")
            deployAssets(ctx)
            updateStage("verify", "正在校验 numpy / fontTools")
            val py = Python.getInstance()
            val mod = py.getModule("meow_decipher")
            val raw = mod.callAttr("check_env", decipherDir.absolutePath).toString()
            val env = JSONObject(raw)
            val deps = env.optBoolean("ok") && env.optBoolean("refBits") &&
                env.optBoolean("refChars") && env.optString("numpy").isNotEmpty() &&
                env.optString("fontTools").isNotEmpty()
            val st = JSONObject()
                .put("ok", true)
                .put("python", true)
                .put("deps", deps)
                .put("fontMaps", 0)
                .put("runtime", "Python " + env.optString("python", "3.13"))
                .put("stage", if (deps) "ready" else "deps-missing")
                .put("numpy", env.optString("numpy", ""))
                .put("pillow", env.optString("pillow", ""))
                .put("fontTools", env.optString("fontTools", ""))
                .put("dir", decipherDir.absolutePath)
                .put("bundled", true)
            status = st
            ready = deps
            if (deps) marker.writeText(MARKER)
            // 上报给 Rust 核心，env-info 直接返回真实环境状态
            runCatching { MeowBridge.envReport(st) }
            st
        } catch (t: Throwable) {
            val st = JSONObject()
                .put("ok", false)
                .put("python", false)
                .put("deps", false)
                .put("fontMaps", 0)
                .put("runtime", "内置 Python 不可用")
                .put("stage", "error")
                .put("error", t.message ?: "未知错误")
            status = st
            ready = false
            runCatching { MeowBridge.envReport(st) }
            st
        }
    }

    private fun updateStage(stage: String, label: String) {
        status = JSONObject()
            .put("ok", false).put("python", false).put("deps", false)
            .put("fontMaps", 0).put("runtime", label).put("stage", stage)
    }

    private fun deployAssets(ctx: Context) {
        val marker = File(decipherDir, ".version")
        if (marker.isFile && marker.readText() == MARKER) return
        copyAssetTree(ctx, ASSET_DIR, decipherDir)
    }

    private fun copyAssetTree(ctx: Context, prefix: String, dst: File) {
        dst.mkdirs()
        for (name in ctx.assets.list(prefix).orEmpty()) {
            val rel = "$prefix/$name"
            val out = File(dst, name)
            val children = runCatching { ctx.assets.list(rel) }.getOrNull()
            if (children.isNullOrEmpty()) {
                runCatching {
                    ctx.assets.open(rel).use { input ->
                        FileOutputStream(out).use { dstStream -> input.copyTo(dstStream) }
                    }
                }
            } else {
                copyAssetTree(ctx, rel, out)
            }
        }
    }

    fun status(): JSONObject = synchronized(lock) { JSONObject(status.toString()) }

    fun isReady(): Boolean = ready

    /** 消费 page_lib.js 传入的字体参数（字符串 / JSONObject / JSONArray），返回乱码→真实字映射。 */
    fun decipherFont(arg: Any?): JSONObject? {
        if (!ready) return null
        val b64 = when (arg) {
            is String -> {
                val trimmed = arg.trim()
                if (trimmed.startsWith("{")) {
                    runCatching { JSONObject(trimmed).optString("font_base64", "") }.getOrDefault("")
                } else trimmed
            }
            is JSONObject -> arg.optString("font_base64", arg.optString("fontBase64", ""))
            is org.json.JSONArray -> {
                for (i in 0 until arg.length()) {
                    decipherFont(arg.opt(i))?.let { return it }
                }
                ""
            }
            else -> ""
        }.substringAfter("base64,")
        if (b64.isEmpty()) return null
        return runCatching {
            val raw = Python.getInstance().getModule("meow_decipher")
                .callAttr("decipher", b64, decipherDir.absolutePath).toString()
            val res = JSONObject(raw)
            if (res.optBoolean("ok")) res.optJSONObject("map") else null
        }.getOrNull()
    }
}
