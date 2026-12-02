package io.github.twojstar.intentkeyboard.android

import org.junit.Assert.assertEquals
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
}
