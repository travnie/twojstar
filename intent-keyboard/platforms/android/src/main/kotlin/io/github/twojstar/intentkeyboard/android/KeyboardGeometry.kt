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
        rowHeight = rowHeight.coerceIn(HEIGHT_RANGE),
        gap = gap.coerceIn(GAP_RANGE),
        labelSize = if (labelSize == 0) 0 else labelSize.coerceIn(LABEL_RANGE),
    )

    companion object {
        val HEIGHT_RANGE = 36..58
        val GAP_RANGE = 0..3
        val LABEL_RANGE = 12..22
    }
}
