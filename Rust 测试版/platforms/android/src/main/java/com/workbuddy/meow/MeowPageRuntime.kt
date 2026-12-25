package com.workbuddy.meow

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * MEOW 移动端页面运行时：以系统 WebView 替代桌面 CDP。
 * 直接加载学习通网页，注入原版 page_lib.js + mobile_runtime.js，
 * 通过 evaluateJavascript 完成「搜罗题目 / 扫码登录 / 状态检查」。
 */
@SuppressLint("SetJavaScriptEnabled")
class MeowPageRuntime(private val ctx: Context, private val loginHost: LoginHost? = null) {
    interface LoginHost {
        fun showLoginPage(web: WebView)
        fun hideLoginPage(web: WebView)
    }

    val web: WebView = WebView(ctx.applicationContext)
    /** 登录页使用独立 WebView，避免在运行中的 page.web 上来回 attach/detach 导致 WebView 崩溃。 */
    private val loginWeb: WebView = WebView(ctx.applicationContext)
    private val handler = Handler(Looper.getMainLooper())
    private var phase = "idle"
    private var waitMs = 9000L
    private var pending: ((JSONObject) -> Unit)? = null
    private var evalSeq = 1
    private val evalCallbacks = HashMap<Int, (String) -> Unit>()
    private var libsCache: String? = null
    private var stopped = false
    private var cookieReady = false
    private var loginAccount = ""
    private var loginPassword = ""
    private var loginAutoSubmit = false
    private var loginMode = "password"

    inner class MeowEval {
        @JavascriptInterface
        fun resolve(id: Int, json: String) {
            handler.post {
                val cb = evalCallbacks.remove(id) ?: return@post
                cb(json)
            }
        }
    }

    private fun configure(v: WebView) {
        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        runCatching { cm.setAcceptThirdPartyCookies(v, true) }
        v.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            loadWithOverviewMode = true
            useWideViewPort = true
            // 使用桌面 UA 访问学习通 Web 版，保证 DOM 选择器与原版 page_lib.js 一致
            userAgentString = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        }
        v.addJavascriptInterface(MeowEval(), "MeowEval")
    }

    init {
        configure(web)
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (url.isNullOrEmpty()) return
                injectLibs()
                val p = phase
                if ((p == "collect" || p == "qr" || p == "scan") && pending != null) {
                    handler.postDelayed({ onTargetReady(p) }, if (p == "collect") waitMs else 1200L)
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = false
        }
        // 预加载空白文档，使 page_lib.js 的注入上下文尽早就绪
        web.loadUrl("about:blank")

        configure(loginWeb)
        loginWeb.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (url.isNullOrEmpty()) return
                val p = phase
                if (p == "login" && pending != null) {
                    handler.postDelayed({ onLoginPageReady() }, 900L)
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = false
        }
        loginWeb.loadUrl("about:blank")
    }

    /** 所有 WebView 调用必须在主线程；即便上游从任意线程调用也安全兜底。 */
    private fun onUi(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else handler.post(block)
    }

    private fun libs(): String {
        if (libsCache == null) {
            val files = listOf(
                "embedded/page_lib.js",
                "embedded/mobile_payload_classes.js",
                "embedded/mobile_to_markdown.js",
                "embedded/mobile_runtime.js"
            )
            libsCache = files.joinToString("\n") { MeowAssets.text(ctx, it) }
        }
        return libsCache!!
    }

    /** 向主框架与同源 iframe 注入同一套采集库（学习通常在 iframe 内嵌题目） */
    private fun injectLibs() = onUi {
        val src = JSONObject.quote(libs())
        val js = "window.eval($src);" +
            "Array.prototype.forEach.call(document.querySelectorAll('iframe,frame'),function(f){" +
            "try{if(f.contentWindow&&f.contentDocument){f.contentWindow.eval($src);}}catch(e){}});"
        web.evaluateJavascript(js, null)
    }

    /** 对返回 Promise 的页面表达式求值，并把 JSON 结果回传 Kotlin。 */
    private fun evalPromise(expr: String, cb: (String) -> Unit) = onUi {
        val id = evalSeq++
        evalCallbacks[id] = cb
        val js = "Promise.resolve($expr).then(function(v){" +
            "MeowEval.resolve($id, JSON.stringify(v === undefined ? null : v));" +
            "}).catch(function(e){MeowEval.resolve($id, JSON.stringify({__err:String(e)}));});"
        web.evaluateJavascript(js, null)
    }

    private fun jsonValue(json: String?): Any? {
        if (json.isNullOrBlank()) return null
        return try { JSONTokener(json).nextValue() } catch (_: Exception) { null }
    }

    private fun err(json: String?): JSONObject? {
        val v = jsonValue(json)
        if (v !is JSONObject || v.has("__err")) return null
        return v
    }

    private fun finish(data: JSONObject) {
        phase = "idle"
        val cb = pending
        pending = null
        cb?.invoke(data)
    }

    private fun onTargetReady(p: String) {
        if (pending == null) return
        when (p) {
            "collect" -> evalPromise("window.__meowMobile.collect()") { raw ->
                val data = err(raw)
                if (data == null) {
                    finish(jsonOf("ok" to false, "error" to "页面采集失败或未找到题目"))
                } else {
                    val url = data.optString("url", web.url.orEmpty())
                    finish(jsonOf(
                        "ok" to true,
                        "input" to url,
                        "label" to data.optString("title", "提取结果"),
                        "kind" to "knowledge",
                        "data" to data,
                        "markdown" to markdownOf(data)
                    ))
                }
            }
            "scan" -> evalPromise("window.__meowMobile.scanPayloads()") { raw ->
                val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
                finish(jsonOf("ok" to true, "urls" to arr, "count" to arr.length()))
            }
            "qr" -> readQr(false)
        }
    }

    private fun markdownOf(data: JSONObject): String {
        return try {
            val r = MeowBridge.localCall("result-to-markdown", jsonOf("result" to data, "onlyAnswers" to false))
            if (r.optBoolean("ok")) r.optString("markdown", "") else ""
        } catch (_: Exception) { "" }
    }

    private fun readQr(force: Boolean) = onUi {
        evalPromise("window.__meowMobile.qrState()") { raw ->
            val st = err(raw) ?: JSONObject()
            val expired = st.optBoolean("expired", false)
            val needRefresh = force || expired || st.optString("src", "").isEmpty()
            if (needRefresh) {
                onUi { web.evaluateJavascript("window.__meowMobile.refreshQr()", null) }
                handler.postDelayed({ readQrImage(st) }, 1500L)
            } else {
                readQrImage(st)
            }
        }
    }

    private fun readQrImage(st: JSONObject) {
        evalPromise("window.__meowMobile.qrImage()") { raw ->
            val dataUrl = jsonValue(raw) as? String ?: ""
            if (dataUrl.isEmpty() || !dataUrl.startsWith("data:")) {
                finish(jsonOf("ok" to false, "error" to "登录页尚未加载出二维码，请稍候重试",
                    "url" to st.optString("url", "")))
            } else {
                val src = st.optString("src", "")
                val uuid = src.split("uuid=").getOrNull(1)?.split("&")?.firstOrNull().orEmpty()
                finish(jsonOf(
                    "ok" to true, "dataUrl" to dataUrl, "uuid" to uuid, "src" to src,
                    "url" to st.optString("url", ""), "expired" to st.optBoolean("expired", false),
                    "tip" to st.optString("tip", ""), "loggedIn" to false
                ))
            }
        }
    }

    fun status(cb: (JSONObject) -> Unit) = onUi {
        pending = cb
        phase = "status"
        injectLibs()
        evalPromise("window.__meowMobile.status()") { raw ->
            val st = err(raw) ?: jsonOf("loggedIn" to false, "message" to "未登录", "runtime" to "webview")
            finish(jsonOf("ok" to true, "data" to st))
        }
    }

    fun qrFetch(force: Boolean, cb: (JSONObject) -> Unit) = onUi {
        pending = cb
        phase = "qr"
        waitMs = 1200L
        web.loadUrl("https://passport2.chaoxing.com/login")
        handler.postDelayed({
            if (phase == "qr" && pending != null) {
                finish(jsonOf("ok" to false, "error" to "登录页加载超时，请检查网络"))
            }
        }, 20000L)
    }

    /** 打开可见的学习通登录页：支持账密预填、短信验证码与滑块验证，登录后自动回收。 */
    fun login(mode: String, account: String, password: String, autoSubmit: Boolean,
              cb: (JSONObject) -> Unit) = onUi {
        pending = cb
        phase = "login"
        loginMode = if (mode == "code") "code" else "password"
        loginAccount = account
        loginPassword = password
        loginAutoSubmit = autoSubmit && loginMode == "password"
        loginHost?.showLoginPage(loginWeb)
        val url = if (loginMode == "code") {
            "https://passport2.chaoxing.com/mlogin?quick=0&loginType=2&forbidotherlogin=0" +
                "&newversion=true&fid=-1&refer=http%3A%2F%2Fi.mooc.chaoxing.com"
        } else {
            "https://passport2.chaoxing.com/login"
        }
        loginWeb.loadUrl(url)
        handler.postDelayed({
            if (phase == "login" && pending != null) {
                loginHost?.hideLoginPage(loginWeb)
                finish(jsonOf("ok" to false, "error" to "登录等待超时，请检查网络或账号后重试"))
            }
        }, 180000L)
    }

    private fun onLoginPageReady() = onUi {
        if (phase != "login") return@onUi
        val a = JSONObject.quote(loginAccount)
        val p = JSONObject.quote(loginPassword)
        val js = "(function(){try{" +
            "if(window.jQuery){jQuery('.prompt-info .checkBox').addClass('checkedBox');" +
            "jQuery('#policyMask').hide();}" +
            "var a=$a,p=$p;" +
            "var ph=document.querySelector('#phone');" +
            "if(ph&&a){ph.value=a;ph.dispatchEvent(new Event('input',{bubbles:true}));}" +
            "var pw=document.querySelector('#pwd');" +
            "if(pw&&p){pw.value=p;pw.dispatchEvent(new Event('input',{bubbles:true}));}" +
            "}catch(e){}})();"
        loginWeb.evaluateJavascript(js, null)
        if (loginAutoSubmit) {
            handler.postDelayed({
                if (phase == "login") {
                    loginWeb.evaluateJavascript("(function(){try{" +
                        "if(window.hasAgreePolicy&&!window.hasAgreePolicy(null))return;" +
                        "if(typeof window.loginByPhoneAndPwd==='function')window.loginByPhoneAndPwd();" +
                        "else{var b=document.querySelector('.btn-big-blue');if(b)b.click();}" +
                        "}catch(e){}})();", null)
                }
            }, 800L)
        }
        pollLogin()
    }

    private fun pollLogin(): Unit = onUi {
        if (phase != "login" || pending == null) return@onUi
        val url = loginWeb.url.orEmpty()
        val cm = CookieManager.getInstance()
        val ck = cm.getCookie(".chaoxing.com").orEmpty() + ";" + cm.getCookie("i.chaoxing.com").orEmpty()
        val logged = !url.contains("passport2.chaoxing.com") &&
            url.contains("chaoxing.com") &&
            (ck.contains("UID=") || ck.contains("p_auth_token=") || ck.contains("cx_p_token="))
        if (logged) {
            cm.flush()
            loginHost?.hideLoginPage(loginWeb)
            finish(jsonOf("ok" to true, "loggedIn" to true, "url" to url, "mode" to loginMode))
        } else {
            handler.postDelayed({ pollLogin() }, 1200L)
        }
    }

    fun hideLogin() = onUi {
        loginHost?.hideLoginPage(loginWeb)
        if (phase == "login") {
            finish(jsonOf("ok" to true, "cancelled" to true, "loggedIn" to false))
        }
    }

    fun scanPayloads(cb: (JSONObject) -> Unit) = onUi {
        pending = cb
        phase = "scan"
        val url = web.url
        if (url.isNullOrEmpty() || url == "about:blank" || url.contains("passport2.chaoxing.com")) {
            web.loadUrl("https://i.chaoxing.com")
            handler.postDelayed({
                if (phase == "scan" && pending != null) finish(jsonOf("ok" to true, "urls" to JSONArray(), "count" to 0))
            }, 12000L)
        } else {
            injectLibs()
            onTargetReady("scan")
        }
    }

    fun collect(url: String, wait: Long, cb: (JSONObject) -> Unit) = onUi {
        stopped = false
        pending = cb
        phase = "collect"
        waitMs = wait.coerceIn(800L, 30000L)
        web.loadUrl(url)
        handler.postDelayed({
            if (phase == "collect" && pending != null) {
                finish(jsonOf("ok" to false, "input" to url, "error" to "页面加载超时"))
            }
        }, waitMs + 15000L)
    }

    fun cancel() = onUi {
        stopped = true
        finish(jsonOf("ok" to true, "stopped" to true))
    }

    fun flushCookies() {
        try { CookieManager.getInstance().flush() } catch (_: Exception) {}
    }

    fun destroy() {
        finish(jsonOf("ok" to true, "stopped" to true))
        try { web.destroy() } catch (_: Exception) {}
        try { loginWeb.destroy() } catch (_: Exception) {}
    }
}

fun jsonOf(vararg pairs: Pair<String, Any>): JSONObject {
    val o = JSONObject()
    for ((k, v) in pairs) {
        when (v) {
            is JSONObject -> o.put(k, v)
            is JSONArray -> o.put(k, v)
            is Boolean -> o.put(k, v)
            is Number -> o.put(k, v)
            else -> o.put(k, v.toString())
        }
    }
    return o
}
