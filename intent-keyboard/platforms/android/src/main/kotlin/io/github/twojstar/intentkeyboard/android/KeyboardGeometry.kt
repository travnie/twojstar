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

    fun effectiveRowHeight(fontScale: Float): Int =
        maxOf(rowHeight, if (labelSize == 0) 0 else kotlin.math.ceil(labelSize * fontScale * 1.35 + 8).toInt())

    // Reserve room for text panels, system bars and the editor. Count the largest letter page.
    fun requiresCompact(screenHeightDp: Int, fontScale: Float, characterRows: Int): Boolean {
        val reserved = kotlin.math.ceil(180 * fontScale.coerceAtLeast(1f)).toInt()
        val keyboardRows = characterRows + 2
        val requiredHeight = keyboardRows * (effectiveRowHeight(fontScale) + gap) + 4 + reserved
        return screenHeightDp < maxOf(480, requiredHeight)
    }

    companion object {
        val HEIGHT_RANGE = 36..58
        val GAP_RANGE = 0..3
        val LABEL_RANGE = 12..22
    }
}
