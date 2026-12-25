package com.workbuddy.meow

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.util.concurrent.Executors

/**
 * MEOW v1.2 · Android 独立版入口
 * - 竖版 / 横屏独立 UI（assets/mobile-ui），不再把桌面多栏界面挤进手机
 * - Rust meow-ffi 核心提供条款、Markdown、文档、分类、字体解码映射
 * - Chaquopy 内置 Python 3.13 + numpy / Pillow / fontTools 随包部署并自检
 */
class MainActivity : AppCompatActivity() {
    private lateinit var uiWeb: WebView
    private lateinit var page: MeowPageRuntime
    private lateinit var bridge: MeowIpcBridge
    private val bootExecutor = Executors.newSingleThreadExecutor()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val assetsDir = MeowAssets.ensure(this)
        // 关键：先给 Rust 核心设置应用私有目录，条款日志才能跨重启稳定读取
        MeowBridge.init("zh-CN", assetsDir.absolutePath)

        val progress = ProgressBar(this).apply { isIndeterminate = true }
        val label = TextView(this).apply {
            text = "正在布置内置 Python 3.13 环境…"
            textSize = 14f
            setTextColor(Color.parseColor("#2E7D5B"))
            gravity = Gravity.CENTER
            setPadding(0, 24, 0, 24)
        }
        val box = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#F4F6F8"))
            addView(label)
            addView(progress, android.widget.LinearLayout.LayoutParams(160, 160).apply {
                gravity = Gravity.CENTER; topMargin = 12
            })
        }
        setContentView(box)

        uiWeb = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                allowFileAccessFromFileURLs = true
                allowUniversalAccessFromFileURLs = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = false
                setSupportZoom(false)
                builtInZoomControls = false
            }
            webViewClient = WebViewClient()
        }
        page = MeowPageRuntime(this)
        bridge = MeowIpcBridge(this, assetsDir, uiWeb, page)
        uiWeb.addJavascriptInterface(bridge, "AndroidMeow")

        // 后台线程完成内置 Python 环境布置与依赖自检（随 APK 预置，无需联网/手动安装）
        bootExecutor.execute {
            val env = MeowPython.setup(this, assetsDir)
            runOnUiThread {
                label.text = if (env.optBoolean("deps")) "环境就绪，正在启动…" else "环境校验未通过，仍可继续使用"
                setContentView(uiWeb)
                val html = buildUiHtml()
                uiWeb.loadDataWithBaseURL("file:///android_asset/mobile-ui/", html, "text/html", "UTF-8", null)
            }
        }
    }

    private fun buildUiHtml(): String {
        var html = MeowAssets.text(this, "mobile-ui/index.html")
        val boot = "<base href=\"file:///android_asset/mobile-ui/\">\n" +
            "<script>\n" + MeowAssets.text(this, "mobile-ipc.js") + "\n</script>\n" +
            "<script>\n" + MeowAssets.text(this, "embedded/shim.js") + "\n</script>"
        val idx = html.indexOf("<head>", ignoreCase = true)
        if (idx >= 0) {
            val pos = idx + 6
            html = html.substring(0, pos) + "\n" + boot + "\n" + html.substring(pos)
        } else {
            html = boot + "\n" + html
        }
        return html
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (uiWeb.canGoBack()) uiWeb.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        bootExecutor.shutdownNow()
        page.destroy()
        uiWeb.destroy()
        super.onDestroy()
    }
}
