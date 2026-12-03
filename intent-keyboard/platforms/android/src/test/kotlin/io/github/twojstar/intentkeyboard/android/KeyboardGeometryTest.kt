package io.github.twojstar.intentkeyboard.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KeyboardGeometryTest {
    @Test
    fun defaultsPreserveExistingGeometry() {
        val defaults = KeyboardGeometry()
        assertEquals(42, defaults.rowHeight)
        assertEquals(0, defaults.gap)
        assertEquals(0, defaults.labelSize)
        assertEquals(defaults, defaults.normalized())
    }

    @Test
    fun storedValuesAreBounded() {
        val low = KeyboardGeometry(rowHeight = 1, gap = -3, labelSize = 1).normalized()
        assertEquals(36, low.rowHeight)
        assertEquals(0, low.gap)
        assertEquals(12, low.labelSize)
        val high = KeyboardGeometry(rowHeight = 100, gap = 10, labelSize = 99).normalized()
        assertEquals(58, high.rowHeight)
        assertEquals(3, high.gap)
        assertEquals(22, high.labelSize)
    }
    @Test
    fun largeRowsTriggerCompactBeforeCrowdingEditor() {
        val geometry = KeyboardGeometry(rowHeight = 58, gap = 3)
        assertTrue(geometry.requiresCompact(480, 1f, 5))
        assertFalse(geometry.requiresCompact(800, 1f, 5))
        assertFalse(KeyboardGeometry().requiresCompact(480, 1f, 5))
        assertTrue(KeyboardGeometry().requiresCompact(479, 1f, 4))
    }

    @Test
    fun scaledLabelsGrowRowsAndCanTriggerCompact() {
        val geometry = KeyboardGeometry(rowHeight = 36, labelSize = 22)
        assertTrue(geometry.effectiveRowHeight(2f) > geometry.effectiveRowHeight(1f))
        assertTrue(geometry.requiresCompact(600, 2f, 5))
    }
}
