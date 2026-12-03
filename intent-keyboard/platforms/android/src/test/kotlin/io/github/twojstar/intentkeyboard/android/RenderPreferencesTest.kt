package io.github.twojstar.intentkeyboard.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RenderPreferencesTest {
    @Test
    fun swapRequiresTwoDistinctExplicitLanguages() {
        val polish = "Polish"
        assertFalse(RenderPreferences().canSwapLanguages)
        assertFalse(RenderPreferences(sourceLanguage = polish).canSwapLanguages)
        assertFalse(RenderPreferences(targetLanguage = "English").canSwapLanguages)
        assertFalse(RenderPreferences(sourceLanguage = polish, targetLanguage = polish).canSwapLanguages)
        assertTrue(RenderPreferences(sourceLanguage = polish, targetLanguage = "Simplified Chinese (zh-Hans)").canSwapLanguages)
    }
}
