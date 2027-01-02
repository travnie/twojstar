package io.github.travnie.klawa.android

import android.graphics.Color
import android.graphics.Typeface
import android.inputmethodservice.InputMethodService
import android.os.Build
import android.os.SystemClock
import android.text.InputType
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsetsController
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import io.github.travnie.klawa.CharacterPage
import io.github.travnie.klawa.ConservativeLockDetector
import io.github.travnie.klawa.PrototypeKeyboardLayout
import io.github.travnie.klawa.Register
import io.github.travnie.klawa.RenderRequest
import io.github.travnie.klawa.SemanticRenderException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class KlawaService : InputMethodService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val buffer = StringBuilder()

    private var semanticRuntime: LocalSemanticRuntime? = null
    private var semanticState: LocalSemanticRuntimeState = LocalSemanticRuntimeState.Mechanical

    private var register = Register.NATURAL
    private var characterPage = CharacterPage.LETTERS
    private var uppercase = false
    private var renderedSource = ""
    private var renderedText = ""
    private var renderedCanCommit = true
    private var autoRenderSuppressedSource: String? = null
    private var sensitiveField = false
    private var fieldMode = InputFieldPolicy.Mode.SEMANTIC
    private var activeEditorInfo: EditorInfo? = null
    private var renderGeneration = 0L
    private var autoRenderJob: Job? = null
    private var renderJob: Job? = null
    private var hostCompositionOwned = false
    private var hostCompositionConnection: InputConnection? = null
    private var hostCompositionText = ""
    private val hostEchoes = HostEchoes(SystemClock::uptimeMillis)
    private var hostCompositionMutationInProgress = false

    private var rawView: TextView? = null
    private var previewView: TextView? = null
    private var engineView: TextView? = null
    private var statusView: TextView? = null
    private val appearancePreferenceStore by lazy(LazyThreadSafetyMode.NONE) {
        KeyboardAppearancePreferenceStore(applicationContext)
    }
    private var appearancePreferences = KeyboardAppearancePreferences()
    private val themePainter = KeyboardThemePainter()
    private var keyboardRoot: LinearLayout? = null
    private var toolbarView: LinearLayout? = null
    private var activePalette: KeyboardPalette? = null
    private var compact = false
    private var labelHeightDp = 0f
    private val importedFont by lazy { ImportedKeyboardFont(applicationContext) }
    private var importedTypeface: Typeface? = null
    private var importedFontRevision: Long? = null
    private var fontLoadJob: Job? = null
    private var modeButton: Button? = null
    private var revertButton: Button? = null
    private var pageButton: Button? = null
    private var shiftButton: Button? = null
    private var enterButton: Button? = null
    private var keysContainer: LinearLayout? = null

    override fun onCreate() {
        super.onCreate()

        val runtime = LocalSemanticRuntime(
            applicationContext,
            scope,
            onRenderPreferencesChanged = ::handleRenderPreferencesChanged,
        ) { state ->
            semanticState = state
            refreshEngineView()
            if (state is LocalSemanticRuntimeState.Ready) {
                scheduleAutoRender()
            }
        }
        semanticRuntime = runtime
        runtime.start()
    }

    override fun onCreateInputView(): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        keyboardRoot = this
        // A phone in landscape has little height to spare: shorter keys, one-line texts, and the
        // engine line only for a failure. The view is rebuilt when the configuration changes.
        appearancePreferences = appearancePreferenceStore.current()
        val revision = if (usesImportedFont(appearancePreferences)) importedFont.revision() else null
        val fontChanged = revision != importedFontRevision
        if (fontChanged) {
            fontLoadJob?.cancel()
            importedTypeface = null
            importedFontRevision = revision
        }
        val config = resources.configuration
        val characterRows = PrototypeKeyboardLayout.layoutFor(
            preset = appearancePreferences.preset,
            page = CharacterPage.LETTERS,
            uppercase = false,
            numberRow = appearancePreferences.numberRow,
        ).rows.size
        val metrics = resources.displayMetrics
        val labelSize = appearancePreferences.geometry.labelSize
        val labelPixels = if (labelSize == 0) Button(context).textSize else
            TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, labelSize.toFloat(), metrics)
        labelHeightDp = labelPixels / metrics.density
        compact = appearancePreferences.geometry.requiresCompact(
            config.screenHeightDp, config.fontScale, characterRows, labelHeightDp,
        )
        activePalette = appearancePreferences.palette(this@KlawaService)
        val textPadding = if (compact) 0 else dp(4)
        setPadding(dp(6), if (compact) dp(2) else dp(6), dp(6), if (compact) dp(2) else dp(8))
        // Without its own background the keyboard shows whatever the app draws underneath.
        setBackgroundColor(activePalette?.background ?: themeBackgroundColor())
        padForSystemBars(includeTop = false, includeIme = false)

        rawView = TextView(context).also { view ->
            view.textSize = 14f
            view.setPadding(dp(8), textPadding, dp(8), textPadding)
            if (compact) view.keepOneLine(TextUtils.TruncateAt.START)
            addView(view, matchWidth())
        }

        previewView = TextView(context).also { view ->
            view.textSize = 16f
            view.setPadding(dp(8), textPadding, dp(8), textPadding)
            if (compact) view.keepOneLine(TextUtils.TruncateAt.START)
            addView(view, matchWidth())
        }

        engineView = TextView(context).also { view ->
            view.textSize = 11f
            view.gravity = Gravity.END
            view.setPadding(dp(8), 0, dp(8), if (compact) 0 else dp(6))
            if (compact) view.keepOneLine(TextUtils.TruncateAt.END)
            addView(view, matchWidth())
        }

        toolbarView = toolbar().also { addView(it) }

        keysContainer = LinearLayout(context).also { container ->
            container.orientation = LinearLayout.VERTICAL
            // Keys keep their order and brackets their shape on right-to-left locales.
            container.layoutDirection = View.LAYOUT_DIRECTION_LTR
            addView(container, matchWidth())
        }
        addView(bottomRow())
        rebuildCharacterRows()

        statusView = TextView(context).also { view ->
            view.textSize = 12f
            view.gravity = Gravity.CENTER_HORIZONTAL
            view.setPadding(dp(8), textPadding, dp(8), 0)
            // Status messages say what happened first, so keep their beginning.
            if (compact) view.keepOneLine(TextUtils.TruncateAt.END)
            addView(view, matchWidth())
        }

        refreshViews()
        refreshKeyboardTheme()
        refreshTypography()
        if (fontChanged && revision != null) loadImportedTypeface(revision)
    }

    private fun TextView.keepOneLine(cut: TextUtils.TruncateAt) {
        isSingleLine = true
        ellipsize = cut
    }

    private fun keyHeight(): Int = if (compact) compactRowHeight(32) else dp(effectiveRowHeight())

    private fun barHeight(): Int = if (compact) compactRowHeight(34) else dp(effectiveRowHeight() + 2)

    private fun effectiveRowHeight(): Int =
        appearancePreferences.geometry.effectiveRowHeight(labelHeightDp)

    // Labels fit a short row up to a font scale of about 1.3; growing it earlier would push the
    // host field off a landscape screen again. Beyond that the rows follow the text.
    private fun compactRowHeight(base: Int): Int {
        val growth = (resources.configuration.fontScale / ROW_FITS_FONT_SCALE).coerceIn(1f, 1.3f)
        return (dp(base) * growth).toInt()
    }

    // The platform button padding would eat most of a short row.
    private fun Button.fitShortRow() {
        if (!compact) return
        minHeight = 0
        minimumHeight = 0
        setPadding(paddingLeft, 0, paddingRight, 0)
    }

    override fun onWindowShown() {
        super.onWindowShown()
        refreshKeyboardTheme()
    }

    private fun refreshKeyboardTheme() {
        activePalette = appearancePreferences.palette(this)
        keyboardRoot?.let { root ->
            root.setBackgroundColor(activePalette?.background ?: themeBackgroundColor())
            themePainter.paint(root, activePalette, toolbarView)
        }
        matchNavigationIconsToBackground()
    }

    private fun themeBackgroundColor(): Int {
        val attributes = obtainStyledAttributes(intArrayOf(android.R.attr.colorBackground))
        return try {
            attributes.getColor(0, Color.WHITE)
        } finally {
            attributes.recycle()
        }
    }

    // Edge to edge, the system draws its hide and switch-keyboard icons over our background.
    // Before that they sit on the system's own navigation bar, which may be dark.
    private fun matchNavigationIconsToBackground() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return
        val light = activePalette?.let { KeyboardPalette.foreground(it.background) == Color.BLACK }
            ?: (Color.luminance(themeBackgroundColor()) > 0.5f)
        val mask = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window?.window?.insetsController?.setSystemBarsAppearance(if (light) mask else 0, mask)
    }

    override fun onStartInput(attribute: EditorInfo?, restarting: Boolean) {
        super.onStartInput(attribute, restarting)

        activeEditorInfo = attribute
        val nextMode = InputFieldPolicy.classify(attribute?.inputType ?: 0, attribute?.imeOptions ?: 0)
        // Literal fields (email, URL, numbers) bypass the draft exactly like password fields.
        val nextSensitive = nextMode == InputFieldPolicy.Mode.SENSITIVE || nextMode == InputFieldPolicy.Mode.LITERAL
        val mustFinalizePrevious = HostCompositionPolicy.shouldFinalizeBeforeStart(
            hostCompositionOwned = hostCompositionOwned,
            nextFieldSensitive = nextSensitive,
            restarting = restarting,
        )
        val previousFinalized = !mustFinalizePrevious || finishOwnedHostComposition()
        if (!restarting) hostEchoes.clear()

        sensitiveField = nextSensitive
        fieldMode = nextMode

        if (nextSensitive || !restarting) {
            clearInternalBuffer()
        } else {
            refreshViews()
            scheduleAutoRender()
        }

        when {
            nextMode == InputFieldPolicy.Mode.LITERAL -> {
                statusView?.text = "Sensitive field: exact value, typed as-is."
            }
            nextSensitive -> {
                statusView?.text = "Sensitive field: semantic buffering disabled."
            }
            !previousFinalized -> {
                statusView?.text = "Previous draft could not be finalized; host mirror paused."
            }
        }
    }

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        val current = appearancePreferenceStore.current()
        val fontChanged = usesImportedFont(current) && importedFont.revision() != importedFontRevision
        if (current != appearancePreferences || fontChanged) {
            val layoutChanged = current.preset != appearancePreferences.preset || current.numberRow != appearancePreferences.numberRow
            val geometryChanged = current.geometry != appearancePreferences.geometry
            appearancePreferences = current
            if (geometryChanged || layoutChanged || fontChanged) {
                keyboardRoot?.let {
                    val status = statusView?.text
                    setInputView(onCreateInputView())
                    statusView?.text = status
                }
            }
        }
        refreshKeyboardTheme()
    }

    override fun onFinishInput() {
        val finalized = finishOwnedHostComposition()
        clearInternalBuffer()
        if (!finalized) {
            statusView?.text = "Draft finalization failed; host composition ownership retained."
        }
        sensitiveField = false
        fieldMode = InputFieldPolicy.Mode.SEMANTIC
        activeEditorInfo = null
        super.onFinishInput()
    }

    override fun onUpdateSelection(
        oldSelStart: Int,
        oldSelEnd: Int,
        newSelStart: Int,
        newSelEnd: Int,
        candidatesStart: Int,
        candidatesEnd: Int,
    ) {
        super.onUpdateSelection(
            oldSelStart,
            oldSelEnd,
            newSelStart,
            newSelEnd,
            candidatesStart,
            candidatesEnd,
        )

        // Every report counts, owned or not, to stay in step with our edits.
        val ownEcho = hostEchoes.matches(candidatesStart, candidatesEnd)

        when (
            HostCompositionPolicy.selectionAction(
                mutationInProgress = hostCompositionMutationInProgress,
                ownsCurrentComposition = ownsCurrentHostComposition(),
                sensitiveField = sensitiveField,
                hasDraft = buffer.isNotEmpty(),
                ownEcho = ownEcho,
                candidatesStart = candidatesStart,
                candidatesEnd = candidatesEnd,
                newSelectionStart = newSelStart,
                newSelectionEnd = newSelEnd,
            )
        ) {
            HostCompositionPolicy.SelectionAction.IGNORE -> Unit
            HostCompositionPolicy.SelectionAction.HOST_FINALIZED -> {
                // A no-op if the host really finalized; otherwise the next letter must not
                // replace a region the host is still composing.
                if (!finishOwnedHostComposition()) resetHostCompositionTracking()
                clearInternalBuffer()
                statusView?.text = "Draft finalized by the app."
            }
            HostCompositionPolicy.SelectionAction.FINALIZE_AFTER_CURSOR_MOVE -> {
                if (finishOwnedHostComposition()) {
                    clearInternalBuffer()
                    statusView?.text = "Draft finalized after cursor move."
                } else {
                    statusView?.text = "Could not finalize draft after cursor move."
                }
            }
        }
    }

    override fun onEvaluateFullscreenMode(): Boolean = false

    override fun onDestroy() {
        autoRenderJob?.cancel()
        renderJob?.cancel()
        semanticRuntime?.close()
        semanticRuntime = null
        scope.cancel()
        super.onDestroy()
    }

    private fun handleRenderPreferencesChanged() {
        autoRenderSuppressedSource = null
        invalidateRenderedPreview()
        if (buffer.isNotEmpty()) {
            syncHostComposition(buffer.toString())
        }
        refreshViews()
        scheduleAutoRender()
    }

    private fun toolbar(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL

        modeButton = Button(context).also { button ->
            button.isAllCaps = false
            button.fitShortRow()
            button.setOnClickListener { cycleRegister() }
            addView(button, weighted())
        }

        addView(Button(context).apply {
            text = "Render"
            isAllCaps = false
            fitShortRow()
            setOnClickListener { renderBuffer() }
        }, weighted())

        revertButton = Button(context).also { button ->
            button.text = "Revert"
            button.isAllCaps = false
            button.fitShortRow()
            button.setOnClickListener { revertPreview() }
            addView(button, weighted())
        }

        addView(Button(context).apply {
            text = "Commit"
            isAllCaps = false
            fitShortRow()
            setOnClickListener { commitBuffer() }
        }, weighted())
    }

    private fun rebuildCharacterRows() {
        val container = keysContainer ?: return
        container.removeAllViews()

        PrototypeKeyboardLayout.layoutFor(
            preset = appearancePreferences.preset,
            page = characterPage,
            uppercase = uppercase,
            numberRow = appearancePreferences.numberRow && !compact,
        ).rows.forEach { row ->
            container.addView(keyRow(row), matchWidth())
        }
        themePainter.paint(container, activePalette)
        applyKeyTypography(container)

        refreshPageButtons()
    }

    private fun keyRow(keys: String): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        keys.forEach { key ->
            addView(keyButton(key.toString()) { append(key.toString()) }, weighted(keyHeight()))
        }
    }

    private fun bottomRow(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        layoutDirection = View.LAYOUT_DIRECTION_LTR

        addView(keyButton("🌐") { switchToNextInputMethod(false) }, weighted(barHeight()))

        pageButton = keyButton("123") { toggleCharacterPage() }.also { button ->
            addView(button, weighted(barHeight()))
        }

        shiftButton = keyButton("⇧") { toggleShift() }.also { button ->
            addView(button, weighted(barHeight()))
        }

        addView(keyButton(",") { append(",") }, weighted(barHeight()))
        addView(keyButton("space") { append(" ") }, weighted(barHeight(), 3f))
        addView(keyButton(".") { append(".") }, weighted(barHeight()))
        addView(keyButton("⌫") { backspace() }, weighted(barHeight()))

        enterButton = keyButton("↵") { handleEnter() }.also { button ->
            addView(button, weighted(barHeight()))
        }

    }

    private fun usesImportedFont(preferences: KeyboardAppearancePreferences): Boolean =
        preferences.geometry.keyFont == KeyboardFont.IMPORTED || preferences.geometry.previewFont == KeyboardFont.IMPORTED

    private fun font(value: KeyboardFont): Typeface? = when (value) {
        KeyboardFont.SYSTEM -> null
        KeyboardFont.SANS -> Typeface.SANS_SERIF
        KeyboardFont.SERIF -> Typeface.SERIF
        KeyboardFont.MONOSPACE -> Typeface.MONOSPACE
        KeyboardFont.IMPORTED -> importedTypeface ?: Typeface.DEFAULT
    }

    private fun applyKeyTypography(view: View) {
        if (view is Button) {
            applyFont(view, appearancePreferences.geometry.keyFont, appearancePreferences.geometry.keyWeight)
            val size = appearancePreferences.geometry.labelSize
            if (size != 0) {
                val maxSize = if (compact) size.coerceAtMost(COMPACT_LABEL_MAX_SP) else size
                view.setAutoSizeTextTypeUniformWithConfiguration(MIN_AUTO_SIZE_SP, maxSize, 1, TypedValue.COMPLEX_UNIT_SP)
            } else if (compact) {
                // Keep system text size as the upper bound; fit short keys when necessary.
                val minPx = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, MIN_AUTO_SIZE_SP.toFloat(), resources.displayMetrics).toInt()
                val maxPx = view.textSize.toInt()
                if (maxPx > minPx && minPx > 0) {
                    view.setAutoSizeTextTypeUniformWithConfiguration(minPx, maxPx, 1, TypedValue.COMPLEX_UNIT_PX)
                }
            }
        }
        if (view is LinearLayout) {
            for (index in 0 until view.childCount) applyKeyTypography(view.getChildAt(index))
        }
    }

    private fun applyFont(view: TextView, family: KeyboardFont, weight: KeyboardFontWeight) {
        val selected = font(family)
        when (weight) {
            KeyboardFontWeight.DEFAULT -> selected?.let { view.typeface = it }
            KeyboardFontWeight.REGULAR -> view.setTypeface(selected ?: Typeface.DEFAULT, Typeface.NORMAL)
            KeyboardFontWeight.BOLD -> view.setTypeface(selected ?: Typeface.DEFAULT, Typeface.BOLD)
        }
    }

    private fun loadImportedTypeface(revision: Long) {
        fontLoadJob = scope.launch {
            val loaded = withContext(Dispatchers.IO) { importedFont.load() }
            if (importedFontRevision != revision || importedFont.revision() != revision) return@launch
            importedTypeface = loaded
            if (loaded == null) {
                android.util.Log.w("Klawa", "Imported font unavailable; using system font")
                return@launch
            }
            val geometry = appearancePreferences.geometry
            if (geometry.keyFont == KeyboardFont.IMPORTED) {
                fun applyKeys(view: View) {
                    if (view is Button) applyFont(view, geometry.keyFont, geometry.keyWeight)
                    if (view is LinearLayout) {
                        for (index in 0 until view.childCount) applyKeys(view.getChildAt(index))
                    }
                }
                keyboardRoot?.let(::applyKeys)
            }
            if (geometry.previewFont == KeyboardFont.IMPORTED) {
                listOfNotNull(rawView, previewView).forEach {
                    applyFont(it, geometry.previewFont, geometry.previewWeight)
                }
            }
        }
    }

    private fun refreshTypography() {
        keyboardRoot?.let(::applyKeyTypography)
        val geometry = appearancePreferences.geometry
        listOfNotNull(rawView, previewView).forEach { view ->
            applyFont(view, geometry.previewFont, geometry.previewWeight)
        }
        if (geometry.previewSize != 0) {
            val size = if (compact) geometry.previewSize.coerceAtMost(KeyboardGeometry.COMPACT_PREVIEW_MAX_SP)
                else geometry.previewSize
            listOfNotNull(rawView, previewView).forEach { it.textSize = size.toFloat() }
        }
    }

    private fun keyButton(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        minWidth = 0
        setPadding(0, 0, 0, 0)
        setOnClickListener { action() }
    }

    private fun toggleCharacterPage() {
        characterPage = when (characterPage) {
            CharacterPage.LETTERS -> CharacterPage.NUMBERS
            CharacterPage.NUMBERS, CharacterPage.SYMBOLS -> CharacterPage.LETTERS
        }
        if (characterPage != CharacterPage.LETTERS) uppercase = false
        rebuildCharacterRows()
    }

    private fun toggleShift() {
        when (characterPage) {
            CharacterPage.LETTERS -> uppercase = !uppercase
            CharacterPage.NUMBERS -> characterPage = CharacterPage.SYMBOLS
            CharacterPage.SYMBOLS -> characterPage = CharacterPage.NUMBERS
        }
        rebuildCharacterRows()
    }

    private fun refreshPageButtons() {
        pageButton?.text = if (characterPage == CharacterPage.LETTERS) "123" else "ABC"
        shiftButton?.isEnabled = true
        shiftButton?.text = when (characterPage) {
            CharacterPage.LETTERS -> if (uppercase) "⇧ ON" else "⇧"
            CharacterPage.NUMBERS -> "#+="
            CharacterPage.SYMBOLS -> "123"
        }
    }

    private fun append(text: String) {
        if (sensitiveField) {
            if (currentInputConnection?.commitText(text, 1) == true) hostEchoes.expect(0)
            return
        }

        autoRenderSuppressedSource = null
        buffer.append(text)
        invalidateRenderedPreview()
        syncHostComposition(buffer.toString())
        refreshViews()
        scheduleAutoRender()
    }

    private fun backspace() {
        if (sensitiveField || buffer.isEmpty()) {
            deleteHostSelectionOrPreviousCodePoint()
            return
        }

        autoRenderSuppressedSource = null
        buffer.deleteCharAt(buffer.lastIndex)
        invalidateRenderedPreview()
        syncHostComposition(buffer.toString())
        refreshViews()
        scheduleAutoRender()
    }

    private fun deleteHostSelectionOrPreviousCodePoint() {
        val connection = currentInputConnection ?: return
        val selected = connection.getSelectedText(0)

        val deleted = if (selected != null && selected.isNotEmpty()) {
            connection.commitText("", 1)
        } else {
            connection.deleteSurroundingTextInCodePoints(1, 0)
        }
        if (deleted) hostEchoes.expect(0)
    }

    private fun handleEnter() {
        val action = editorAction(activeEditorInfo)
        if (action != null) {
            if (!commitBuffer()) return

            val connection = currentInputConnection ?: return
            if (connection.performEditorAction(action)) return

            connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
            connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
            return
        }

        if (supportsMultiline(activeEditorInfo)) {
            append("\n")
            return
        }

        if (!commitBuffer()) return

        val connection = currentInputConnection ?: return
        connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
        connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
    }

    private fun scheduleAutoRender() {
        autoRenderJob?.cancel()
        autoRenderJob = null

        if (sensitiveField) return
        if (register == Register.RAW) {
            clearTransientRenderStatus()
            return
        }

        val raw = buffer.toString()
        if (raw.isBlank() || raw == autoRenderSuppressedSource) {
            clearTransientRenderStatus()
            return
        }

        val generation = renderGeneration
        statusView?.text = STATUS_PREVIEW_PENDING
        autoRenderJob = scope.launch {
            delay(AUTO_RENDER_DEBOUNCE_MS)
            if (
                generation != renderGeneration ||
                sensitiveField ||
                raw != buffer.toString() ||
                raw == autoRenderSuppressedSource ||
                register == Register.RAW
            ) {
                return@launch
            }

            renderBuffer(fromAutoPreview = true)
        }
    }

    private fun renderBuffer(fromAutoPreview: Boolean = false) {
        if (!fromAutoPreview) {
            autoRenderSuppressedSource = null
            autoRenderJob?.cancel()
            autoRenderJob = null
        }

        if (sensitiveField) {
            statusView?.text = "Semantic rendering is disabled for sensitive fields."
            return
        }

        val raw = buffer.toString()
        if (raw.isBlank()) return

        val runtime = semanticRuntime
        if (runtime == null) {
            statusView?.text = "Semantic runtime unavailable."
            return
        }

        renderJob?.cancel()
        val requestedRegister = register
        val generation = ++renderGeneration
        statusView?.text = STATUS_RENDERING

        renderJob = scope.launch {
            try {
                val result = runtime.render(
                    RenderRequest(
                        rawIntent = raw,
                        register = requestedRegister,
                        locks = ConservativeLockDetector.detect(raw),
                    ),
                    allowRemote = fieldMode != InputFieldPolicy.Mode.LOCAL_ONLY,
                )

                if (
                    generation != renderGeneration ||
                    raw != buffer.toString() ||
                    requestedRegister != register
                ) {
                    return@launch
                }

                renderedSource = raw
                renderedText = result.text
                renderedCanCommit = result.canCommit
                previewView?.text = "preview: ${result.text}"

                val hostText = if (result.canCommit && requestedRegister != Register.RAW) {
                    result.text
                } else {
                    raw
                }
                val hostMirrored = syncHostComposition(hostText)

                statusView?.text = when {
                    !result.canCommit -> {
                        val locked = result.violatedLocks.joinToString { it.value }
                        "Commit blocked: protected value changed ($locked)."
                    }
                    !hostMirrored -> "Preview ready; host composing text is unavailable."
                    result.warnings.isNotEmpty() -> result.warnings.joinToString(" · ")
                    else -> "Ready to commit."
                }
                refreshViews()
            } catch (error: CancellationException) {
                throw error
            } catch (error: SemanticRenderException) {
                if (generation == renderGeneration) {
                    statusView?.text = "Render failed: ${error.message ?: "renderer error"}"
                }
            }
        }
    }

    private fun revertPreview() {
        if (sensitiveField) return

        val raw = buffer.toString()
        val hasCurrentPreview = renderedSource == raw && renderedText.isNotBlank()
        if (!hasCurrentPreview) {
            statusView?.text = "No current preview to revert."
            return
        }

        if (
            hostCompositionOwned &&
            hostCompositionText != raw &&
            !restoreOwnedHostComposition(raw)
        ) {
            statusView?.text = "Could not restore the raw host composition; preview kept."
            return
        }

        autoRenderSuppressedSource = raw
        invalidateRenderedPreview()
        refreshViews()
        statusView?.text = "Reverted to raw draft. Edit it or press Render to regenerate."
    }

    private fun commitBuffer(): Boolean {
        if (sensitiveField) return true

        val raw = buffer.toString()
        if (raw.isEmpty()) return true

        if (raw.isBlank()) {
            return commitOutput(raw)
        }

        val hasCurrentPreview = renderedSource == raw && renderedText.isNotBlank()
        if (register != Register.RAW && !hasCurrentPreview) {
            if (raw == autoRenderSuppressedSource) {
                statusView?.text = "Preview reverted. Press Render, edit the draft, or switch to Raw."
                return false
            }
            if (autoRenderJob?.isActive != true && renderJob?.isActive != true) {
                scheduleAutoRender()
            }
            statusView?.text = "Preview is not ready yet. Wait, press Render, or switch to Raw."
            return false
        }

        if (hasCurrentPreview && !renderedCanCommit) {
            statusView?.text = "Commit blocked until protected values are preserved."
            return false
        }

        val output = if (register == Register.RAW) raw else renderedText
        return commitOutput(output)
    }

    private fun commitOutput(output: String): Boolean {
        val connection = currentInputConnection
        if (connection == null) {
            statusView?.text = STATUS_COMMIT_FAILED
            return false
        }

        if (ownsCurrentHostComposition(connection)) {
            if (hostCompositionText != output && !syncHostComposition(output)) {
                statusView?.text = STATUS_COMMIT_FAILED
                return false
            }

            if (!finishOwnedHostComposition()) {
                statusView?.text = STATUS_COMMIT_FAILED
                return false
            }
        } else if (connection.commitText(output, 1)) {
            hostEchoes.expect(0)
        } else {
            statusView?.text = STATUS_COMMIT_FAILED
            return false
        }

        clearInternalBuffer()
        statusView?.text = "Committed."
        return true
    }

    private fun restoreOwnedHostComposition(text: String): Boolean {
        if (!hostCompositionOwned) return true

        val connection = hostCompositionConnection ?: return false
        hostCompositionMutationInProgress = true
        return try {
            val updated = connection.setComposingText(text, 1)
            if (updated) {
                hostEchoes.expect(text.length)
                if (text.isEmpty()) {
                    resetHostCompositionTracking()
                } else {
                    hostCompositionText = text
                }
            }
            updated
        } finally {
            hostCompositionMutationInProgress = false
        }
    }

    private fun syncHostComposition(text: String): Boolean {
        if (sensitiveField) return false

        val connection = currentInputConnection ?: return false
        if (
            hostCompositionOwned &&
            hostCompositionConnection !== connection &&
            !finishOwnedHostComposition()
        ) {
            return false
        }

        hostCompositionMutationInProgress = true
        return try {
            val updated = connection.setComposingText(text, 1)
            if (updated) {
                hostEchoes.expect(text.length)
                if (text.isEmpty()) {
                    resetHostCompositionTracking()
                } else {
                    hostCompositionOwned = true
                    hostCompositionConnection = connection
                    hostCompositionText = text
                }
            }
            updated
        } finally {
            hostCompositionMutationInProgress = false
        }
    }

    private fun ownsCurrentHostComposition(
        connection: InputConnection? = currentInputConnection,
    ): Boolean =
        hostCompositionOwned && hostCompositionConnection != null && hostCompositionConnection === connection

    private fun finishOwnedHostComposition(): Boolean {
        if (!hostCompositionOwned) return true

        val connection = hostCompositionConnection ?: return false
        hostCompositionMutationInProgress = true
        return try {
            val finished = connection.finishComposingText()
            if (finished) {
                hostEchoes.expect(0)
                resetHostCompositionTracking()
            }
            finished
        } finally {
            hostCompositionMutationInProgress = false
        }
    }

    private fun resetHostCompositionTracking() {
        hostCompositionOwned = false
        hostCompositionConnection = null
        hostCompositionText = ""
    }

    private fun cycleRegister() {
        autoRenderSuppressedSource = null
        register = when (register) {
            Register.RAW -> Register.NATURAL
            Register.NATURAL -> Register.CIVILIZED
            Register.CIVILIZED -> Register.RAW
        }
        invalidateRenderedPreview()
        if (buffer.isNotEmpty()) {
            syncHostComposition(buffer.toString())
        }
        refreshViews()
        scheduleAutoRender()
    }

    private fun invalidateRenderedPreview() {
        autoRenderJob?.cancel()
        autoRenderJob = null
        renderJob?.cancel()
        renderJob = null
        renderGeneration += 1
        renderedSource = ""
        renderedText = ""
        renderedCanCommit = true
    }

    private fun clearTransientRenderStatus() {
        val status = statusView?.text?.toString() ?: return
        if (status == STATUS_PREVIEW_PENDING || status == STATUS_RENDERING) {
            statusView?.text = ""
        }
    }

    private fun clearInternalBuffer() {
        buffer.clear()
        autoRenderSuppressedSource = null
        invalidateRenderedPreview()
        refreshViews()
    }

    private fun refreshViews() {
        rawView?.text = if (buffer.isEmpty()) "intent: …" else "intent: $buffer"
        previewView?.text = if (renderedText.isEmpty()) "preview: …" else "preview: $renderedText"
        modeButton?.text = register.name.lowercase().replaceFirstChar { it.titlecase() }
        revertButton?.isEnabled =
            !sensitiveField && renderedSource == buffer.toString() && renderedText.isNotBlank()
        refreshPageButtons()
        enterButton?.text = enterLabel(activeEditorInfo)
        refreshEngineView()

        if (!sensitiveField && statusView?.text?.startsWith("Sensitive field") == true) {
            statusView?.text = ""
        }
    }

    private fun refreshEngineView() {
        engineView?.text = when (val state = semanticState) {
            LocalSemanticRuntimeState.Mechanical -> "engine: Mechanical"
            is LocalSemanticRuntimeState.Loading -> "engine: Loading ${compactName(state.displayName)}…"
            is LocalSemanticRuntimeState.Ready -> "engine: Local · ${compactName(state.displayName)}"
            is LocalSemanticRuntimeState.Failed -> "engine: Mechanical · ${state.message}"
        }
        // This is the only place a model load failure is explained, so a short keyboard keeps it.
        val hidden = compact && semanticState !is LocalSemanticRuntimeState.Failed
        engineView?.visibility = if (hidden) View.GONE else View.VISIBLE
    }

    private fun compactName(name: String): String =
        if (name.length <= 42) name else "${name.take(39)}…"

    private fun supportsMultiline(info: EditorInfo?): Boolean {
        val inputType = info?.inputType ?: return false
        if (inputType and InputType.TYPE_MASK_CLASS != InputType.TYPE_CLASS_TEXT) return false

        val multilineFlags = InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_IME_MULTI_LINE
        return inputType and multilineFlags != 0
    }

    private fun editorAction(info: EditorInfo?): Int? {
        info ?: return null
        if (info.imeOptions and EditorInfo.IME_FLAG_NO_ENTER_ACTION != 0) return null

        return when (val action = info.imeOptions and EditorInfo.IME_MASK_ACTION) {
            EditorInfo.IME_ACTION_GO,
            EditorInfo.IME_ACTION_SEARCH,
            EditorInfo.IME_ACTION_SEND,
            EditorInfo.IME_ACTION_NEXT,
            EditorInfo.IME_ACTION_DONE,
            EditorInfo.IME_ACTION_PREVIOUS,
            -> action
            else -> null
        }
    }

    private fun enterLabel(info: EditorInfo?): String = when (editorAction(info)) {
        EditorInfo.IME_ACTION_GO -> "Go"
        EditorInfo.IME_ACTION_SEARCH -> "Search"
        EditorInfo.IME_ACTION_SEND -> "Send"
        EditorInfo.IME_ACTION_NEXT -> "Next"
        EditorInfo.IME_ACTION_DONE -> "Done"
        EditorInfo.IME_ACTION_PREVIOUS -> "Prev"
        else -> "↵"
    }

    private fun matchWidth() = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    )

    private fun weighted(height: Int = barHeight(), weight: Float = 1f) = LinearLayout.LayoutParams(
        0,
        height,
        weight,
    ).apply {
        val gap = if (compact) 0 else dp(appearancePreferences.geometry.gap)
        val leading = gap / 2
        val trailing = gap - leading
        setMargins(leading, leading, trailing, trailing)
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    private companion object {
        const val AUTO_RENDER_DEBOUNCE_MS = 450L
        const val ROW_FITS_FONT_SCALE = 1.3f
        const val COMPACT_LABEL_MAX_SP = 16
        const val MIN_AUTO_SIZE_SP = 10
        const val STATUS_PREVIEW_PENDING = "Preview updates after a short pause…"
        const val STATUS_RENDERING = "Rendering…"
        const val STATUS_COMMIT_FAILED = "Commit failed. Draft preserved."
    }
}
