package io.github.twojstar.intentkeyboard.android

import android.content.Context
import io.github.twojstar.intentkeyboard.KeyboardLayoutPreset

data class KeyboardLayoutPreferences(
    val preset: KeyboardLayoutPreset = KeyboardLayoutPreset.POLISH_QWERTY,
    val numberRow: Boolean = false,
    val theme: KeyboardThemePreset = KeyboardThemePreset.CLASSIC,
    val customPalette: KeyboardPalette = KeyboardPalette.DARK,
)

class KeyboardLayoutPreferenceStore(context: Context) {
    private val preferences = context.applicationContext.getSharedPreferences(
        "intent_keyboard_appearance_preferences",
        Context.MODE_PRIVATE,
    )

    fun current(): KeyboardLayoutPreferences = KeyboardLayoutPreferences(
        preset = preferences.getString("layout_preset", null)
            ?.let { stored -> KeyboardLayoutPreset.entries.firstOrNull { it.name == stored } }
            ?: KeyboardLayoutPreset.POLISH_QWERTY,
        numberRow = preferences.getBoolean("number_row", false),
        theme = preferences.getString("theme", null)
            ?.let { stored -> KeyboardThemePreset.entries.firstOrNull { it.name == stored } }
            ?: KeyboardThemePreset.CLASSIC,
        customPalette = KeyboardPalette(
            preferences.getInt("custom_background", KeyboardPalette.DARK.background) or 0xFF000000.toInt(),
            preferences.getInt("custom_key", KeyboardPalette.DARK.key) or 0xFF000000.toInt(),
            preferences.getInt("custom_action", KeyboardPalette.DARK.action) or 0xFF000000.toInt(),
        ),
    )

    fun setPreset(preset: KeyboardLayoutPreset) {
        preferences.edit().putString("layout_preset", preset.name).apply()
    }

    fun setTheme(theme: KeyboardThemePreset) {
        preferences.edit().putString("theme", theme.name).apply()
    }

    fun setCustomPalette(palette: KeyboardPalette) {
        preferences.edit()
            .putInt("custom_background", palette.background)
            .putInt("custom_key", palette.key)
            .putInt("custom_action", palette.action)
            .putString("theme", KeyboardThemePreset.CUSTOM.name)
            .apply()
    }

    fun setNumberRow(enabled: Boolean) {
        preferences.edit().putBoolean("number_row", enabled).apply()
    }
}
