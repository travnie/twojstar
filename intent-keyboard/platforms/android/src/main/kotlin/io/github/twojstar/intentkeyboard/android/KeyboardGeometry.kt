package io.github.twojstar.intentkeyboard.android

enum class KeyboardFont { SYSTEM, SANS, SERIF, MONOSPACE }

data class KeyboardGeometry(
    val rowHeight: Int = 42,
    val gap: Int = 0,
    val keyFont: KeyboardFont = KeyboardFont.SYSTEM,
    val previewFont: KeyboardFont = KeyboardFont.SYSTEM,
    val labelSize: Int = 0,
) {
    fun normalized() = copy(
        rowHeight = rowHeight.coerceIn(36, 58),
        gap = gap.coerceIn(0, 3),
        labelSize = if (labelSize == 0) 0 else labelSize.coerceIn(12, 22),
    )
}
