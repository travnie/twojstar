package io.github.twojstar.intentkeyboard.android

import kotlin.math.abs

/**
 * The host reports each edit late, but in order. Remembers what every edit of ours should look
 * like (composing length, 0 for none) so those reports are not taken for changes made by the app.
 * Lengths repeat ("a" and the next "x"), so only the order tells them apart. A merged report can
 * leave an older edit unsettled, so entries expire: later reports are about the app again.
 */
internal class HostEchoes(private val now: () -> Long) {
    private class Edit(val length: Int, val at: Long)

    private val expected = ArrayDeque<Edit>()

    fun expect(composingLength: Int) {
        expected.addLast(Edit(composingLength, now()))
        // Some hosts never report; old entries must not pile up.
        if (expected.size > LIMIT) expected.removeFirst()
    }

    /**
     * True when the report matches an edit of ours. Older edits are then settled (hosts may merge
     * reports); the matched one stays, because a host may report the same state twice.
     */
    fun matches(candidatesStart: Int, candidatesEnd: Int): Boolean {
        val oldest = now() - MAX_LAG_MS
        while (expected.isNotEmpty() && expected.first().at < oldest) expected.removeFirst()
        val length = if (candidatesStart < 0 || candidatesEnd < 0) 0 else abs(candidatesEnd - candidatesStart)
        val index = expected.indexOfFirst { it.length == length }
        if (index < 0) return false
        repeat(index) { expected.removeFirst() }
        return true
    }

    fun clear() = expected.clear()

    private companion object {
        const val LIMIT = 64
        const val MAX_LAG_MS = 1_000L
    }
}
