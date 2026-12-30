package io.github.travnie.klawa

fun String?.normalizedLanguage(): String? =
    this?.trim()?.takeIf { it.isNotEmpty() }
