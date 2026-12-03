package io.github.twojstar.intentkeyboard.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RenderPreferencesTest {
    @Test
    fun swapRequiresTwoDistinctExplicitLanguages() {
        assertFalse(RenderPreferences().canSwapLanguages)
        assertFalse(RenderPreferences(sourceLanguage = "Polish").canSwapLanguages)
        assertFalse(RenderPreferences(targetLanguage = "English").canSwapLanguages)
        assertFalse(RenderPreferences(sourceLanguage = "Polish", targetLanguage = "Polish").canSwapLanguages)
        assertTrue(RenderPreferences(sourceLanguage = "Polish", targetLanguage = "Simplified Chinese (zh-Hans)").canSwapLanguages)
    }
}
