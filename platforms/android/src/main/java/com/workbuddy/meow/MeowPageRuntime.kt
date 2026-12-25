package com.workbuddy.meow

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

/**
 * MEOW 移动端页面运行时：以系统 WebView 替代桌面 CDP。
 * 直接加载学习通网页，注入原版 page_lib.js + mobile_runtime.js，
 * 通过 evaluateJavascript 完成「搜罗题目 / 扫码登录 / 状态检查」。
 */
@SuppressLint("SetJavaScriptEnabled")
class MeowPageRuntime(private val ctx: Context, private val loginHost: LoginHost? = null) {
    interface LoginHost {
        fun attachLoginPage(web: WebView)
        fun showLoginPage(web: WebView)
        fun hideLoginPage(web: WebView)
        fun onLoginHint(text: String) {}
    }

    /** 必须用 Activity Context 构造 WebView；applicationContext 在部分 ROM 上会出现窗口 token 异常与合成撕裂。 */
    val web: WebView = WebView(ctx)
    /** 登录页使用独立 WebView，且只 attach 一次、后续仅切 visibility，避免反复 add/remove 导致 Surface 残影。 */
    private val loginWeb: WebView = WebView(ctx)
    private val handler = Handler(Looper.getMainLooper())
    private val cryptoExecutor = Executors.newSingleThreadExecutor { r -> Thread(r, "meow-font-decipher") }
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
    /** 登录页防抖：所有延时任务只保留最新一条，避免页面反复重载时叠加成"抽搐"。 */
    private var loginReadyTask: Runnable? = null
    private var loginPollTask: Runnable? = null
    private var loginTimeoutTask: Runnable? = null
    private var loginSubmitTask: Runnable? = null
    private var loginPageLoads = 0
    private var loginInjectedUrl = ""
    private var autoSubmitAttempted = false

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
        // 关键稳定性加固：双 WebView 共享同一 EGL display 时，Chromium 频繁创建/销毁 GL 上下文
        // 会与 HWUI RenderThread 的 eglSwapBuffersWithDamageKHR 争抢 display 锁，
        // 导致主线程 syncAndDrawFrame 阻塞（ANR）、画面抖动与偶发红/黑块撕裂。
        // 为 WebView 强制软件合成层，保留原生 UI 硬件加速，消除 GPU 上下文争用；
        // 登录 WebView 仍只 attach 一次，避免 Surface 反复重建。
        runCatching { v.setLayerType(View.LAYER_TYPE_SOFTWARE, null) }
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
                    loginPageLoads++
                    // 取消上一次尚未执行的注入回调，只保留最新一次，杜绝重载时重复填表/提交
                    loginReadyTask?.let { handler.removeCallbacks(it) }
                    loginReadyTask = Runnable {
                        loginReadyTask = null
                        onLoginPageReady()
                    }.also { handler.postDelayed(it, 900L) }
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = false
        }
        loginWeb.loadUrl("about:blank")
        // 一次性挂载到登录层容器，之后只切换容器可见性，杜绝同一 WebView 反复 attach/detach
        loginHost?.attachLoginPage(loginWeb)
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

    /** 登录态结束或切换时清理全部残留定时器，避免旧轮询/自动提交继续打扰新任务。 */
    private fun cancelLoginTasks() {
        for (task in listOf(loginReadyTask, loginPollTask, loginTimeoutTask, loginSubmitTask)) {
            task?.let { handler.removeCallbacks(it) }
        }
        loginReadyTask = null
        loginPollTask = null
        loginTimeoutTask = null
        loginSubmitTask = null
    }

    /** 供 IPC 层判断：登录页已打开且正在等待，防止重复 loadUrl 造成闪烁。 */
    fun isLoginActive(): Boolean =
        Looper.myLooper() == Looper.getMainLooper() && phase == "login" && pending != null

    private fun finish(data: JSONObject) {
        cancelLoginTasks()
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
                    decipherResult(data) {
                        onUi {
                            if (phase != "collect" || pending == null) return@onUi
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

    /** 与 PC 端 decipher_result 对齐：以当前页面在线字体做通用轮廓动态解密，绝不套用别人的固定缓存表。 */
    private fun decipherResult(data: JSONObject, done: () -> Unit) = onUi {
        evalPromise("window.__meowMobile && window.__meowMobile.fontB64s ? window.__meowMobile.fontB64s() : []") { raw ->
            val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
            if (arr.length() == 0) { done(); return@evalPromise }
            cryptoExecutor.execute {
                var found: JSONObject? = null
                for (i in 0 until arr.length()) {
                    val b64 = arr.optString(i)
                    if (b64.length < 3000) continue
                    val m = runCatching { MeowPython.decipherFont(b64) }.getOrNull()
                    if (m != null && m.length() > 0) { found = m; break }
                }
                val map = found
                onUi {
                    if (map != null && phase == "collect") {
                        applyMapDeep(data, map)
                        data.put("deciphered", true)
                        data.put("decipherCount", map.length())
                        data.put("decipherFrom", "live-outline")
                    }
                    done()
                }
            }
        }
    }

    private fun decodeChar(ch: Char, map: JSONObject): Char {
        val direct = map.optString(ch.toString(), "")
        if (direct.isNotEmpty()) return direct.first()
        val hex = String.format("%04x", ch.code)
        val byHex = map.optString(hex, "")
        return if (byHex.isNotEmpty()) byHex.first() else ch
    }

    private fun applyMapDeep(v: Any?, map: JSONObject): Any? {
        when (v) {
            is JSONObject -> {
                val keys = v.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    v.put(k, applyMapDeep(v.get(k), map))
                }
            }
            is JSONArray -> for (i in 0 until v.length()) v.put(i, applyMapDeep(v.get(i), map))
            is String -> return buildString(v.length) { for (ch in v) append(decodeChar(ch, map)) }
        }
        return v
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

    /** 以 Android CookieManager 为准判断学习通登录态，避免 about:blank / 跨域导致 document.cookie 为空。 */
    private fun loginCookies(): String {
        val cm = CookieManager.getInstance()
        return listOf("https://i.chaoxing.com", "https://mooc1.chaoxing.com",
            "https://passport2.chaoxing.com", "https://i.mooc.chaoxing.com")
            .joinToString(";") { runCatching { cm.getCookie(it).orEmpty() }.getOrDefault("") }
    }

    private fun hasLoginCookie(ck: String): Boolean =
        ck.contains("UID=") || ck.contains("p_auth_token=") || ck.contains("cx_p_token=")

    fun status(cb: (JSONObject) -> Unit) = onUi {
        pending = cb
        phase = "status"
        injectLibs()
        evalPromise("window.__meowMobile.status()") { raw ->
            val st = err(raw) ?: JSONObject()
            val ck = loginCookies()
            val onLoginPage = (web.url.orEmpty() + " " + st.optString("url", "")).contains("passport2.chaoxing.com")
            val logged = hasLoginCookie(ck) && !onLoginPage
            st.put("loggedIn", logged)
            st.put("message", if (logged) "已登录" else "未登录")
            st.put("runtime", "webview")
            st.put("authSource", "CookieManager")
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
        // 登录已在进行时直接复用当前等待，绝不重复 loadUrl / addView（抽搐主因之一）
        if (phase == "login" && pending != null) return@onUi
        cancelLoginTasks()
        pending = cb
        phase = "login"
        loginMode = if (mode == "code") "code" else "password"
        loginAccount = account
        loginPassword = password
        loginAutoSubmit = autoSubmit && loginMode == "password"
        loginPageLoads = 0
        loginInjectedUrl = ""
        autoSubmitAttempted = false
        loginHost?.onLoginHint("学习通登录 · 账密 / 验证码")
        loginHost?.showLoginPage(loginWeb)
        val url = if (loginMode == "code") {
            "https://passport2.chaoxing.com/mlogin?quick=0&loginType=2&forbidotherlogin=0" +
                "&newversion=true&fid=-1&refer=http%3A%2F%2Fi.mooc.chaoxing.com"
        } else {
            "https://passport2.chaoxing.com/login"
        }
        loginWeb.loadUrl(url)
        loginTimeoutTask = Runnable {
            loginTimeoutTask = null
            if (phase == "login" && pending != null) {
                loginHost?.hideLoginPage(loginWeb)
                finish(jsonOf("ok" to false, "error" to "登录等待超时，请检查网络或账号后重试"))
            }
        }.also { handler.postDelayed(it, 180000L) }
    }

    private fun onLoginPageReady() = onUi {
        if (phase != "login" || pending == null) return@onUi
        val currentUrl = loginWeb.url.orEmpty()
        // 同一 URL 只注入一次；页面反复重载时不再重复填表 / 提交
        if (currentUrl == loginInjectedUrl && currentUrl.isNotEmpty()) {
            pollLogin()
            return@onUi
        }
        loginInjectedUrl = currentUrl
        if (loginPageLoads >= 4) {
            loginHost?.onLoginHint("页面多次重载，已停止自动填入，请手动登录")
            pollLogin()
            return@onUi
        }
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
        // 自动提交严格只尝试一次，且遇到验证码 / 滑块 / 报错时直接让位给用户手动完成
        if (loginAutoSubmit && !autoSubmitAttempted && loginPageLoads <= 2) {
            autoSubmitAttempted = true
            loginSubmitTask = Runnable {
                loginSubmitTask = null
                if (phase != "login" || pending == null) return@Runnable
                val submitJs = "(function(){try{" +
                    "var blockers=['#verifyCode','.captcha','.slide-verify','.geetest_panel'," +
                    "'.nc_wrapper','.J-loginError','.error-tip','.prompt-info .error'];" +
                    "for(var i=0;i<blockers.length;i++){" +
                    "var e=document.querySelector(blockers[i]);" +
                    "if(e&&e.offsetParent!==null)return 'verify';}" +
                    "var ph=document.querySelector('#phone'),pw=document.querySelector('#pwd');" +
                    "if(!ph||!pw||!ph.value||!pw.value)return 'empty';" +
                    "if(window.hasAgreePolicy&&!window.hasAgreePolicy(null))return 'policy';" +
                    "if(typeof window.loginByPhoneAndPwd==='function')window.loginByPhoneAndPwd();" +
                    "else{var b=document.querySelector('.btn-big-blue');if(b)b.click();else return 'nobtn';}" +
                    "return 'submit';}catch(e){return 'error:'+e;}})();"
                loginWeb.evaluateJavascript(submitJs) { result ->
                    val tag = result?.trim('"').orEmpty()
                    if (phase == "login" && (tag == "verify" || tag == "policy")) {
                        loginHost?.onLoginHint("已填入账密 · 请完成页面验证后点登录")
                    }
                }
            }.also { handler.postDelayed(it, 800L) }
        } else if (loginAutoSubmit && autoSubmitAttempted) {
            loginHost?.onLoginHint("已填入账密 · 请核对并点击登录（必要时完成滑块验证）")
        }
        pollLogin()
    }

    /** 单例轮询：启动前先移除旧轮询链，登录页停留再久也不会叠加定时器。 */
    private fun pollLogin(): Unit = onUi {
        if (phase != "login" || pending == null) return@onUi
        loginPollTask?.let { handler.removeCallbacks(it) }
        val url = loginWeb.url.orEmpty()
        val cm = CookieManager.getInstance()
        val ck = loginCookies()
        val logged = !url.contains("passport2.chaoxing.com") &&
            url.contains("chaoxing.com") &&
            hasLoginCookie(ck)
        if (logged) {
            runCatching { cm.flush() }
            loginHost?.hideLoginPage(loginWeb)
            finish(jsonOf("ok" to true, "loggedIn" to true, "url" to url, "mode" to loginMode))
        } else {
            loginPollTask = Runnable {
                loginPollTask = null
                pollLogin()
            }.also { handler.postDelayed(it, 1200L) }
        }
    }

    fun hideLogin() = onUi {
        cancelLoginTasks()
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
        cryptoExecutor.shutdownNow()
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
