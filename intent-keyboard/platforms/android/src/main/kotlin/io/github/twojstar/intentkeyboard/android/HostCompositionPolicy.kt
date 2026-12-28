package io.github.twojstar.intentkeyboard.android

/** Pure decisions around whether the Android IME still owns a host composing region. */
internal object HostCompositionPolicy {
    enum class SelectionAction {
        IGNORE,
        HOST_FINALIZED,
        FINALIZE_AFTER_CURSOR_MOVE,
    }

    fun shouldFinalizeBeforeStart(
        hostCompositionOwned: Boolean,
        nextFieldSensitive: Boolean,
        restarting: Boolean,
    ): Boolean = hostCompositionOwned && (nextFieldSensitive || !restarting)

    /** Length must match, so a late report of the previous, longer composition does not count. */
    fun confirmsComposition(candidatesStart: Int, candidatesEnd: Int, ownedLength: Int): Boolean =
        candidatesStart >= 0 && candidatesEnd >= 0 &&
            maxOf(candidatesStart, candidatesEnd) - minOf(candidatesStart, candidatesEnd) == ownedLength

    fun selectionAction(
        mutationInProgress: Boolean,
        ownsCurrentComposition: Boolean,
        sensitiveField: Boolean,
        hasDraft: Boolean,
        compositionConfirmed: Boolean,
        candidatesStart: Int,
        candidatesEnd: Int,
        newSelectionStart: Int,
        newSelectionEnd: Int,
    ): SelectionAction {
        if (
            mutationInProgress ||
            !ownsCurrentComposition ||
            sensitiveField ||
            !hasDraft
        ) {
            return SelectionAction.IGNORE
        }

        if (candidatesStart < 0 || candidatesEnd < 0) {
            // Callbacks arrive late: until the host has reported this composition, "no composing
            // region" describes an earlier edit (the commit or delete before it).
            return if (compositionConfirmed) SelectionAction.HOST_FINALIZED else SelectionAction.IGNORE
        }

        val compositionEnd = maxOf(candidatesStart, candidatesEnd)
        return if (
            newSelectionStart == compositionEnd &&
            newSelectionEnd == compositionEnd
        ) {
            SelectionAction.IGNORE
        } else {
            SelectionAction.FINALIZE_AFTER_CURSOR_MOVE
        }
    }
}
