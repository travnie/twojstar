package io.github.twojstar.intentkeyboard

import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class SemanticPipelineTest {
    @Test
    fun reportsChangedVerbatimLockAndBlocksCommit() = runTest {
        val pipeline = SemanticPipeline(
            renderer = object : SemanticRenderer {
                override suspend fun render(request: RenderRequest) =
                    RendererOutcome.Success(RenderResult("Jutro powinienem być około 19:00."))
            },
        )

        val result = pipeline.render(
            RenderRequest(
                rawIntent = "jutro byc 18:30",
                locks = listOf(SemanticLock("18:30")),
            ),
        )

        assertTrue(result.warnings.any { "18:30" in it })
        assertTrue(result.violatedLocks.any { it.value == "18:30" })
        assertFalse(result.canCommit)
    }

    @Test
    fun transformedTextWithSemanticLockFailsClosed() = runTest {
        val lock = SemanticLock(SEMANTIC_TIME, LockMode.SEMANTIC)
        val pipeline = SemanticPipeline(
            renderer = object : SemanticRenderer {
                override suspend fun render(request: RenderRequest) =
                    RendererOutcome.Success(RenderResult("Jutro o 18:00."))
            },
        )

        val result = pipeline.render(
            RenderRequest(
                rawIntent = SEMANTIC_TIME,
                targetLanguage = "Polish",
                locks = listOf(lock),
            ),
        )

        assertFalse(result.canCommit)
        assertEquals(listOf(lock), result.violatedLocks)
        assertTrue(result.warnings.any { "could not be validated" in it && lock.value in it })
    }

    @Test
    fun unchangedTextNeedsNoSemanticInferenceToPreserveLock() = runTest {
        val raw = SEMANTIC_TIME
        val lock = SemanticLock(raw, LockMode.SEMANTIC)
        val pipeline = SemanticPipeline(
            renderer = object : SemanticRenderer {
                override suspend fun render(request: RenderRequest) =
                    RendererOutcome.Success(RenderResult(request.rawIntent))
            },
        )

        val result = pipeline.render(
            RenderRequest(
                rawIntent = raw,
                register = Register.RAW,
                locks = listOf(lock),
            ),
        )

        assertTrue(result.canCommit)
        assertTrue(result.violatedLocks.isEmpty())
        assertTrue(result.warnings.isEmpty())
    }

    @Test
    fun rendererFailureBecomesSemanticRenderException() = runTest {
        val pipeline = SemanticPipeline(
            renderer = object : SemanticRenderer {
                override suspend fun render(request: RenderRequest) =
                    RendererOutcome.Failure("provider unavailable")
            },
        )

        var failure: SemanticRenderException? = null
        try {
            pipeline.render(RenderRequest(rawIntent = "hej"))
        } catch (error: SemanticRenderException) {
            failure = error
        }

        assertEquals("provider unavailable", failure?.message)
    }

    @Test
    fun exactLockDoesNotPassAsPartOfLargerValue() = runTest {
        val pipeline = SemanticPipeline(
            renderer = object : SemanticRenderer {
                override suspend fun render(request: RenderRequest) =
                    RendererOutcome.Success(RenderResult("Koszt to 17€."))
            },
        )

        val result = pipeline.render(
            RenderRequest(
                rawIntent = "koszt 7€",
                locks = listOf(SemanticLock("7€")),
            ),
        )

        assertFalse(result.canCommit)
        assertEquals(listOf("7€"), result.violatedLocks.map { it.value })
    }

    @Test
    fun chineseClockTimeBoundariesStayExact() = runTest {
        val time = "18:30"
        val raw = "我明天${time}到。"
        val locks = ConservativeLockDetector.detect(raw)
        assertEquals(listOf(SemanticLock(time)), locks)
        listOf("ó", "x", "_").forEach { prefix ->
            assertTrue(ConservativeLockDetector.detect("$prefix$time").isEmpty())
        }
        for ((text, expected) in listOf(
            raw to true,
            "明天${time}見。" to true,
            "明天118:30到。" to false,
            "明天18:300到。" to false,
            "x${time}y" to false,
            "ó${time}y" to false,
            "_${time}_" to false,
            "明天19:30到。" to false,
        )) {
            val pipeline = SemanticPipeline(object : SemanticRenderer {
                override suspend fun render(request: RenderRequest) =
                    RendererOutcome.Success(RenderResult(text))
            })
            assertEquals(expected, pipeline.render(RenderRequest(rawIntent = raw, locks = locks)).canCommit, text)
        }
    }

    @Test
    fun repeatedLocksPreserveMultiplicity() = runTest {
        val pipeline = SemanticPipeline(
            renderer = object : SemanticRenderer {
                override suspend fun render(request: RenderRequest) =
                    RendererOutcome.Success(RenderResult("7€"))
            },
        )

        val result = pipeline.render(
            RenderRequest(
                rawIntent = "7€ i 7€",
                locks = listOf(SemanticLock("7€"), SemanticLock("7€")),
            ),
        )

        assertFalse(result.canCommit)
        assertEquals(1, result.violatedLocks.size)
    }

    @Test
    fun rawRegisterPreservesSourceExactly() = runTest {
        val raw = "  jutro   byc 18:30  \n"
        val result = SemanticPipeline(MechanicalRenderer()).render(
            RenderRequest(rawIntent = raw, register = Register.RAW),
        )

        assertEquals(raw, result.text)
        assertTrue(result.canCommit)
    }

    @Test
    fun mechanicalRendererNormalizesNaturalDraft() = runTest {
        val raw = "  jutro   byc 18:30  "
        val result = SemanticPipeline(MechanicalRenderer()).render(
            RenderRequest(
                rawIntent = raw,
                register = Register.NATURAL,
                locks = ConservativeLockDetector.detect(raw),
            ),
        )

        assertEquals("Jutro byc 18:30.", result.text)
        assertTrue(result.warnings.isEmpty())
        assertTrue(result.canCommit)
    }

    @Test
    fun detectorLocksTimesAndSignedPrefixOrSuffixMoney() {
        val locks = ConservativeLockDetector.detect(
            "jutro 18:30, 120 zł, 7€, 12$, $12, €7, -12€, -$14 i +20 USD",
        ).map { it.value }

        listOf(
            "18:30",
            "120 zł",
            "7€",
            "12$",
            "$12",
            "€7",
            "-12€",
            "-$14",
            "+20 USD",
        ).forEach { expected -> assertTrue(expected in locks, "Missing lock: $expected") }
    }

    @Test
    fun prototypeLayoutCanTypePolishTimesMoneyAndUppercase() {
        val letters = PrototypeKeyboardLayout.layout(CharacterPage.LETTERS)
            .rows.joinToString("")
        val uppercase = PrototypeKeyboardLayout.layout(CharacterPage.LETTERS, uppercase = true)
            .rows.joinToString("")
        val symbols = PrototypeKeyboardLayout.layout(CharacterPage.NUMBERS)
            .rows.joinToString("")

        "ąćęłńóśźż".forEach { assertTrue(it in letters) }
        "ĄĆĘŁŃÓŚŹŻ".forEach { assertTrue(it in uppercase) }
        "0123456789:€$".forEach { assertTrue(it in symbols) }
    }

    @Test
    fun everyPrintableAsciiCharacterIsTypeable() {
        val typeable = listOf(
            PrototypeKeyboardLayout.layout(CharacterPage.LETTERS),
            PrototypeKeyboardLayout.layout(CharacterPage.LETTERS, uppercase = true),
            PrototypeKeyboardLayout.layout(CharacterPage.NUMBERS),
            PrototypeKeyboardLayout.layout(CharacterPage.SYMBOLS),
        ).flatMap { it.rows }.joinToString("") + ",."

        for (code in 0x21..0x7E) {
            val char = code.toChar()
            assertTrue(char in typeable, "Printable ASCII 0x${code.toString(16)} ($char) not typeable")
        }
    }

    @Test
    fun noLayoutRowHasMoreThanTenKeys() {
        for (preset in KeyboardLayoutPreset.entries) {
            for (page in CharacterPage.entries) {
                for (uppercase in listOf(false, true)) {
                    for (numberRow in listOf(false, true)) {
                        PrototypeKeyboardLayout.layoutFor(preset, page, uppercase, numberRow)
                            .rows.forEach { row ->
                                assertTrue(row.length <= 10, "Row of ${row.length} keys: $row")
                            }
                    }
                }
            }
        }
    }

    @Test
    fun selectableLayoutsPreserveDefaultAndSymbolPage() {
        val homeRow = "asdfghjkl"
        val qwerty = listOf("qwertyuiop", homeRow, "zxcvbnm")
        val expected = mapOf(
            KeyboardLayoutPreset.POLISH_QWERTY to (qwerty + "ąćęłńóśźż"),
            KeyboardLayoutPreset.ENGLISH_QWERTY to qwerty,
            KeyboardLayoutPreset.QWERTZ to listOf("qwertzuiop", homeRow, "yxcvbnm", "äöüß"),
            KeyboardLayoutPreset.AZERTY to listOf("azertyuiop", "qsdfghjklm", "wxcvbn", "àâçéèêëîôù"),
        )
        val digitRow = listOf("1234567890")
        val symbols = PrototypeKeyboardLayout.layout(CharacterPage.NUMBERS)
        val symbolPage = PrototypeKeyboardLayout.layout(CharacterPage.SYMBOLS)
        assertTrue('\'' in symbols.rows.joinToString(""))
        expected.forEach { (preset, rows) ->
            val capitals = rows.map { it.uppercase().replace("ÄÖÜSS", "ÄÖÜẞ") }
            for (uppercase in listOf(false, true)) {
                for (numberRow in listOf(false, true)) {
                    val letters = if (uppercase) capitals else rows
                    val expectedRows = if (numberRow) digitRow + letters else letters
                    assertEquals(
                        expectedRows,
                        PrototypeKeyboardLayout.layoutFor(preset, CharacterPage.LETTERS, uppercase, numberRow).rows,
                    )
                    assertEquals(
                        symbols,
                        PrototypeKeyboardLayout.layoutFor(preset, CharacterPage.NUMBERS, uppercase, numberRow),
                    )
                    assertEquals(
                        symbolPage,
                        PrototypeKeyboardLayout.layoutFor(preset, CharacterPage.SYMBOLS, uppercase, numberRow),
                    )
                }
            }
        }
        assertEquals(
            expected.getValue(KeyboardLayoutPreset.POLISH_QWERTY),
            PrototypeKeyboardLayout.layout(CharacterPage.LETTERS).rows,
        )
    }

    private fun runTest(block: suspend () -> Unit) {
        var failure: Throwable? = null
        block.startCoroutine(
            object : Continuation<Unit> {
                override val context = EmptyCoroutineContext
                override fun resumeWith(result: Result<Unit>) {
                    failure = result.exceptionOrNull()
                }
            },
        )
        failure?.let { throw it }
    }

    private companion object {
        const val SEMANTIC_TIME = "tomorrow at 6 PM"
    }
}
