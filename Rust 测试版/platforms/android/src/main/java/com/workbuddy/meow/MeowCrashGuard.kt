package com.workbuddy.meow

import android.content.Context
import android.os.Environment
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 全局崩溃兜底：任何线程抛出未捕获异常时先把完整堆栈写入应用私有目录与文档目录，
 * 再交给系统默认处理器；下次启动可展示诊断页，避免「一闪退就查不到原因」。
 */
object MeowCrashGuard {
    private const val NAME = "meow-crash.log"
    private var installed = false

    fun install(ctx: Context) {
        if (installed) return
        installed = true
        val app = ctx.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            val text = format(thread, error)
            runCatching { privateFile(app).writeText(text, Charsets.UTF_8) }
            runCatching { externalFile(app)?.writeText(text, Charsets.UTF_8) }
            previous?.uncaughtException(thread, error)
        }
    }

    fun format(thread: Thread, error: Throwable): String {
        val sw = StringWriter()
        val pw = PrintWriter(sw)
        error.printStackTrace(pw)
        pw.flush()
        return "=== MEOW crash " + SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date()) +
            " ===\nthread=" + thread.name + "\n" + sw.toString()
    }

    fun privateFile(ctx: Context): File = File(File(ctx.filesDir, "meow"), NAME)

    fun externalFile(ctx: Context): File? = try {
        val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS)
        dir?.mkdirs()
        dir?.let { File(it, NAME) }
    } catch (_: Exception) {
        null
    }

    /** 仅返回 10 分钟内的崩溃日志，避免陈旧日志反复挡住启动。 */
    fun recentCrash(ctx: Context): String? {
        val f = privateFile(ctx)
        if (!f.isFile) return null
        if (System.currentTimeMillis() - f.lastModified() > 10 * 60 * 1000L) return null
        return runCatching { f.readText(Charsets.UTF_8).take(6000) }.getOrNull()
    }

    fun clear(ctx: Context) {
        runCatching { privateFile(ctx).delete() }
        runCatching { externalFile(ctx)?.delete() }
    }
}
