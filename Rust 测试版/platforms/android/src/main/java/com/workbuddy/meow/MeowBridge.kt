package com.workbuddy.meow

import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/// MEOW Android 原生桥接：JNI 调用 libmeow_ffi.so（本地核心业务），
/// HTTP 调用桌面/服务器守护进程（可选跨端配对）。
object MeowBridge {
    init {
        System.loadLibrary("meow_ffi")
        System.loadLibrary("meow_jni")
    }

    external fun meowVersion(): String
    external fun meowInit(lang: String): String
    external fun meowInitExt(lang: String, dataDir: String): String
    external fun meowEnvReport(infoJson: String): String
    external fun meowCallJson(method: String, paramsJson: String): String
    external fun meowFreeString(ptr: Long)

    fun version(): String = meowVersion()
    fun init(lang: String = "zh-CN"): String = meowInit(lang)
    fun init(lang: String, dataDir: String): String = meowInitExt(lang, dataDir)
    fun envReport(info: JSONObject): String = meowEnvReport(info.toString())

    fun localCall(method: String, params: JSONObject = JSONObject()): JSONObject =
        JSONObject(meowCallJson(method, params.toString()))

    fun remoteCall(host: String, token: String, method: String, params: JSONObject = JSONObject()): JSONObject {
        return try {
            val url = URL(host.trimEnd('/') + "/api")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.doOutput = true
            val body = JSONObject().put("method", method).put("params", params).toString()
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
            JSONObject(conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() })
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message)
        }
    }
}
