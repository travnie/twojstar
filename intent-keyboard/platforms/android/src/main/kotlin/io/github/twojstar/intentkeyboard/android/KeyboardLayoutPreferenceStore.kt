package io.github.twojstar.intentkeyboard.android

import android.content.Context
import io.github.twojstar.intentkeyboard.KeyboardLayoutPreset

data class KeyboardLayoutPreferences(
    val preset: KeyboardLayoutPreset = KeyboardLayoutPreset.POLISH_QWERTY,
    val numberRow: Boolean = false,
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
    )

    fun setPreset(preset: KeyboardLayoutPreset) {
        preferences.edit().putString("layout_preset", preset.name).apply()
    }

    fun setNumberRow(enabled: Boolean) {
        preferences.edit().putBoolean("number_row", enabled).apply()
    }
}
