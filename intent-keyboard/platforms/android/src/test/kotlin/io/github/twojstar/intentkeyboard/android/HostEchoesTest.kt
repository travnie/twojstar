package io.github.twojstar.intentkeyboard.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostEchoesTest {
    private var time = 0L
    private val echoes = HostEchoes { time }

    private fun composing(length: Int) = echoes.matches(0, length)

    private fun none() = echoes.matches(-1, -1)

    @Test
    fun sameLengthBeforeAndAfterADeleteIsToldApartByOrder() {
        // "ab", "a", deleted, then "x": all typed before the first report arrives.
        listOf(2, 1, 0, 1).forEach(echoes::expect)

        assertTrue(composing(2))
        assertTrue(composing(1))
        assertTrue(none())
        assertTrue(composing(1))
        assertFalse(none())
    }

    @Test
    fun severalEndsMayBePending() {
        listOf(1, 0, 1, 0, 1).forEach(echoes::expect)

        assertTrue(composing(1))
        assertTrue(none())
        assertTrue(composing(1))
        assertTrue(none())
        assertTrue(composing(1))
        assertFalse(none())
    }

    @Test
    fun mergedReportSettlesOlderEdits() {
        listOf(3, 0, 2).forEach(echoes::expect)

        assertTrue(composing(2))
        assertFalse(none())
    }

    @Test
    fun repeatedReportStillMatches() {
        listOf(0, 1).forEach(echoes::expect)

        assertTrue(none())
        assertTrue(none())
    }

    @Test
    fun editLeftByAMergedReportExpires() {
        // "a", Commit, "x", reported as one: the commit's "none" is never settled.
        listOf(1, 0, 1).forEach(echoes::expect)
        assertTrue(composing(1))

        time = 1_001
        assertFalse(none())
    }

    @Test
    fun unexpectedReportDoesNotMatch() {
        echoes.expect(3)

        assertFalse(composing(5))
        assertFalse(none())
        echoes.clear()
        assertFalse(composing(3))
    }
}
