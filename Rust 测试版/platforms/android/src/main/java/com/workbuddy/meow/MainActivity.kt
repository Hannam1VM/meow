package com.workbuddy.meow

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Color
import android.os.Bundle
import android.os.Environment
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import java.io.File
import java.util.concurrent.Executors

/**
 * MEOW v1.2 · Android 独立版入口
 * - 竖版 / 横屏独立 UI（assets/mobile-ui），不再把桌面多栏界面挤进手机
 * - Rust meow-ffi 核心提供条款、Markdown、文档、分类、字体解码映射
 * - Chaquopy 内置 Python 3.13 + numpy / fontTools 随包部署并自检
 * - 启动全链路崩溃兜底 + 崩溃日志落盘，避免闪退且无法定位
 */
class MainActivity : AppCompatActivity() {
    private lateinit var uiWeb: WebView
    private lateinit var page: MeowPageRuntime
    private lateinit var bridge: MeowIpcBridge
    private lateinit var loginScreen: LinearLayout
    private lateinit var loginTitle: TextView
    private lateinit var root: FrameLayout
    private val bootExecutor = Executors.newSingleThreadExecutor()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        MeowCrashGuard.install(this)
        val recent = MeowCrashGuard.recentCrash(this)
        if (recent != null) {
            showDiagnostic("上次启动异常（已拦截）", recent) { startApp() }
            return
        }
        startApp()
    }

    private fun showDiagnostic(title: String, detail: String, onContinue: () -> Unit) {
        val pad = 28
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F4F6F8"))
            setPadding(pad, pad, pad, pad)
        }
        val head = TextView(this).apply {
            text = title
            textSize = 18f
            setTextColor(Color.parseColor("#B23B3B"))
            setPadding(0, 0, 0, 14)
        }
        val body = TextView(this).apply {
            text = detail
            textSize = 11f
            setTextColor(Color.parseColor("#2C3440"))
            setTypeface(android.graphics.Typeface.MONOSPACE)
        }
        val copy = TextView(this).apply {
            text = "复制日志"
            textSize = 14f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#2E7D5B"))
            setPadding(24, 14, 24, 14)
            gravity = Gravity.CENTER
            setOnClickListener {
                val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("MEOW crash", detail))
                Toast.makeText(this@MainActivity, "已复制，请粘贴给开发者", Toast.LENGTH_SHORT).show()
            }
        }
        val go = TextView(this).apply {
            text = "清除日志并继续启动"
            textSize = 14f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#3C6E9C"))
            setPadding(24, 14, 24, 14)
            gravity = Gravity.CENTER
            setOnClickListener {
                MeowCrashGuard.clear(this@MainActivity)
                onContinue()
            }
        }
        box.addView(head)
        box.addView(ScrollView(this).apply {
            addView(body)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
            )
        })
        box.addView(copy, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = 16 })
        box.addView(go, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = 10 })
        setContentView(box)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun startApp() {
        try {
            val assetsDir = try {
                MeowAssets.ensure(this)
            } catch (t: Throwable) {
                throw RuntimeException("资源释放失败: ${t.message}", t)
            }
            // 关键：先给 Rust 核心设置应用私有目录，条款日志才能跨重启稳定读取
            try {
                MeowBridge.init("zh-CN", assetsDir.absolutePath)
            } catch (t: Throwable) {
                android.util.Log.e("MeowNative", "meow_init_ext failed", t)
            }

            val progress = ProgressBar(this).apply { isIndeterminate = true }
            val label = TextView(this).apply {
                text = "正在布置内置 Python 3.13 环境…"
                textSize = 14f
                setTextColor(Color.parseColor("#2E7D5B"))
                gravity = Gravity.CENTER
                setPadding(0, 24, 0, 24)
            }
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setBackgroundColor(Color.parseColor("#F4F6F8"))
                addView(label)
                addView(progress, LinearLayout.LayoutParams(160, 160).apply {
                    gravity = Gravity.CENTER; topMargin = 12
                })
            }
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
            loginTitle = TextView(this).apply {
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
            topBar.addView(loginTitle)
            topBar.addView(backBtn)
            loginScreen = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.parseColor("#FFFFFF"))
                visibility = View.GONE
                addView(topBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            }
            // 直接一次性组装 view 树，不先 setContentView(box) 再迁移 box，规避父容器切换风险
            root = FrameLayout(this).apply {
                addView(uiWeb, FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
                addView(box, FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
                addView(loginScreen, FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            }
            page = MeowPageRuntime(this, object : MeowPageRuntime.LoginHost {
                override fun showLoginPage(web: WebView) {
                    val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
                    (web.parent as? ViewGroup)?.removeView(web)
                    loginScreen.addView(web, lp)
                    loginScreen.visibility = View.VISIBLE
                }
                override fun hideLoginPage(web: WebView) {
                    (web.parent as? ViewGroup)?.removeView(web)
                    loginScreen.visibility = View.GONE
                }
                override fun onLoginHint(text: String) {
                    runOnUiThread { loginTitle.text = text }
                }
            })
            bridge = MeowIpcBridge(this, assetsDir, uiWeb, page)
            uiWeb.addJavascriptInterface(bridge, "AndroidMeow")
            setContentView(root)

            // 后台线程完成内置 Python 环境布置与依赖自检（随 APK 预置，无需联网/手动安装）
            bootExecutor.execute {
                var env: org.json.JSONObject? = null
                var bootError: Throwable? = null
                try {
                    env = MeowPython.setup(this, assetsDir)
                } catch (t: Throwable) {
                    bootError = t
                    android.util.Log.e("MeowPython", "setup failed", t)
                }
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    val deps = env?.optBoolean("deps") == true
                    label.text = when {
                        bootError != null -> "内置 Python 初始化异常，仍可继续使用基础功能"
                        deps -> "环境就绪，正在启动…"
                        else -> "环境校验未通过，仍可继续使用"
                    }
                    try {
                        root.removeView(box)
                        val html = buildUiHtml()
                        uiWeb.loadDataWithBaseURL("file:///android_asset/mobile-ui/", html, "text/html", "UTF-8", null)
                    } catch (t: Throwable) {
                        showDiagnostic("界面加载失败", MeowCrashGuard.format(Thread.currentThread(), t)) { startApp() }
                    }
                }
            }
        } catch (t: Throwable) {
            val text = MeowCrashGuard.format(Thread.currentThread(), t)
            runCatching { File(File(filesDir, "meow"), "meow-crash.log").writeText(text, Charsets.UTF_8) }
            showDiagnostic("启动失败（已拦截，不会闪退）", text) { startApp() }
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
        if (::loginScreen.isInitialized && loginScreen.visibility == View.VISIBLE) page.hideLogin()
        else if (::uiWeb.isInitialized && uiWeb.canGoBack()) uiWeb.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        bootExecutor.shutdownNow()
        if (::page.isInitialized) page.destroy()
        if (::uiWeb.isInitialized) uiWeb.destroy()
        super.onDestroy()
    }
}
