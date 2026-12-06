package io.github.twojstar.intentkeyboard.android

import android.content.Context
import io.github.twojstar.intentkeyboard.KeyboardLayoutPreset

data class KeyboardAppearancePreferences(
    val preset: KeyboardLayoutPreset = KeyboardLayoutPreset.POLISH_QWERTY,
    val numberRow: Boolean = false,
    val theme: KeyboardThemePreset = KeyboardThemePreset.CLASSIC,
    val customPalette: KeyboardPalette = KeyboardPalette.DARK,
    val geometry: KeyboardGeometry = KeyboardGeometry(),
)

class KeyboardAppearancePreferenceStore(context: Context) {
    private val preferences = context.applicationContext.getSharedPreferences(
        "intent_keyboard_appearance_preferences",
        Context.MODE_PRIVATE,
    )

    private val defaultGeometry = KeyboardGeometry()

    fun current(): KeyboardAppearancePreferences = KeyboardAppearancePreferences(
        preset = preferences.getString(KEY_LAYOUT_PRESET, null)
            ?.let { stored -> KeyboardLayoutPreset.entries.firstOrNull { it.name == stored } }
            ?: KeyboardLayoutPreset.POLISH_QWERTY,
        numberRow = preferences.getBoolean(KEY_NUMBER_ROW, false),
        theme = preferences.getString(KEY_THEME, null)
            ?.let { stored -> KeyboardThemePreset.entries.firstOrNull { it.name == stored } }
            ?: KeyboardThemePreset.CLASSIC,
        customPalette = KeyboardPalette(
            preferences.getInt(KEY_CUSTOM_BACKGROUND, KeyboardPalette.DARK.background) or 0xFF000000.toInt(),
            preferences.getInt(KEY_CUSTOM_KEY, KeyboardPalette.DARK.key) or 0xFF000000.toInt(),
            preferences.getInt(KEY_CUSTOM_ACTION, KeyboardPalette.DARK.action) or 0xFF000000.toInt(),
        ),
        geometry = KeyboardGeometry(
            rowHeight = preferences.getInt(KEY_HEIGHT, defaultGeometry.rowHeight),
            gap = preferences.getInt(KEY_GAP, defaultGeometry.gap),
            keyFont = readFont(KEY_KEY_FONT),
            previewFont = readFont(KEY_PREVIEW_FONT),
            labelSize = preferences.getInt(KEY_LABEL_SIZE, defaultGeometry.labelSize),
            keyWeight = readWeight(KEY_KEY_WEIGHT),
            previewWeight = readWeight(KEY_PREVIEW_WEIGHT),
            previewSize = preferences.getInt(KEY_PREVIEW_SIZE, defaultGeometry.previewSize),
        ).normalized(),
    )

    private fun readFont(key: String): KeyboardFont =
        KeyboardFont.entries.firstOrNull { it.name == preferences.getString(key, null) } ?: KeyboardFont.SYSTEM

    private fun readWeight(key: String): KeyboardFontWeight =
        KeyboardFontWeight.entries.firstOrNull { it.name == preferences.getString(key, null) } ?: KeyboardFontWeight.DEFAULT

    fun setGeometry(value: KeyboardGeometry) {
        val geometry = value.normalized()
        preferences.edit()
            .putInt(KEY_HEIGHT, geometry.rowHeight)
            .putInt(KEY_GAP, geometry.gap)
            .putString(KEY_KEY_FONT, geometry.keyFont.name)
            .putString(KEY_PREVIEW_FONT, geometry.previewFont.name)
            .putInt(KEY_LABEL_SIZE, geometry.labelSize)
            .putString(KEY_KEY_WEIGHT, geometry.keyWeight.name)
            .putString(KEY_PREVIEW_WEIGHT, geometry.previewWeight.name)
            .putInt(KEY_PREVIEW_SIZE, geometry.previewSize)
            .apply()
    }

    fun setPreset(preset: KeyboardLayoutPreset) {
        preferences.edit().putString(KEY_LAYOUT_PRESET, preset.name).apply()
    }

    fun setTheme(theme: KeyboardThemePreset) {
        preferences.edit().putString(KEY_THEME, theme.name).apply()
    }

    fun setCustomPalette(palette: KeyboardPalette) {
        preferences.edit()
            .putInt(KEY_CUSTOM_BACKGROUND, palette.background)
            .putInt(KEY_CUSTOM_KEY, palette.key)
            .putInt(KEY_CUSTOM_ACTION, palette.action)
            .putString(KEY_THEME, KeyboardThemePreset.CUSTOM.name)
            .apply()
    }

    fun setNumberRow(enabled: Boolean) {
        preferences.edit().putBoolean(KEY_NUMBER_ROW, enabled).apply()
    }
    private companion object {
        const val KEY_LAYOUT_PRESET = "layout_preset"
        const val KEY_NUMBER_ROW = "number_row"
        const val KEY_THEME = "theme"
        const val KEY_CUSTOM_BACKGROUND = "custom_background"
        const val KEY_CUSTOM_KEY = "custom_key"
        const val KEY_CUSTOM_ACTION = "custom_action"
        const val KEY_HEIGHT = "row_height"
        const val KEY_GAP = "key_gap"
        const val KEY_KEY_FONT = "key_font"
        const val KEY_PREVIEW_FONT = "preview_font"
        const val KEY_LABEL_SIZE = "label_size"
        const val KEY_KEY_WEIGHT = "key_weight"
        const val KEY_PREVIEW_WEIGHT = "preview_weight"
        const val KEY_PREVIEW_SIZE = "preview_size"
    }
}
