package io.github.twojstar.intentkeyboard.android

import kotlin.math.abs

/**
 * The host reports each edit late, but in order. Remembers what every edit of ours should look
 * like (composing length, 0 for none) so those reports are not taken for changes made by the app.
 * Lengths repeat ("a" and the next "x"), so only the order tells them apart.
 */
internal class HostEchoes {
    private val expected = ArrayDeque<Int>()

    fun expect(composingLength: Int) {
        expected.addLast(composingLength)
        // Some hosts never report; old entries must not pile up.
        if (expected.size > LIMIT) expected.removeFirst()
    }

    /**
     * True when the report matches an edit of ours. Older edits are then settled (hosts may merge
     * reports); the matched one stays, because a host may report the same state twice.
     */
    fun matches(candidatesStart: Int, candidatesEnd: Int): Boolean {
        val length = if (candidatesStart < 0 || candidatesEnd < 0) 0 else abs(candidatesEnd - candidatesStart)
        val index = expected.indexOf(length)
        if (index < 0) return false
        repeat(index) { expected.removeFirst() }
        return true
    }

    fun clear() = expected.clear()

    private companion object {
        const val LIMIT = 64
    }
}
