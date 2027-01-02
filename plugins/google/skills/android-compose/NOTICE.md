# Attribution

`SKILL.md`, `references/architecture.md`, `references/widgets-media.md` and the non-recipe parts of `references/gradle-toolchain.md` are original to this skill.

`references/testing.md`, `compose.md`, `performance.md`, the Glance section of `widgets-media.md`, `navigation.md`, `edge-to-edge.md`, `r8.md`, `security.md`, `identity.md`, `cast.md`, `device-ai.md`, `cli.md`, and the "AGP 9 migration recipe" section of `references/gradle-toolchain.md` are derived and condensed from Google LLC [android/skills](https://github.com/android/skills), Apache-2.0, commit `6daa53ef27fa2aa87827d183a85c06cedceca833` (resynced 2026-10-30 from `42dc227`, reviewed at SKILL.md level), via the `android-development` consolidation; merged here 2026-10-04. Modified independent consolidation, not an official Google product. License text: `LICENSE.txt`.

Upstream directory → file: `devtools/android-cli` → cli · `device-ai/appfunctions`, `device-ai/ml-kit-genai-prompt-api` → device-ai · `build-system/agp/agp-9-upgrade` → gradle-toolchain (recipe section) · `jetpack-compose/adaptive`, `jetpack-compose/migration/migrate-xml-views-to-jetpack-compose` → compose (`jetpack-compose/theming/styles` was removed upstream) · `jetpack-compose/jetpack-compose-performance`, `performance/anr-audit-and-fix` → performance · `system/glance-appwidget-updates-and-memory` → widgets-media (Glance section) · `identity/restore-credentials`, `identity/verified-email` → identity · `navigation/navigation-3`, `navigation/navigation-event` → navigation · `media/media3-cast-integration` → cast · `security/android-intent-security`, `security/android-permissions-security` → security · `performance/r8-analyzer` → r8 · `system/edge-to-edge` → edge-to-edge · `testing/testing-setup` → testing.

Selective refreshes: 2026-11-14 (`5815d27`), 2026-12-04 (`34c494c3338b336e14c8b7af7f64da7c119a7884`, v1.0.25), 2026-12-13 (`3b5552aefa4cdf0fe5996a002ff4dea7f0e14fe9`, v1.0.26), 2027-01-02 (`c3391a1fd07434c7d4e4b34838cbca26e5f569d0`, v1.0.29); details in the plugin's `THIRD_PARTY_NOTICES.md`.

To refresh: diff those upstream directories against the latest refresh commit and revise only the affected reference.
