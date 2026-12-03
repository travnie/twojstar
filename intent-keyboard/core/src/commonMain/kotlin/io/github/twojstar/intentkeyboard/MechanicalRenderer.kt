package io.github.twojstar.intentkeyboard

/**
 * Deterministic local renderer used by the first prototype.
 *
 * It intentionally does not pretend to understand semantics. It only normalizes
 * whitespace and basic sentence casing/punctuation so the platform adapters can
 * exercise the real pipeline before an on-device or remote model is wired in.
 */
class MechanicalRenderer : SemanticRenderer {
    override suspend fun render(request: RenderRequest): RendererOutcome {
        val text = when (request.register) {
            Register.RAW -> request.rawIntent
            Register.NATURAL,
            Register.CIVILIZED,
            -> request.rawIntent
                .trim()
                .replace(Regex("\\s+"), " ")
                .let { normalized ->
                    if (normalized.isEmpty()) normalized
                    else normalized.sentenceCase().withTerminalPunctuation()
                }
        }

        val warnings = buildList {
            if (request.register == Register.CIVILIZED) {
                add("Mechanical preview only: semantic rewriting is not wired yet.")
            }
            if (request.tone != Tone.DEFAULT) {
                add("Mechanical preview does not apply semantic tone changes.")
            }
            if (request.recipientProfile != RecipientProfile.NONE) {
                add("Mechanical preview does not apply recipient context.")
            }
            if (
                request.targetLanguage != null &&
                request.targetLanguage != request.sourceLanguage
            ) {
                add("Mechanical preview does not translate between languages.")
            }
        }

        return RendererOutcome.Success(RenderResult(text = text, warnings = warnings))
    }

    private fun String.sentenceCase(): String = replaceFirstChar { char ->
        if (char.isLowerCase()) char.titlecase() else char.toString()
    }

    private fun String.withTerminalPunctuation(): String =
        if (last() in ".!?…") this else "$this."
}

/** Conservative automatic locks for obvious values a renderer must not alter. */
object ConservativeLockDetector {
    private const val CURRENCY_PATTERN = "(?:zł|PLN|EUR|USD|€|\\$)"
    // Grouped thousands ("1 000", NBSP or narrow NBSP) before plain digits so the whole amount locks.
    private const val NUMBER_PATTERN = "(?:\\d{1,3}(?:[ \u00A0\u202F]\\d{3})+|\\d+)(?:[.,]\\d+)?"

    // 18:30 and the Polish 18.30 form.
    private val timePattern = Regex("""(?:[01]?\d|2[0-3])[:.][0-5]\d""")

    internal fun isTime(value: String): Boolean = timePattern.matches(value)

    internal fun isTimeBoundary(char: Char): Boolean =
        (!char.isLetterOrDigit() && char != '_') || char.isHanCharacter()
    private val emailPattern = Regex(
        """(?<![\w.+-])[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?<!\.)""",
    )
    private val suffixMoneyPattern = Regex(
        """(?<!\w)[+-]?$NUMBER_PATTERN\s?$CURRENCY_PATTERN(?!\w)""",
        RegexOption.IGNORE_CASE,
    )
    private val prefixMoneyPattern = Regex(
        """(?<!\w)[+-]?$CURRENCY_PATTERN\s?$NUMBER_PATTERN(?!\w)""",
        RegexOption.IGNORE_CASE,
    )
    private val urlPattern = Regex(
        """https?://[^\s<>"`]+""",
        RegexOption.IGNORE_CASE,
    )
    private val quotedLiteralPatterns = listOf(
        Regex("\"[^\"\\r\\n]+\""),
        Regex("“[^”\\r\\n]+”"),
        Regex("„[^”\\r\\n]+”"),
        Regex("`[^`\\r\\n]+`"),
    )
    private val urlWrapperPairs = mapOf(
        '(' to ')',
        '[' to ']',
        '{' to '}',
        '\'' to '\'',
        '‘' to '’',
        '“' to '”',
        '„' to '”',
    )
    private val urlWrapperTrailingPunctuation = setOf('.', ',', ';', ':', '!', '?')

    fun detect(text: String): List<SemanticLock> = buildList {
        fun timeBoundary(index: Int): Boolean =
            index !in text.indices || isTimeBoundary(text[index])
        timePattern.findAll(text)
            .filter { timeBoundary(it.range.first - 1) && timeBoundary(it.range.last + 1) }
            .forEach { add(SemanticLock(it.value)) }
        sequenceOf(suffixMoneyPattern, prefixMoneyPattern, emailPattern)
            .flatMap { pattern -> pattern.findAll(text).map { SemanticLock(it.value) } }
            .forEach { lock -> add(lock) }

        urlPattern.findAll(text)
            .mapNotNull { match ->
                val value = normalizeUrlBoundary(text, match)
                val schemeEnd = value.indexOf("://") + 3
                value.takeIf { schemeEnd >= 3 && it.length > schemeEnd }?.let(::SemanticLock)
            }
            .forEach { lock -> add(lock) }

        quotedLiteralPatterns.asSequence()
            .flatMap { pattern -> pattern.findAll(text).map { SemanticLock(it.value) } }
            .forEach { lock -> add(lock) }
    }

    /**
     * Removes only source wrappers whose opening delimiter is immediately before the URL.
     *
     * URI punctuation such as !, ?, ', comma or closing delimiters is otherwise ambiguous and
     * remains protected. This deliberately prefers a conservative false rejection over silently
     * allowing a renderer to mutate a character that may really belong to the URL.
     */
    private fun normalizeUrlBoundary(text: String, match: MatchResult): String {
        val openers = buildList {
            var index = match.range.first - 1
            while (index >= 0) {
                val opener = text[index]
                if (opener !in urlWrapperPairs) break
                add(opener)
                index -= 1
            }
        }
        if (openers.isEmpty()) return match.value

        val expectedClosers = buildString {
            openers.forEach { opener -> append(urlWrapperPairs.getValue(opener)) }
        }
        val withoutOutsidePunctuation = match.value.trimEnd {
            it in urlWrapperTrailingPunctuation
        }
        if (!withoutOutsidePunctuation.endsWith(expectedClosers)) return match.value

        return withoutOutsidePunctuation.dropLast(expectedClosers.length)
    }
}

// BMP Han ideographs are word boundaries for clock times in unspaced Chinese prose.
internal fun Char.isHanCharacter(): Boolean =
    this in '\u3400'..'\u4DBF' || this in '\u4E00'..'\u9FFF' || this in '\uF900'..'\uFAFF'
