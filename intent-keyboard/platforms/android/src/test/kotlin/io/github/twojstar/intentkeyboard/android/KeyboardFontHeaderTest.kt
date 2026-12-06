package io.github.twojstar.intentkeyboard.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KeyboardFontHeaderTest {
    @Test
    fun acceptsSingleFontSignatures() {
        assertTrue(KeyboardFontHeader.isSingleFont(byteArrayOf(0, 1, 0, 0)))
        assertTrue(KeyboardFontHeader.isSingleFont("OTTO".encodeToByteArray()))
        assertTrue(KeyboardFontHeader.isSingleFont("true".encodeToByteArray()))
    }

    @Test
    fun rejectsCollectionsAndOtherFiles() {
        listOf("ttcf", "wOF2", "%PDF", "").forEach {
            assertFalse(KeyboardFontHeader.isSingleFont(it.encodeToByteArray()))
        }
    }
}
