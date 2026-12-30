package io.github.travnie.klawa.android

internal object KeyboardFontHeader {
    fun isSingleFont(header: ByteArray): Boolean =
        header.contentEquals(byteArrayOf(0, 1, 0, 0)) ||
            header.contentEquals("OTTO".encodeToByteArray()) ||
            header.contentEquals("true".encodeToByteArray())
}
