package io.github.twojstar.intentkeyboard.android

import android.content.Context
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.net.Uri
import android.os.Build
import android.system.Os
import android.util.Log
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

internal class ImportedKeyboardFont(context: Context) {
    private val app = context.applicationContext
    private val file = File(app.filesDir, "keyboard-font.sfnt")

    fun exists(): Boolean = file.isFile

    // Atomic replacement changes the inode even if size and timestamp match.
    fun revision(): Long? = try {
        Os.stat(file.absolutePath).st_ino
    } catch (_: android.system.ErrnoException) {
        null
    }

    fun load(): Typeface? = try {
        if (exists()) build(file) else null
    } catch (_: IOException) {
        Log.w(TAG, "Imported font could not be read")
        null
    } catch (_: RuntimeException) {
        Log.w(TAG, "Imported font could not be loaded")
        null
    }

    suspend fun import(uri: Uri) = withContext(Dispatchers.IO) {
        require(uri.scheme == "content")
        val temporary = File.createTempFile("keyboard-font-", ".tmp", app.filesDir)
        try {
            val stream = app.contentResolver.openInputStream(uri) ?: throw IOException("Font unavailable")
            stream.use { input ->
                temporary.outputStream().use { output ->
                    val buffer = ByteArray(8192)
                    var total = 0L
                    while (true) {
                        ensureActive()
                        val size = input.read(buffer)
                        if (size == -1) break
                        total += size
                        require(total <= MAX_BYTES) { "Font exceeds 32 MiB size limit" }
                        output.write(buffer, 0, size)
                    }
                }
            }
            require(temporary.inputStream().use { input ->
                val header = ByteArray(4)
                var read = 0
                while (read < header.size) {
                    val count = input.read(header, read, header.size - read)
                    if (count < 0) break
                    read += count
                }
                read == 4 && KeyboardFontHeader.isSingleFont(header)
            }) { "Not a single TTF/OTF font" }
            requireNotNull(build(temporary)) { "Invalid font" }
            ensureActive()
            // Same-directory rename replaces only after successful validation.
            Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            temporary.delete()
        }
    }

    private fun build(source: File): Typeface? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val font = Font.Builder(source).build()
            Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build())
                .setSystemFallback("sans-serif")
                .setStyle(font.style)
                .build()
        } else {
            Typeface.Builder(source).build()
        }

    private companion object {
        const val MAX_BYTES = 32L * 1024 * 1024
        const val TAG = "ImportedKeyboardFont"
    }
}
