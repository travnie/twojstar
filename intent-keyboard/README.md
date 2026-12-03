# Intent Keyboard

[![intent-keyboard-ci CI](https://github.com/travnie/twojstar/actions/workflows/intent-keyboard-ci.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/intent-keyboard-ci.yml) [![Kotlin Multiplatform](https://img.shields.io/badge/Kotlin_Multiplatform-7F52FF?logo=kotlin&logoColor=white&style=flat-square)](https://kotlinlang.org/docs/multiplatform.html) [![Android](https://img.shields.io/badge/Android-3DDC84?logo=android&logoColor=white&style=flat-square)](https://developer.android.com/develop)

> **Agent entry:** `core/` is the Kotlin Multiplatform intent engine; `platforms/android/`, `platforms/desktop/` and `platforms/ios/` are platform adapters.
> **Validate / distribution:** [Intent Keyboard CI](../.github/workflows/intent-keyboard-ci.yml) runs affected Android/core and iOS jobs.
> **Boundary:** early prototype; local LiteRT-LM first, remote fallback explicitly opt-in; Android IME and iOS extension must preserve input/privacy semantics.

> Working name and early-stage experiment.

A semantic input layer that treats typed text as **intent**, not final copy. Rough, abbreviated or multilingual input can be rendered into cleaner text while preserving protected facts.

```text
raw intent
    ↓
semantic cleanup
    ↓
tone / recipient / language
    ↓
safety checks
    ↓
platform text input
```

Example:

```text
tomorrow maybe 6 not sure yet
```

can become:

```text
I should be there around 6 PM tomorrow, but I am not certain yet.
```

## Current prototype

The shared engine lives in Kotlin Multiplatform `commonMain`; platform input hooks stay native.

- **Android:** real `InputMethodService` IME with a private intent buffer, Raw/Natural/Civilized modes, debounced preview, explicit Render/Revert/Commit and optional translation/tone/recipient settings.
- **Local model:** LiteRT-LM path with a managed Qwen3 0.6B INT4 no-think model or manual `.litertlm` import. The exact runtime version lives in `gradle/libs.versions.toml`.
- **Remote fallback:** optional OpenAI-compatible provider, disabled by default. It runs only when no local model is ready or local rendering fails; successful local output is not quality-rerouted.
- **iOS/iPadOS:** Keyboard Extension with debounced preview and safe commit/Revert; `RequestsOpenAccess=false`, so the current extension has no remote-provider path.
- **Desktop:** JVM/Swing proof using the same core and an explicit clipboard output boundary; it does not install an input method or global hooks.

See [docs/concept.md](docs/concept.md) for architecture, implementation status and roadmap.

Android setup includes persistent layout presets (Polish/English QWERTY, QWERTZ, AZERTY) and an optional number row. Changes apply when the keyboard next opens; short windows hide the extra row. Polish QWERTY remains the default.

Keyboard themes: Classic (platform default), Light, Dark, AMOLED, Material You (Android 12+, light/dark fallback), and custom background/key/toolbar colors. Text contrast is selected automatically; preferences are independent of AI rendering.

Android source/target language picker: Auto/Same, Polish, English, Simplified Chinese and Traditional Chinese. Swap explicit language pairs. Live semantic previews use the existing local-first renderer; mechanical fallback does not translate. Model quality and latency require real-device validation.

## Android flow

1. Install the debug APK produced by **Intent keyboard CI**.
2. Install the recommended offline model or import a `.litertlm` model.
3. Enable Intent Keyboard in Android settings.
4. Type into the keyboard-owned draft, choose a render mode, review the preview, then Commit.
5. Configure a remote provider only as a failure fallback: it is used when no local model is ready or local rendering fails, not to replace a successful local render based on quality.

The keyboard mirrors its owned draft into host composing text. Cursor movement, editor changes and host-side composition loss are treated as ownership boundaries rather than guessed around.

## Rendering and safety

- `MechanicalRenderer` is the deterministic fallback.
- `SemanticPromptCompiler` and `ModelSemanticRenderer` provide the provider-neutral model path.
- Local inference is serialized so one LiteRT-LM engine owns a render at a time; stale previews are cancelled or ignored.
- Every render uses a fresh model conversation, so previous keyboard drafts are not inherited as chat history.
- Exact times, supported currency values, HTTP(S) URLs and quoted/backtick literals receive automatic VERBATIM protection.
- General semantic-lock equivalence is not implemented yet; unsafe rewritten output fails closed instead of being guessed safe.
- Sensitive/password fields bypass semantic buffering.

## Privacy and storage

Local processing is the default and no model is bundled in the APK.

Remote configuration stores enablement, HTTPS base URL and model name as app-private preferences. An optional bearer token is encrypted with Android Keystore-backed AES-GCM and is never read back into the UI, logged or exported. The token is tied to its base URL: saving a different URL without entering a token removes the stored one. `android:allowBackup="false"` remains enabled.

Runtime diagnostics keep only bounded process-local timing/count data, never draft or completion text.

## Validation

Android host-composition behavior and local-model quality/performance require real-device checks:

- [Android editor matrix](docs/android-editor-matrix.md)
- [Android local benchmark](docs/android-local-benchmark.md)

CI covers the shared pipeline, stale-result rejection and platform-independent safety rules; it does not claim compatibility with every editor/WebView or translation quality on real devices.

Release APKs enable R8 shrinking; the local `proguard-rules.pro` preserves the LiteRT-LM
JNI API until upstream ships verified consumer rules. The release APK builds in CI, but
IME startup and local-model generation still need device checks before distribution.

## Project layout

```text
intent-keyboard/
├── core/                 shared semantic contracts, locks, prompts and providers
├── platforms/
│   ├── android/          installable Android IME
│   ├── ios/              iOS/iPadOS keyboard extension + host
│   └── desktop/          JVM/Swing companion + clipboard sink
├── docs/
└── gradle/
```

## License

Covered by the repository-level [ISC License](../LICENSE). Downloaded model artifacts retain their upstream licenses; the managed model source/license is linked from the Android setup screen.
