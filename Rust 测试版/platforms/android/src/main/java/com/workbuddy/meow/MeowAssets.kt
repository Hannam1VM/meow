package com.workbuddy.meow

import android.content.Context
import java.io.File
import java.io.FileOutputStream

/** 把 assets/docs 与 assets/embedded 一次性释放到私有目录，供 Rust 核心（meow-ffi）离线读取。 */
object MeowAssets {
    private const val MARKER = "meow-assets-v1.2-4"

    fun ensure(ctx: Context): File {
        val root = File(ctx.filesDir, "meow")
        val marker = File(root, ".assets-version")
        if (marker.isFile && runCatching { marker.readText() }.getOrNull() == MARKER) return root
        root.mkdirs()
        // assets/docs 的布局与桌面版根目录一致：README.md + docs/*.md，
        // 直接释放到 root 才与 Rust MOBILE_DOC_MAP 的相对路径逐项对应。
        copyTree(ctx, "docs", root)
        copyTree(ctx, "embedded", File(root, "embedded"))
        // 关键文档齐全后才写版本标记，避免下次启动反复释放或把半释放状态当成完成
        if (File(root, "README.md").isFile && File(root, "docs/MODULE_MAP.md").isFile) {
            marker.writeText(MARKER)
        }
        return root
    }

    fun text(ctx: Context, path: String): String =
        ctx.assets.open(path).bufferedReader(Charsets.UTF_8).use { it.readText() }

    private fun copyTree(ctx: Context, prefix: String, dst: File) {
        dst.mkdirs()
        val list = runCatching { ctx.assets.list(prefix) }.getOrNull() ?: return
        for (name in list) {
            val rel = "$prefix/$name"
            val sub = runCatching { ctx.assets.list(rel) }.getOrNull()
            if (!sub.isNullOrEmpty()) {
                copyTree(ctx, rel, File(dst, name))
            } else {
                // 单个资源失败（如空目录、磁盘紧张）不中断整体释放，避免启动即闪退
                runCatching {
                    ctx.assets.open(rel).use { input ->
                        FileOutputStream(File(dst, name)).use { out -> input.copyTo(out) }
                    }
                }
            }
        }
    }
}
