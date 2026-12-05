package io.github.twojstar.intentkeyboard.android

import kotlin.math.ceil

enum class KeyboardFont { SYSTEM, SANS, SERIF, MONOSPACE, IMPORTED }

enum class KeyboardFontWeight { DEFAULT, REGULAR, BOLD }

data class KeyboardGeometry(
    val rowHeight: Int = 42,
    val gap: Int = 0,
    val keyFont: KeyboardFont = KeyboardFont.SYSTEM,
    val previewFont: KeyboardFont = KeyboardFont.SYSTEM,
    val labelSize: Int = 0,
    val keyWeight: KeyboardFontWeight = KeyboardFontWeight.DEFAULT,
    val previewWeight: KeyboardFontWeight = KeyboardFontWeight.DEFAULT,
    val previewSize: Int = 0,
) {
    fun normalized() = copy(
        rowHeight = rowHeight.coerceIn(HEIGHT_RANGE),
        gap = gap.coerceIn(GAP_RANGE),
        labelSize = if (labelSize == 0) 0 else labelSize.coerceIn(LABEL_RANGE),
        previewSize = if (previewSize == 0) 0 else previewSize.coerceIn(PREVIEW_RANGE),
    )

    fun effectiveRowHeight(labelHeightDp: Float): Int =
        maxOf(rowHeight, ceil(labelHeightDp * LABEL_LINE_RATIO + LABEL_PADDING_DP).toInt())

    // Window-height estimate, not a measured IME allocation.
    fun requiresCompact(screenHeightDp: Int, fontScale: Float, characterRows: Int, labelHeightDp: Float): Boolean {
        val extraPreviewSp = (previewSize - COMPACT_PREVIEW_MAX_SP).coerceAtLeast(0)
        val reserved = ceil((PANEL_AND_EDITOR_RESERVE_DP + extraPreviewSp * LABEL_LINE_RATIO) * fontScale.coerceAtLeast(1f)).toInt()
        val keyboardRows = characterRows + ACTION_ROWS
        val requiredHeight = keyboardRows * (effectiveRowHeight(labelHeightDp) + gap) + ACTION_ROW_EXTRA_DP + reserved
        return screenHeightDp < maxOf(MIN_WINDOW_HEIGHT_DP, requiredHeight)
    }

    companion object {
        val HEIGHT_RANGE = 36..58
        val GAP_RANGE = 0..3
        val LABEL_RANGE = 12..22
        val PREVIEW_RANGE = 12..24
        const val COMPACT_PREVIEW_MAX_SP = 16
        private const val LABEL_LINE_RATIO = 1.35f // Font line-height allowance.
        private const val LABEL_PADDING_DP = 8
        private const val PANEL_AND_EDITOR_RESERVE_DP = 180 // Raw, preview, engine, status, insets and editor headroom.
        private const val ACTION_ROWS = 2 // Toolbar and bottom row.
        private const val ACTION_ROW_EXTRA_DP = 4 // Two action rows, each 2dp taller.
        private const val MIN_WINDOW_HEIGHT_DP = 480 // Previous compact floor.
    }
}
