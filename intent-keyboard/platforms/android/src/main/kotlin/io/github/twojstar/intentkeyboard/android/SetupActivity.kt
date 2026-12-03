package io.github.twojstar.intentkeyboard.android

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.text.format.Formatter
import android.util.Log
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowInsetsController
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import io.github.twojstar.intentkeyboard.KeyboardLayoutPreset
import io.github.twojstar.intentkeyboard.RecipientProfile
import io.github.twojstar.intentkeyboard.Tone
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@Suppress("DEPRECATION")
class SetupActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val modelStore by lazy(LazyThreadSafetyMode.NONE) {
        LocalModelStore(applicationContext)
    }
    private val renderPreferenceStore by lazy(LazyThreadSafetyMode.NONE) {
        RenderPreferenceStore(applicationContext)
    }
    private val appearancePreferenceStore by lazy(LazyThreadSafetyMode.NONE) {
        KeyboardAppearancePreferenceStore(applicationContext)
    }
    private val remoteProviderStore by lazy(LazyThreadSafetyMode.NONE) {
        RemoteProviderStore(applicationContext)
    }
    private val managedInstallCoordinator by lazy(LazyThreadSafetyMode.NONE) {
        ManagedModelInstallCoordinator.get(applicationContext)
    }

    private val managedStateListener: (ManagedModelInstallState) -> Unit = { state ->
        renderManagedInstallState(state)
    }

    private var manualModelOperationInProgress = false
    private var modelStatusView: TextView? = null
    private var installRecommendedModelButton: Button? = null
    private var importModelButton: Button? = null
    private var clearModelButton: Button? = null
    private var localPerformanceView: TextView? = null
    private var layoutPresetButton: Button? = null
    private var numberRowButton: Button? = null
    private var themeButton: Button? = null
    private var toneButton: Button? = null
    private var recipientProfileButton: Button? = null
    private var sourceLanguageButton: Button? = null
    private var targetLanguageButton: Button? = null
    private var swapLanguagesButton: Button? = null
    private var remoteEnabledCheckBox: CheckBox? = null
    private var remoteBaseUrlInput: EditText? = null
    private var remoteModelInput: EditText? = null
    private var remoteTokenInput: EditText? = null
    private var remoteStatusView: TextView? = null
    private var shownRemoteSettings: RemoteProviderSettings? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val recommended = ManagedModelCatalog.recommended
        val recommendedSize = Formatter.formatFileSize(this, recommended.sizeBytes)

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(32), dp(24), dp(32))

            addView(TextView(context).apply {
                text = getString(R.string.setup_title)
                textSize = 24f
            })

            addView(TextView(context).apply {
                text = getString(R.string.setup_body)
                textSize = 16f
                setPadding(0, dp(16), 0, dp(24))
            })

            addView(TextView(context).apply {
                text = getString(R.string.local_model_title)
                textSize = 18f
            }, matchWidth())

            modelStatusView = TextView(context).also { view ->
                view.textSize = 14f
                view.setPadding(0, dp(8), 0, dp(12))
                addView(view, matchWidth())
            }

            addView(TextView(context).apply {
                text = getString(R.string.recommended_model_summary, recommendedSize)
                textSize = 14f
                setPadding(0, 0, 0, dp(8))
            }, matchWidth())

            installRecommendedModelButton = Button(context).also { button ->
                button.isAllCaps = false
                button.setOnClickListener { toggleManagedModelInstall() }
                addView(button, matchWidth())
            }

            addView(Button(context).apply {
                text = getString(R.string.model_source_license)
                isAllCaps = false
                setOnClickListener { openManagedModelSource() }
            }, matchWidth())

            importModelButton = Button(context).also { button ->
                button.text = getString(R.string.import_local_model)
                button.isAllCaps = false
                button.setOnClickListener { openModelPicker() }
                addView(button, matchWidth())
            }

            clearModelButton = Button(context).also { button ->
                button.text = getString(R.string.clear_local_model)
                button.isAllCaps = false
                button.setOnClickListener { clearLocalModel() }
                addView(button, matchWidth())
            }

            addKeyboardLayoutSettings()
            addKeyboardThemeSettings()
            addKeyboardGeometrySettings()
            addLocalRuntimeDiagnostics()
            addSemanticOutputSettings()
            addRemoteProviderSettings()

            addView(TextView(context).apply {
                text = getString(R.string.keyboard_setup_title)
                textSize = 18f
                setPadding(0, dp(24), 0, dp(8))
            }, matchWidth())

            addView(Button(context).apply {
                text = getString(R.string.open_keyboard_settings)
                setOnClickListener {
                    startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                }
            }, matchWidth())

            addView(Button(context).apply {
                text = getString(R.string.choose_keyboard)
                setOnClickListener {
                    val manager = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                    manager.showInputMethodPicker()
                }
            }, matchWidth())
        }

        val root = ScrollView(this).apply {
            isFillViewport = true
            addView(
                content,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ),
            )
        }

        // Pad a wrapper, not the ScrollView: shrinking the ScrollView keeps the focused field
        // above the keyboard.
        val screen = FrameLayout(this).apply {
            addView(
                root,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
            padForSystemBars(includeTop = true, includeIme = true)
        }

        setContentView(
            screen,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )

        // Edge to edge, both system bars sit on this light window and the theme leaves their
        // icons white.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            val lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(lightBars, lightBars)
        }

        refreshModelStatus()
        updateModelControls()
        refreshLocalPerformanceMetrics()
        refreshRenderSettings()
        refreshKeyboardLayoutSettings()
        refreshKeyboardThemeSettings()
        refreshRemoteProviderSettings()
    }

    private fun LinearLayout.addKeyboardLayoutSettings() {
        addView(TextView(context).apply {
            text = getString(R.string.keyboard_layout_title)
            textSize = 18f
            setPadding(0, dp(24), 0, dp(8))
        }, matchWidth())

        addView(TextView(context).apply {
            text = getString(R.string.keyboard_layout_summary)
            textSize = 14f
        }, matchWidth())

        layoutPresetButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener {
                val presets = KeyboardLayoutPreset.entries
                AlertDialog.Builder(this@SetupActivity)
                    .setTitle(R.string.keyboard_layout_title)
                    .setSingleChoiceItems(
                        presets.map { getString(layoutLabel(it)) }.toTypedArray(),
                        appearancePreferenceStore.current().preset.ordinal,
                    ) { dialog, index ->
                        appearancePreferenceStore.setPreset(presets[index])
                        refreshKeyboardLayoutSettings()
                        dialog.dismiss()
                    }
                    .setNegativeButton(android.R.string.cancel, null)
                    .show()
            }
            addView(button, matchWidth())
        }

        numberRowButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener {
                appearancePreferenceStore.setNumberRow(!appearancePreferenceStore.current().numberRow)
                refreshKeyboardLayoutSettings()
            }
            addView(button, matchWidth())
        }
    }

    private fun refreshKeyboardLayoutSettings() {
        val preferences = appearancePreferenceStore.current()
        layoutPresetButton?.text = getString(R.string.keyboard_layout_selected, getString(layoutLabel(preferences.preset)))
        numberRowButton?.text = getString(
            if (preferences.numberRow) R.string.keyboard_number_row_on else R.string.keyboard_number_row_off,
        )
    }

    private fun layoutLabel(preset: KeyboardLayoutPreset): Int = when (preset) {
        KeyboardLayoutPreset.POLISH_QWERTY -> R.string.keyboard_layout_polish
        KeyboardLayoutPreset.ENGLISH_QWERTY -> R.string.keyboard_layout_english
        KeyboardLayoutPreset.QWERTZ -> R.string.keyboard_layout_qwertz
        KeyboardLayoutPreset.AZERTY -> R.string.keyboard_layout_azerty
    }

    private fun LinearLayout.addKeyboardThemeSettings() {
        addView(TextView(context).apply {
            text = getString(R.string.keyboard_theme_title)
            textSize = 18f
            setPadding(0, dp(24), 0, dp(8))
        }, matchWidth())
        themeButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener {
                val presets = KeyboardThemePreset.entries
                AlertDialog.Builder(this@SetupActivity)
                    .setTitle(R.string.keyboard_theme_title)
                    .setSingleChoiceItems(
                        presets.map { getString(themeLabel(it)) }.toTypedArray(),
                        appearancePreferenceStore.current().theme.ordinal,
                    ) { dialog, index ->
                        appearancePreferenceStore.setTheme(presets[index])
                        refreshKeyboardThemeSettings()
                        dialog.dismiss()
                    }
                    .setNegativeButton(android.R.string.cancel, null)
                    .show()
            }
            addView(button, matchWidth())
        }
        Button(context).also { button ->
            button.text = getString(R.string.keyboard_theme_edit)
            button.isAllCaps = false
            button.setOnClickListener { editCustomColors() }
            addView(button, matchWidth())
        }
        addView(TextView(context).apply {
            text = getString(R.string.keyboard_theme_summary)
            textSize = 14f
        }, matchWidth())
    }

    private fun refreshKeyboardThemeSettings() {
        val preferences = appearancePreferenceStore.current()
        themeButton?.text = getString(R.string.keyboard_theme_selected, getString(themeLabel(preferences.theme)))
    }

    private fun themeLabel(preset: KeyboardThemePreset): Int = when (preset) {
        KeyboardThemePreset.CLASSIC -> R.string.keyboard_theme_classic
        KeyboardThemePreset.LIGHT -> R.string.keyboard_theme_light
        KeyboardThemePreset.DARK -> R.string.keyboard_theme_dark
        KeyboardThemePreset.AMOLED -> R.string.keyboard_theme_amoled
        KeyboardThemePreset.MATERIAL_YOU -> R.string.keyboard_theme_material_you
        KeyboardThemePreset.CUSTOM -> R.string.keyboard_theme_custom
    }

    private fun editCustomColors() {
        val palette = appearancePreferenceStore.current().customPalette
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), dp(8))
        }
        fun field(label: Int, color: Int): EditText {
            content.addView(TextView(this).apply { text = getString(label) })
            return EditText(this).apply {
                hint = getString(label)
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
                isSingleLine = true
                setText(KeyboardPalette.formatColor(color))
                content.addView(this, matchWidth())
            }
        }
        val background = field(R.string.keyboard_theme_background, palette.background)
        val key = field(R.string.keyboard_theme_key, palette.key)
        val action = field(R.string.keyboard_theme_action, palette.action)
        val dialog = AlertDialog.Builder(this)
            .setTitle(R.string.keyboard_theme_edit)
            .setView(ScrollView(this).apply { addView(content) })
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.keyboard_theme_save, null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val colors = listOf(background, key, action).map { input ->
                    KeyboardPalette.parseColor(input.text.toString()).also {
                        input.error = if (it == null) getString(R.string.keyboard_theme_invalid) else null
                    }
                }
                val backgroundColor = colors[0] ?: return@setOnClickListener
                val keyColor = colors[1] ?: return@setOnClickListener
                val actionColor = colors[2] ?: return@setOnClickListener
                appearancePreferenceStore.setCustomPalette(KeyboardPalette(backgroundColor, keyColor, actionColor))
                refreshKeyboardThemeSettings()
                dialog.dismiss()
            }
        }
        dialog.show()
    }

    private val importedFont by lazy { ImportedKeyboardFont(applicationContext) }
    private var fontImportInProgress = false
    private var fontImportButton: Button? = null

    private fun LinearLayout.addKeyboardGeometrySettings() {
        addView(Button(context).apply {
            text = getString(R.string.keyboard_geometry_title)
            isAllCaps = false
            setOnClickListener { editKeyboardGeometry() }
        }, matchWidth())
        fontImportButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener {
                startActivityForResult(
                    Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    },
                    REQUEST_KEYBOARD_FONT,
                )
            }
            addView(button, matchWidth())
        }
        refreshFontImportButton()
    }

    private fun refreshFontImportButton() {
        fontImportButton?.isEnabled = !fontImportInProgress
        fontImportButton?.text = getString(
            if (fontImportInProgress) R.string.keyboard_font_importing
            else if (importedFont.exists()) R.string.keyboard_font_replace
            else R.string.keyboard_font_import,
        )
    }

    private fun importKeyboardFont(uri: Uri) {
        if (fontImportInProgress) return
        fontImportInProgress = true
        refreshFontImportButton()
        scope.launch {
            try {
                importedFont.import(uri)
                android.widget.Toast.makeText(this@SetupActivity, R.string.keyboard_font_imported, android.widget.Toast.LENGTH_LONG).show()
            } catch (error: IOException) {
                showFontImportFailure(error)
            } catch (error: IllegalArgumentException) {
                showFontImportFailure(error)
            } catch (error: SecurityException) {
                showFontImportFailure(error)
            } finally {
                fontImportInProgress = false
                refreshFontImportButton()
            }
        }
    }

    private fun showFontImportFailure(error: Exception) {
        Log.w(TAG, "Font import failed: ${error.javaClass.simpleName}")
        android.widget.Toast.makeText(this, R.string.keyboard_font_failed, android.widget.Toast.LENGTH_LONG).show()
    }

    private fun editKeyboardGeometry() {
        val current = appearancePreferenceStore.current().geometry
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), dp(8))
        }
        fun choice(label: Int, options: List<String>, index: Int): android.widget.Spinner {
            val spinner = android.widget.Spinner(this)
            spinner.id = android.view.View.generateViewId()
            content.addView(TextView(this).apply {
                text = getString(label)
                labelFor = spinner.id
            }, matchWidth())
            spinner.adapter = android.widget.ArrayAdapter(
                this, android.R.layout.simple_spinner_dropdown_item, options,
            )
            spinner.setSelection(index.coerceAtLeast(0))
            content.addView(spinner, matchWidth())
            return spinner
        }
        val heights = KeyboardGeometry.HEIGHT_RANGE.toList()
        val gaps = KeyboardGeometry.GAP_RANGE.toList()
        val sizes = listOf(0) + KeyboardGeometry.LABEL_RANGE.toList()
        val hasFont = importedFont.exists()
        val importedSelected = current.keyFont == KeyboardFont.IMPORTED || current.previewFont == KeyboardFont.IMPORTED
        val fonts = KeyboardFont.entries.filter { it != KeyboardFont.IMPORTED || hasFont || importedSelected }
        val fontNames = fonts.map {
            getString(if (it == KeyboardFont.IMPORTED && !hasFont) R.string.keyboard_font_missing else fontLabel(it))
        }
        val height = choice(R.string.keyboard_geometry_height, heights.map { "$it dp" }, heights.indexOf(current.rowHeight))
        val gap = choice(R.string.keyboard_geometry_gap, gaps.map { "$it dp" }, gaps.indexOf(current.gap))
        val size = choice(R.string.keyboard_geometry_size, sizes.map {
            if (it == 0) getString(R.string.keyboard_font_system) else "$it sp"
        }, sizes.indexOf(current.labelSize))
        val keys = choice(R.string.keyboard_geometry_key_font, fontNames, fonts.indexOf(current.keyFont))
        val preview = choice(R.string.keyboard_geometry_preview_font, fontNames, fonts.indexOf(current.previewFont))
        val weights = KeyboardFontWeight.entries
        val weightNames = weights.map { weight ->
            getString(when (weight) {
                KeyboardFontWeight.DEFAULT -> R.string.keyboard_font_system
                KeyboardFontWeight.REGULAR -> R.string.keyboard_font_regular
                KeyboardFontWeight.BOLD -> R.string.keyboard_font_bold
            })
        }
        val keyWeight = choice(R.string.keyboard_font_key_weight, weightNames, current.keyWeight.ordinal)
        val previewWeight = choice(R.string.keyboard_font_preview_weight, weightNames, current.previewWeight.ordinal)
        val previewSizes = listOf(0) + KeyboardGeometry.PREVIEW_RANGE.toList()
        val previewSize = choice(R.string.keyboard_font_preview_size, previewSizes.map {
            if (it == 0) getString(R.string.keyboard_font_system) else "$it sp"
        }, previewSizes.indexOf(current.previewSize))
        AlertDialog.Builder(this)
            .setTitle(R.string.keyboard_geometry_title)
            .setView(ScrollView(this).apply { addView(content) })
            .setNeutralButton(R.string.keyboard_geometry_reset) { _, _ ->
                appearancePreferenceStore.setGeometry(KeyboardGeometry())
            }
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(android.R.string.ok) { _, _ ->
                appearancePreferenceStore.setGeometry(
                    KeyboardGeometry(
                        rowHeight = heights[height.selectedItemPosition],
                        gap = gaps[gap.selectedItemPosition],
                        keyFont = fonts[keys.selectedItemPosition],
                        previewFont = fonts[preview.selectedItemPosition],
                        labelSize = sizes[size.selectedItemPosition],
                        keyWeight = weights[keyWeight.selectedItemPosition],
                        previewWeight = weights[previewWeight.selectedItemPosition],
                        previewSize = previewSizes[previewSize.selectedItemPosition],
                    ),
                )
            }
            .show()
    }

    private fun fontLabel(font: KeyboardFont): Int = when (font) {
        KeyboardFont.SYSTEM -> R.string.keyboard_font_system
        KeyboardFont.SANS -> R.string.keyboard_font_sans
        KeyboardFont.SERIF -> R.string.keyboard_font_serif
        KeyboardFont.MONOSPACE -> R.string.keyboard_font_monospace
        KeyboardFont.IMPORTED -> R.string.keyboard_font_imported_choice
    }

    private fun LinearLayout.addLocalRuntimeDiagnostics() {
        addView(TextView(context).apply {
            text = getString(R.string.local_performance_title)
            textSize = 18f
            setPadding(0, dp(24), 0, dp(8))
        }, matchWidth())

        addView(TextView(context).apply {
            text = getString(R.string.local_performance_summary)
            textSize = 14f
            setPadding(0, 0, 0, dp(8))
        }, matchWidth())

        localPerformanceView = TextView(context).also { view ->
            view.textSize = 13f
            view.setPadding(0, 0, 0, dp(8))
            addView(view, matchWidth())
        }

        addView(Button(context).apply {
            text = getString(R.string.local_performance_refresh)
            isAllCaps = false
            setOnClickListener { refreshLocalPerformanceMetrics() }
        }, matchWidth())

        addView(Button(context).apply {
            text = getString(R.string.local_performance_reset)
            isAllCaps = false
            setOnClickListener {
                LocalInferenceMetrics.reset()
                refreshLocalPerformanceMetrics()
            }
        }, matchWidth())
    }

    private fun LinearLayout.addSemanticOutputSettings() {
        addView(TextView(context).apply {
            text = getString(R.string.semantic_output_title)
            textSize = 18f
            setPadding(0, dp(24), 0, dp(8))
        }, matchWidth())

        addView(TextView(context).apply {
            text = getString(R.string.semantic_output_summary)
            textSize = 14f
            setPadding(0, 0, 0, dp(8))
        }, matchWidth())

        toneButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener { cycleTone() }
            addView(button, matchWidth())
        }

        recipientProfileButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener { cycleRecipientProfile() }
            addView(button, matchWidth())
        }

        sourceLanguageButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener { chooseLanguage(source = true) }
            addView(button, matchWidth())
        }

        targetLanguageButton = Button(context).also { button ->
            button.isAllCaps = false
            button.setOnClickListener { chooseLanguage(source = false) }
            addView(button, matchWidth())
        }

        swapLanguagesButton = Button(context).also { button ->
            button.text = getString(R.string.language_swap)
            button.isAllCaps = false
            button.setOnClickListener {
                renderPreferenceStore.swapLanguages()
                refreshRenderSettings()
            }
            addView(button, matchWidth())
        }
    }

    private fun LinearLayout.addRemoteProviderSettings() {
        addView(TextView(context).apply {
            text = getString(R.string.remote_provider_title)
            textSize = 18f
            setPadding(0, dp(24), 0, dp(8))
        }, matchWidth())

        addView(TextView(context).apply {
            text = getString(R.string.remote_provider_summary)
            textSize = 14f
            setPadding(0, 0, 0, dp(8))
        }, matchWidth())

        remoteEnabledCheckBox = CheckBox(context).also { checkBox ->
            checkBox.id = R.id.remote_provider_enabled
            checkBox.text = getString(R.string.remote_provider_enable)
            addView(checkBox, matchWidth())
        }

        remoteBaseUrlInput = EditText(context).also { input ->
            input.id = R.id.remote_provider_base_url
            input.hint = getString(R.string.remote_provider_base_url_hint)
            input.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            input.setSingleLine(true)
            addView(input, matchWidth())
        }

        remoteModelInput = EditText(context).also { input ->
            input.id = R.id.remote_provider_model
            input.hint = getString(R.string.remote_provider_model_hint)
            input.setSingleLine(true)
            addView(input, matchWidth())
        }

        // Deliberately without an id, so an unsaved token never enters the saved instance state.
        remoteTokenInput = EditText(context).also { input ->
            input.hint = getString(R.string.remote_provider_token_hint)
            input.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            input.setSingleLine(true)
            addView(input, matchWidth())
        }

        addView(Button(context).apply {
            text = getString(R.string.remote_provider_save)
            isAllCaps = false
            setOnClickListener { saveRemoteProviderSettings() }
        }, matchWidth())

        addView(Button(context).apply {
            text = getString(R.string.remote_provider_clear_token)
            isAllCaps = false
            setOnClickListener { clearRemoteProviderToken() }
        }, matchWidth())

        remoteStatusView = TextView(context).also { view ->
            view.textSize = 13f
            view.setPadding(0, dp(8), 0, 0)
            addView(view, matchWidth())
        }
    }

    override fun onStart() {
        super.onStart()
        managedInstallCoordinator.addListener(managedStateListener)
    }

    override fun onResume() {
        super.onResume()
        val managedState = managedInstallCoordinator.state
        if (
            !manualModelOperationInProgress &&
            (managedState is ManagedModelInstallState.Idle || managedState is ManagedModelInstallState.Completed)
        ) {
            refreshModelStatus()
            updateModelControls()
        }
        refreshLocalPerformanceMetrics()
        refreshRenderSettings()
        refreshKeyboardLayoutSettings()
        refreshKeyboardThemeSettings()
        refreshFontImportButton()
        // The activity is exported, so a second instance can save while this one is stopped.
        // Reload only then, otherwise unsaved edits stay.
        if (remoteProviderStore.current() != shownRemoteSettings) {
            refreshRemoteProviderSettings()
        }
    }

    override fun onStop() {
        managedInstallCoordinator.removeListener(managedStateListener)
        super.onStop()
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        when (requestCode) {
            REQUEST_LOCAL_MODEL -> data?.data?.let(::importLocalModel)
            REQUEST_KEYBOARD_FONT -> data?.data?.let(::importKeyboardFont)
        }
    }

    private fun toggleManagedModelInstall() {
        when (val state = managedInstallCoordinator.state) {
            is ManagedModelInstallState.Running -> {
                if (state.progress.isCancellable()) {
                    managedInstallCoordinator.cancel()
                }
            }
            else -> if (!isRecommendedModelInstalled()) {
                managedInstallCoordinator.start()
            }
        }
    }

    private fun renderManagedInstallState(state: ManagedModelInstallState) {
        when (state) {
            ManagedModelInstallState.Idle -> refreshModelStatus()
            is ManagedModelInstallState.Running -> showManagedInstallProgress(state.progress)
            is ManagedModelInstallState.Completed -> refreshModelStatus()
            ManagedModelInstallState.Cancelled -> {
                modelStatusView?.text = getString(R.string.model_download_cancelled)
            }
            is ManagedModelInstallState.Failed -> {
                Log.e(TAG, "Managed offline model installation failed", state.cause)
                modelStatusView?.text = state.message.ifBlank {
                    getString(R.string.model_download_failed)
                }
            }
        }
        updateModelControls()
    }

    private fun showManagedInstallProgress(progress: ManagedModelInstallProgress) {
        modelStatusView?.text = when (progress) {
            ManagedModelInstallProgress.Connecting -> getString(R.string.model_download_connecting)
            is ManagedModelInstallProgress.Downloading -> {
                val percent = if (progress.totalBytes > 0L) {
                    ((progress.downloadedBytes * 100L) / progress.totalBytes)
                        .coerceIn(0L, 100L)
                        .toInt()
                } else {
                    0
                }
                getString(
                    R.string.model_download_progress,
                    percent,
                    Formatter.formatFileSize(this, progress.downloadedBytes),
                    Formatter.formatFileSize(this, progress.totalBytes),
                )
            }
            ManagedModelInstallProgress.Verifying -> getString(R.string.model_download_verifying)
            ManagedModelInstallProgress.Testing -> getString(R.string.model_download_testing)
            ManagedModelInstallProgress.Activating -> getString(R.string.model_download_activating)
        }
    }

    private fun openManagedModelSource() {
        try {
            startActivity(
                Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse(ManagedModelCatalog.recommended.sourceUrl),
                ),
            )
        } catch (error: ActivityNotFoundException) {
            Log.w(TAG, "No activity can open the managed model source", error)
            modelStatusView?.text = getString(R.string.model_source_open_failed)
        }
    }

    private fun openModelPicker() {
        startActivityForResult(
            Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            },
            REQUEST_LOCAL_MODEL,
        )
    }

    private fun importLocalModel(uri: Uri) {
        manualModelOperationInProgress = true
        updateModelControls()
        modelStatusView?.text = getString(R.string.importing_local_model)

        scope.launch {
            try {
                modelStore.importModel(uri)
                refreshModelStatus()
            } catch (error: CancellationException) {
                throw error
            } catch (error: LocalModelStoreException) {
                Log.e(TAG, "Local model import failed", error)
                modelStatusView?.text = error.message ?: getString(R.string.local_model_import_failed)
            } finally {
                manualModelOperationInProgress = false
                updateModelControls()
            }
        }
    }

    private fun clearLocalModel() {
        manualModelOperationInProgress = true
        updateModelControls()

        scope.launch {
            try {
                modelStore.clearModel()
                refreshModelStatus()
            } catch (error: CancellationException) {
                throw error
            } catch (error: LocalModelStoreException) {
                Log.e(TAG, "Local model clear failed", error)
                modelStatusView?.text = error.message ?: getString(R.string.local_model_clear_failed)
            } finally {
                manualModelOperationInProgress = false
                updateModelControls()
            }
        }
    }

    private fun refreshModelStatus() {
        val selection = modelStore.current()
        modelStatusView?.text = if (selection == null) {
            getString(R.string.local_model_none)
        } else {
            val size = if (selection.sizeBytes >= 0L) {
                Formatter.formatFileSize(this, selection.sizeBytes)
            } else {
                getString(R.string.local_model_size_unknown)
            }
            getString(R.string.local_model_selected, selection.displayName, size)
        }
    }

    private fun refreshLocalPerformanceMetrics() {
        val snapshot = LocalInferenceMetrics.snapshot()
        localPerformanceView?.text = if (
            snapshot.successfulSamples == 0 && snapshot.failedSamples == 0
        ) {
            getString(R.string.local_performance_empty)
        } else {
            getString(
                R.string.local_performance_stats,
                snapshot.successfulSamples,
                snapshot.failedSamples,
                latencyLabel(snapshot.medianLatencyMillis),
                latencyLabel(snapshot.p95LatencyMillis),
                latencyLabel(snapshot.lastLatencyMillis),
                metricValue(snapshot.lastInputCharacters),
                metricValue(snapshot.lastOutputCharacters),
            )
        }
    }

    private fun latencyLabel(value: Long?): String = value?.let {
        getString(R.string.local_performance_millis, it)
    } ?: getString(R.string.local_performance_not_available)

    private fun metricValue(value: Int?): String =
        value?.toString() ?: getString(R.string.local_performance_not_available)

    private fun updateModelControls() {
        val runningState = managedInstallCoordinator.state as? ManagedModelInstallState.Running
        val managedRunning = runningState != null
        val nonCancellablePhase = runningState?.progress?.let { !it.isCancellable() } == true
        val selection = modelStore.current()
        val recommendedInstalled = isRecommendedModelInstalled()

        installRecommendedModelButton?.apply {
            text = when {
                runningState?.progress == ManagedModelInstallProgress.Testing ->
                    getString(R.string.model_download_testing)
                runningState?.progress == ManagedModelInstallProgress.Activating ->
                    getString(R.string.model_download_activating)
                managedRunning -> getString(R.string.cancel_model_download)
                recommendedInstalled -> getString(R.string.recommended_model_installed)
                else -> getString(R.string.install_recommended_model)
            }
            isEnabled = when {
                nonCancellablePhase -> false
                managedRunning -> true
                else -> !manualModelOperationInProgress && !recommendedInstalled
            }
        }

        importModelButton?.isEnabled = !manualModelOperationInProgress && !managedRunning
        clearModelButton?.isEnabled =
            !manualModelOperationInProgress && !managedRunning && selection != null
    }

    private fun cycleTone() {
        val next = when (renderPreferenceStore.current().tone) {
            Tone.DEFAULT -> Tone.FRIENDLY
            Tone.FRIENDLY -> Tone.NEUTRAL
            Tone.NEUTRAL -> Tone.WORK
            Tone.WORK -> Tone.FORMAL
            Tone.FORMAL -> Tone.DEFAULT
        }
        renderPreferenceStore.setTone(next)
        refreshRenderSettings()
    }

    private fun cycleRecipientProfile() {
        val next = when (renderPreferenceStore.current().recipientProfile) {
            RecipientProfile.NONE -> RecipientProfile.FRIEND
            RecipientProfile.FRIEND -> RecipientProfile.WORK
            RecipientProfile.WORK -> RecipientProfile.CLIENT
            RecipientProfile.CLIENT -> RecipientProfile.FORMAL_OFFICE
            RecipientProfile.FORMAL_OFFICE -> RecipientProfile.NONE
        }
        renderPreferenceStore.setRecipientProfile(next)
        refreshRenderSettings()
    }

    private fun chooseLanguage(source: Boolean) {
        val preferences = renderPreferenceStore.current()
        val current = if (source) preferences.sourceLanguage else preferences.targetLanguage
        val languages = listOf(null, LANGUAGE_POLISH, LANGUAGE_ENGLISH, LANGUAGE_CHINESE_SIMPLIFIED, LANGUAGE_CHINESE_TRADITIONAL)
            .let { choices -> if (current in choices) choices else choices + current }
        val emptyLabel = if (source) R.string.language_auto else R.string.language_same
        AlertDialog.Builder(this)
            .setTitle(if (source) R.string.language_choose_source else R.string.language_choose_target)
            .setSingleChoiceItems(
                languages.map { languageLabel(it, emptyLabel) }.toTypedArray(),
                languages.indexOf(current),
            ) { dialog, index ->
                if (source) renderPreferenceStore.setSourceLanguage(languages[index])
                else renderPreferenceStore.setTargetLanguage(languages[index])
                refreshRenderSettings()
                dialog.dismiss()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun refreshRenderSettings() {
        val preferences = renderPreferenceStore.current()
        val tone = preferences.tone.name.lowercase().replaceFirstChar { it.titlecase() }
        toneButton?.text = getString(R.string.semantic_tone, tone)
        recipientProfileButton?.text = getString(
            R.string.semantic_recipient_profile,
            recipientProfileLabel(preferences.recipientProfile),
        )
        sourceLanguageButton?.text = getString(
            R.string.semantic_source_language,
            languageLabel(preferences.sourceLanguage, R.string.language_auto),
        )
        targetLanguageButton?.text = getString(
            R.string.semantic_target_language,
            languageLabel(preferences.targetLanguage, R.string.language_same),
        )
        swapLanguagesButton?.isEnabled = preferences.canSwapLanguages
    }

    private fun saveRemoteProviderSettings() {
        val enabled = remoteEnabledCheckBox?.isChecked == true
        val baseUrl = remoteBaseUrlInput?.text?.toString().orEmpty()
        val model = remoteModelInput?.text?.toString().orEmpty()
        val newToken = remoteTokenInput?.text?.toString()?.takeIf { it.isNotBlank() }

        try {
            remoteProviderStore.save(
                enabled = enabled,
                baseUrl = baseUrl,
                model = model,
                token = newToken,
            )
            remoteTokenInput?.text?.clear()
            refreshRemoteProviderSettings()
        } catch (error: IllegalArgumentException) {
            remoteStatusView?.text = getString(
                R.string.remote_provider_invalid,
                error.message ?: getString(R.string.remote_provider_invalid_generic),
            )
        } catch (error: RemoteProviderStoreException) {
            Log.e(TAG, "Remote provider credential storage failed", error)
            remoteStatusView?.text = getString(R.string.remote_provider_store_failed)
        }
    }

    private fun clearRemoteProviderToken() {
        remoteProviderStore.clearToken()
        remoteTokenInput?.text?.clear()
        refreshRemoteProviderSettings()
    }

    private fun refreshRemoteProviderSettings() {
        val settings = remoteProviderStore.current()
        shownRemoteSettings = settings
        remoteEnabledCheckBox?.isChecked = settings.enabled
        remoteBaseUrlInput?.setText(settings.baseUrl)
        remoteModelInput?.setText(settings.model)
        remoteTokenInput?.apply {
            text?.clear()
            hint = getString(
                if (settings.hasToken) {
                    R.string.remote_provider_token_stored_hint
                } else {
                    R.string.remote_provider_token_hint
                },
            )
        }

        remoteStatusView?.text = if (settings.enabled) {
            getString(
                R.string.remote_provider_enabled_status,
                settings.model.ifBlank { getString(R.string.remote_provider_unknown_model) },
                getString(
                    if (settings.hasToken) {
                        R.string.remote_provider_token_stored
                    } else {
                        R.string.remote_provider_token_not_stored
                    },
                ),
            )
        } else {
            getString(R.string.remote_provider_disabled_status)
        }
    }

    private fun recipientProfileLabel(profile: RecipientProfile): String = when (profile) {
        RecipientProfile.NONE -> getString(R.string.recipient_profile_none)
        RecipientProfile.FRIEND -> getString(R.string.recipient_profile_friend)
        RecipientProfile.WORK -> getString(R.string.recipient_profile_work)
        RecipientProfile.CLIENT -> getString(R.string.recipient_profile_client)
        RecipientProfile.FORMAL_OFFICE -> getString(R.string.recipient_profile_formal_office)
    }

    private fun languageLabel(language: String?, emptyLabel: Int): String = when (language) {
        null -> getString(emptyLabel)
        LANGUAGE_POLISH -> getString(R.string.language_polish)
        LANGUAGE_ENGLISH -> getString(R.string.language_english)
        LANGUAGE_CHINESE_SIMPLIFIED -> getString(R.string.language_chinese_simplified)
        LANGUAGE_CHINESE_TRADITIONAL -> getString(R.string.language_chinese_traditional)
        else -> language
    }

    private fun isRecommendedModelInstalled(): Boolean =
        managedInstallCoordinator.currentManagedSelection() != null

    private fun matchWidth() = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    )

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    private companion object {
        const val REQUEST_LOCAL_MODEL = 1001
        const val REQUEST_KEYBOARD_FONT = 1002
        const val TAG = "IntentKeyboardSetup"
        const val LANGUAGE_POLISH = "Polish"
        const val LANGUAGE_ENGLISH = "English"
        const val LANGUAGE_CHINESE_SIMPLIFIED = "Simplified Chinese (zh-Hans)"
        const val LANGUAGE_CHINESE_TRADITIONAL = "Traditional Chinese (zh-Hant)"
    }
}
