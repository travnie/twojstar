package io.github.twojstar.intentkeyboard.android

import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import java.util.WeakHashMap

internal fun KeyboardAppearancePreferences.palette(context: Context): KeyboardPalette? = when (theme) {
    KeyboardThemePreset.CLASSIC -> null
    KeyboardThemePreset.LIGHT -> KeyboardPalette.LIGHT
    KeyboardThemePreset.DARK -> KeyboardPalette.DARK
    KeyboardThemePreset.AMOLED -> KeyboardPalette.AMOLED
    KeyboardThemePreset.CUSTOM -> customPalette
    KeyboardThemePreset.MATERIAL_YOU -> {
        val dark = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
            Configuration.UI_MODE_NIGHT_YES
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            fun color(id: Int) = context.getColor(id)
            if (dark) {
                KeyboardPalette(
                    color(android.R.color.system_neutral1_900),
                    color(android.R.color.system_neutral1_800),
                    color(android.R.color.system_accent1_700),
                )
            } else {
                KeyboardPalette(
                    color(android.R.color.system_neutral1_50),
                    color(android.R.color.system_neutral1_0),
                    color(android.R.color.system_accent1_100),
                )
            }
        } else {
            if (dark) KeyboardPalette.DARK else KeyboardPalette.LIGHT
        }
    }
}

internal class KeyboardThemePainter {
    private data class OriginalColors(
        val text: ColorStateList,
        val tint: ColorStateList?,
    )

    private val originals = WeakHashMap<TextView, OriginalColors>()

    fun paint(view: View, palette: KeyboardPalette?, toolbar: View? = null, action: Boolean = false) {
        val actionKey = action || view === toolbar
        if (view is TextView) {
            if (palette == null) {
                originals.remove(view)?.let {
                    view.setTextColor(it.text)
                    if (view is Button) view.backgroundTintList = it.tint
                }
            } else {
                originals.getOrPut(view) { OriginalColors(view.textColors, view.backgroundTintList) }
                if (view is Button) {
                    val fill = if (actionKey) palette.action else palette.key
                    val states = arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf())
                    view.backgroundTintList = ColorStateList(states, intArrayOf(palette.background, fill))
                    view.setTextColor(
                        ColorStateList(states, intArrayOf(
                            KeyboardPalette.disabledForeground(palette.background),
                            KeyboardPalette.foreground(fill),
                        )),
                    )
                } else {
                    view.setTextColor(KeyboardPalette.foreground(palette.background))
                }
            }
        }
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                paint(view.getChildAt(index), palette, toolbar, actionKey)
            }
        }
    }
}
