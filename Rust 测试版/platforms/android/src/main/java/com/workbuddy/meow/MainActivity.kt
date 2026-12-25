package com.workbuddy.meow

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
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
    private lateinit var loginScreen: LinearLayout
    private lateinit var root: FrameLayout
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
        // 账密 / 验证码登录时把学习通真实登录 WebView 置顶显示，用户可直接输入账号、
        // 获取短信验证码并完成滑块验证；登录成功后自动切回 MEOW 界面。
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#2E7D5B"))
            setPadding(24, 18, 24, 18)
        }
        val title = TextView(this).apply {
            text = "学习通登录 · 账密 / 验证码"
            setTextColor(Color.WHITE)
            textSize = 15f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val backBtn = TextView(this).apply {
            text = "返回 MEOW"
            setTextColor(Color.WHITE)
            textSize = 14f
            setPadding(20, 6, 4, 6)
            setOnClickListener { page.hideLogin() }
        }
        topBar.addView(title)
        topBar.addView(backBtn)
        loginScreen = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#FFFFFF"))
            visibility = View.GONE
            addView(topBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        }
        root = FrameLayout(this).apply {
            addView(loginScreen, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            addView(box, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }

        page = MeowPageRuntime(this, object : MeowPageRuntime.LoginHost {
            override fun showLoginPage() {
                val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
                if (page.web.parent !== loginScreen) {
                    (page.web.parent as? ViewGroup)?.removeView(page.web)
                    loginScreen.addView(page.web, lp)
                }
                loginScreen.visibility = View.VISIBLE
            }
            override fun hideLoginPage() {
                (page.web.parent as? ViewGroup)?.removeView(page.web)
                loginScreen.visibility = View.GONE
            }
        })
        bridge = MeowIpcBridge(this, assetsDir, uiWeb, page)
        uiWeb.addJavascriptInterface(bridge, "AndroidMeow")
        root.addView(uiWeb, 0, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)

        // 后台线程完成内置 Python 环境布置与依赖自检（随 APK 预置，无需联网/手动安装）
        bootExecutor.execute {
            val env = MeowPython.setup(this, assetsDir)
            runOnUiThread {
                label.text = if (env.optBoolean("deps")) "环境就绪，正在启动…" else "环境校验未通过，仍可继续使用"
                root.removeView(box)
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
        if (loginScreen.visibility == View.VISIBLE) page.hideLogin()
        else if (uiWeb.canGoBack()) uiWeb.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        bootExecutor.shutdownNow()
        page.destroy()
        uiWeb.destroy()
        super.onDestroy()
    }
}
