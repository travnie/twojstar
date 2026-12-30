# Klawa

Formerly Intent Keyboard.

[![klawa-ci CI](https://github.com/travnie/twojstar/actions/workflows/klawa-ci.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/klawa-ci.yml) [![Kotlin Multiplatform](https://img.shields.io/badge/Kotlin_Multiplatform-7F52FF?logo=kotlin&logoColor=white&style=flat-square)](https://kotlinlang.org/docs/multiplatform.html) [![Android](https://img.shields.io/badge/Android-3DDC84?logo=android&logoColor=white&style=flat-square)](https://developer.android.com/develop)

> **Agent entry:** `core/` is the Kotlin Multiplatform intent engine; `platforms/android/`, `platforms/desktop/` and `platforms/ios/` are platform adapters.
> **Validate / distribution:** [Klawa CI](../.github/workflows/klawa-ci.yml) runs affected Android/core and iOS jobs.
> **Signed APK:** [Klawa signed APK](../.github/workflows/klawa-release.yml), manual, from `main` (`gh workflow run klawa-release.yml`); the key lives in the `klawa-release` environment.
> **Boundary:** early prototype; local LiteRT-LM first, remote fallback explicitly opt-in; Android IME and iOS extension must preserve input/privacy semantics.

Semantic input layer: typed text is **intent**, not final copy; rough, abbreviated or multilingual input can render into cleaner text while preserving protected facts. Example: `tomorrow maybe 6 not sure yet` can become `I should be there around 6 PM tomorrow, but I am not certain yet.`

See [docs/concept.md](docs/concept.md) for architecture, pipeline, implementation status and roadmap.

## Current prototype

Shared engine in Kotlin Multiplatform `commonMain`; platform input hooks stay native.

- **Android:** real `InputMethodService` IME; private intent buffer; Raw/Natural/Civilized modes; debounced preview; explicit Render/Revert/Commit; optional translation/tone/recipient settings.
- **Local model:** LiteRT-LM path; managed Qwen3 0.6B INT4 no-think model or manual `.litertlm` import; exact runtime version in `gradle/libs.versions.toml`.
- **Remote fallback:** optional OpenAI-compatible provider, disabled by default; runs only when no local model is ready or local rendering fails; successful local output is not quality-rerouted.
- **iOS/iPadOS:** Keyboard Extension; debounced preview; safe commit/Revert; `RequestsOpenAccess=false`, so the current extension has no remote-provider path.
- **Desktop:** JVM/Swing proof over the same core; explicit clipboard output boundary; does not install an input method or global hooks.

- **Layouts:** persistent presets Polish/English QWERTY, QWERTZ, AZERTY; optional number row; Polish QWERTY remains the default.
  - Changes apply when the keyboard next opens; short windows hide the extra row.
- **Themes:** Classic (platform default), Light, Dark, AMOLED, Material You (Android 12+, light/dark fallback), custom background/key/toolbar colors.
  - Text contrast is selected automatically; preferences are independent of AI rendering.
- **Languages:** source/target picker Auto/Same, Polish, English, Simplified Chinese, Traditional Chinese; swap explicit language pairs.
  - Live semantic previews use the existing local-first renderer; mechanical fallback does not translate.
  - Model quality and latency require real-device validation.

## Android flow

1. Install the debug APK produced by **Klawa CI** (`io.github.travnie.klawa.dev`, installs next to a release).
2. Install the recommended offline model or import a `.litertlm` model.
3. Enable Klawa in Android settings.
4. Type into the keyboard-owned draft, choose a render mode, review the preview, then Commit.
5. Configure a remote provider only as a failure fallback: used when no local model is ready or local rendering fails, not to replace a successful local render based on quality.

The keyboard mirrors its owned draft into host composing text; cursor movement, editor changes and host-side composition loss are ownership boundaries rather than guessed around.

## Rendering and safety

- `MechanicalRenderer`: deterministic fallback.
- `SemanticPromptCompiler` and `ModelSemanticRenderer`: provider-neutral model path.
- Local inference serialized: one LiteRT-LM engine owns a render at a time; stale previews are cancelled or ignored.
- Every render uses a fresh model conversation; previous keyboard drafts are not inherited as chat history.
- Exact times, supported currency values, HTTP(S) URLs and quoted/backtick literals receive automatic VERBATIM protection.
- General semantic-lock equivalence is not implemented yet; unsafe rewritten output fails closed instead of being guessed safe.
- Sensitive/password fields bypass semantic buffering.

## Privacy and storage

- Local processing is the default; no model is bundled in the APK.
- Remote configuration stores enablement, HTTPS base URL and model name as app-private preferences.
- An optional bearer token is encrypted with Android Keystore-backed AES-GCM and is never read back into the UI, logged or exported.
- The token is tied to its base URL: saving a different URL without entering a token removes the stored one.
- `android:allowBackup="false"` remains enabled.
- Runtime diagnostics keep only bounded process-local timing/count data, never draft or completion text.

## Validation

Android host-composition behavior and local-model quality/performance require real-device checks:

- [Android editor matrix](docs/android-editor-matrix.md)
- [Android local benchmark](docs/android-local-benchmark.md)

CI covers the shared pipeline, stale-result rejection and platform-independent safety rules; it does not claim compatibility with every editor/WebView or translation quality on real devices.

Release APKs enable R8 shrinking; local `proguard-rules.pro` preserves the LiteRT-LM JNI API until upstream ships verified consumer rules. Release APK builds in CI; IME startup and local-model generation still need device checks before distribution.

## Project layout

```text
klawa/
├── core/                 shared semantic contracts, locks, prompts and providers
├── platforms/
│   ├── android/          installable Android IME
│   ├── ios/              iOS/iPadOS keyboard extension + host
│   └── desktop/          JVM/Swing companion + clipboard sink
├── docs/
└── gradle/
```

## License

Repository-level [ISC License](../LICENSE). Downloaded model artifacts retain their upstream licenses; the managed model source/license is linked from the Android setup screen.
