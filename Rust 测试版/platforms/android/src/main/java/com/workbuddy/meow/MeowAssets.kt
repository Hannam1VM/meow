package com.workbuddy.meow

import android.content.Context
import java.io.File
import java.io.FileOutputStream

/** 把 assets/docs 与 assets/embedded 一次性释放到私有目录，供 Rust 核心（meow-ffi）离线读取。 */
object MeowAssets {
    private const val MARKER = "meow-assets-v1.2-1"

    fun ensure(ctx: Context): File {
        val root = File(ctx.filesDir, "meow")
        val marker = File(root, ".assets-version")
        if (marker.isFile && marker.readText() == MARKER) return root
        root.mkdirs()
        copyTree(ctx, "docs", File(root, "docs"))
        copyTree(ctx, "embedded", File(root, "embedded"))
        // Rust MOBILE_DOC_MAP 的 readme 键指向 docsDir/README.md，补齐根级副本
        val readme = File(root, "docs/README.md")
        if (readme.isFile) readme.copyTo(File(root, "README.md"), overwrite = true)
        marker.writeText(MARKER)
        return root
    }

    fun text(ctx: Context, path: String): String =
        ctx.assets.open(path).bufferedReader(Charsets.UTF_8).use { it.readText() }

    private fun copyTree(ctx: Context, prefix: String, dst: File) {
        dst.mkdirs()
        val list = ctx.assets.list(prefix) ?: return
        for (name in list) {
            val rel = "$prefix/$name"
            val sub = ctx.assets.list(rel)
            if (sub != null && sub.isNotEmpty()) {
                copyTree(ctx, rel, File(dst, name))
            } else {
                ctx.assets.open(rel).use { input ->
                    FileOutputStream(File(dst, name)).use { out -> input.copyTo(out) }
                }
            }
        }
    }
}
