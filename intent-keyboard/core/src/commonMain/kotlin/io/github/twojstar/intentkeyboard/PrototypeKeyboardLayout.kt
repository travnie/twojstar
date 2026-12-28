package io.github.twojstar.intentkeyboard

enum class CharacterPage {
    LETTERS,
    NUMBERS,
    SYMBOLS,
}

enum class KeyboardLayoutPreset {
    POLISH_QWERTY,
    ENGLISH_QWERTY,
    QWERTZ,
    AZERTY,
}

data class CharacterLayout(
    val rows: List<String>,
)

object PrototypeKeyboardLayout {
    private val englishLetters = listOf("qwertyuiop", "asdfghjkl", "zxcvbnm")
    private val polishLetters = englishLetters + "ąćęłńóśźż"
    private val qwertzLetters = listOf("qwertzuiop", "asdfghjkl", "yxcvbnm", "äöüß")
    private val azertyLetters = listOf("azertyuiop", "qsdfghjklm", "wxcvbn", "àâçéèêëîôù")

    private val numbersAndSymbols = listOf(
        "1234567890",
        ":;!?-_/@'\"",
        "€\$+%=()#&*",
    )

    private val symbolPage = listOf(
        "[]{}<>\\|~^",
        "`„”“‘’«»•¿",
        "–—…£¥°§×÷±",
    )

    fun layout(page: CharacterPage, uppercase: Boolean = false): CharacterLayout =
        layoutFor(KeyboardLayoutPreset.POLISH_QWERTY, page, uppercase, false)

    /** Number and symbol pages independent of preset, case and optional digit row. */
    fun layoutFor(
        preset: KeyboardLayoutPreset,
        page: CharacterPage,
        uppercase: Boolean,
        numberRow: Boolean,
    ): CharacterLayout {
        if (page == CharacterPage.NUMBERS) return CharacterLayout(numbersAndSymbols)
        if (page == CharacterPage.SYMBOLS) return CharacterLayout(symbolPage)

        val letters = when (preset) {
            KeyboardLayoutPreset.POLISH_QWERTY -> polishLetters
            KeyboardLayoutPreset.ENGLISH_QWERTY -> englishLetters
            KeyboardLayoutPreset.QWERTZ -> qwertzLetters
            KeyboardLayoutPreset.AZERTY -> azertyLetters
        }
        val rows = if (uppercase) letters.map { it.replace('ß', 'ẞ').uppercase() } else letters
        return CharacterLayout(if (numberRow) listOf(numbersAndSymbols.first()) + rows else rows)
    }
}
