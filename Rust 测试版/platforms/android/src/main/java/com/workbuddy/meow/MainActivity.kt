package com.workbuddy.meow

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity

/**
 * MEOW Beta · Android 独立版入口
 * 原版 ui/index.html（127 文件逐字节一致）+ shim.js 原样运行；
 * 业务执行层为本地 WebView（MeowPageRuntime），Rust meow-ffi 提供核心规则。
 */
class MainActivity : AppCompatActivity() {
    private lateinit var uiWeb: WebView
    private lateinit var page: MeowPageRuntime
    private lateinit var bridge: MeowIpcBridge

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val assetsDir = MeowAssets.ensure(this)
        MeowBridge.meowInit("zh-CN")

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
                loadWithOverviewMode = true
            }
            webViewClient = WebViewClient()
        }
        setContentView(uiWeb)

        // 独立页面运行时：复用系统 CookieManager 与原版 page_lib.js，不依赖 CDP / Edge
        page = MeowPageRuntime(this)
        bridge = MeowIpcBridge(this, assetsDir, uiWeb, page)
        uiWeb.addJavascriptInterface(bridge, "AndroidMeow")

        val html = buildUiHtml()
        uiWeb.loadDataWithBaseURL("file:///android_asset/ui/", html, "text/html", "UTF-8", null)
    }

    private fun buildUiHtml(): String {
        var html = MeowAssets.text(this, "ui/index.html")
        val boot = "<base href=\"file:///android_asset/ui/\">\n" +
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
        page.destroy()
        uiWeb.destroy()
        super.onDestroy()
    }
}
