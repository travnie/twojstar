package io.github.twojstar.intentkeyboard.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class KeyboardPaletteTest {
    @Test
    fun customColorsRequireOpaqueRgb() {
        assertEquals(0xFF123ABC.toInt(), KeyboardPalette.parseColor("#123abc"))
        assertEquals(0xFFFFFFFF.toInt(), KeyboardPalette.parseColor(" ffffff "))
        assertEquals("#00000F", KeyboardPalette.formatColor(0xFF00000F.toInt()))
        listOf("", "#123", "#FF123ABC", "123abz", "-12345", "##123456").forEach {
            assertNull(KeyboardPalette.parseColor(it))
        }
    }

    @Test
    fun disabledForegroundIsDimmed() {
        listOf(KeyboardPalette.LIGHT.background, KeyboardPalette.DARK.background).forEach { background ->
            val active = KeyboardPalette.luminance(KeyboardPalette.foreground(background))
            val disabled = KeyboardPalette.luminance(KeyboardPalette.disabledForeground(background))
            val surface = KeyboardPalette.luminance(background)
            assertTrue(kotlin.math.abs(disabled - surface) < kotlin.math.abs(active - surface))
        }
    }

    @Test
    fun foregroundMaintainsTextContrast() {
        val palettes = listOf(KeyboardPalette.LIGHT, KeyboardPalette.DARK, KeyboardPalette.AMOLED)
        val samples = palettes.flatMap { listOf(it.background, it.key, it.action) } +
            (0..255).map { 0xFF000000.toInt() or (it shl 16) or (it shl 8) or it }
        samples.forEach { background ->
            val a = KeyboardPalette.luminance(background)
            val b = KeyboardPalette.luminance(KeyboardPalette.foreground(background))
            assertTrue("Contrast for ${KeyboardPalette.formatColor(background)}", (maxOf(a, b) + 0.05) / (minOf(a, b) + 0.05) >= 4.5)
        }
        assertEquals(0xFF000000.toInt(), KeyboardPalette.AMOLED.background)
    }
}
