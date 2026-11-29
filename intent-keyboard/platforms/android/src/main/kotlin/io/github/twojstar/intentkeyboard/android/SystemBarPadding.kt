package io.github.twojstar.intentkeyboard.android

import android.graphics.Insets
import android.os.Build
import android.view.View
import android.view.WindowInsets

/**
 * Android 15+ draws app and keyboard windows edge to edge, so they must keep clear of the system
 * bars themselves. Adds the obscured edges on top of the view's own padding. Older releases keep
 * the windows clear on their own and are left alone. `systemBars()` includes the caption bar.
 */
internal fun View.padForSystemBars(includeTop: Boolean, includeIme: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return

    val baseLeft = paddingLeft
    val baseTop = paddingTop
    val baseRight = paddingRight
    val baseBottom = paddingBottom
    var types = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
    if (includeIme) types = types or WindowInsets.Type.ime()

    setOnApplyWindowInsetsListener { view, insets ->
        val obscured: Insets = insets.getInsets(types)
        view.setPadding(
            baseLeft + obscured.left,
            baseTop + if (includeTop) obscured.top else 0,
            baseRight + obscured.right,
            baseBottom + obscured.bottom,
        )
        insets
    }
}
