package io.github.twojstar.intentkeyboard.android

import kotlin.math.pow

enum class KeyboardThemePreset {
    CLASSIC,
    LIGHT,
    DARK,
    AMOLED,
    MATERIAL_YOU,
    CUSTOM,
}

data class KeyboardPalette(
    val background: Int,
    val key: Int,
    val action: Int,
) {
    companion object {
        val LIGHT = KeyboardPalette(0xFFF0F2F5.toInt(), 0xFFFFFFFF.toInt(), 0xFFCCE0FF.toInt())
        val DARK = KeyboardPalette(0xFF202124.toInt(), 0xFF34363A.toInt(), 0xFF475D82.toInt())
        val AMOLED = KeyboardPalette(0xFF000000.toInt(), 0xFF171717.toInt(), 0xFF303A4C.toInt())

        fun parseColor(value: String): Int? {
            val hex = value.trim().removePrefix("#")
            if (hex.length != 6 || !hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
            return hex.toInt(16) or 0xFF000000.toInt()
        }

        fun formatColor(color: Int): String =
            "#" + (color and 0xFFFFFF).toString(16).padStart(6, '0').uppercase()

        fun luminance(color: Int): Double {
            fun channel(shift: Int): Double {
                val value = ((color shr shift) and 255) / 255.0
                return if (value <= 0.04045) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)
            }
            return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
        }

        // Disabled labels intentionally have lower contrast than active labels.
        fun disabledForeground(background: Int): Int {
            val foreground = foreground(background)
            fun blend(shift: Int): Int =
                ((((foreground shr shift) and 255) * 0.45) +
                    (((background shr shift) and 255) * 0.55)).toInt()
            return 0xFF000000.toInt() or (blend(16) shl 16) or (blend(8) shl 8) or blend(0)
        }

        // Choose the higher WCAG contrast against an opaque background.
        fun foreground(background: Int): Int =
            if (luminance(background) > 0.1791287847) 0xFF000000.toInt() else 0xFFFFFFFF.toInt()
    }
}
