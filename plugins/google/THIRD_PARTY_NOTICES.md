# Third-party notices

Every skill is Apache-2.0, following its Google sources; each skill folder keeps its own `LICENSE.txt`, with attribution below.

## `android-compose`

`SKILL.md`, `references/architecture.md`, `references/widgets-media.md` and the non-recipe parts of `references/gradle-toolchain.md` are original to this skill.

`references/testing.md`, `compose.md`, `performance.md`, the Glance section of `widgets-media.md`, `navigation.md`, `edge-to-edge.md`, `r8.md`, `security.md`, `identity.md`, `cast.md`, `device-ai.md`, `cli.md`, and the "AGP 9 migration recipe" section of `references/gradle-toolchain.md` are derived and condensed from Google LLC [android/skills](https://github.com/android/skills), Apache-2.0, commit `6daa53ef27fa2aa87827d183a85c06cedceca833` (resynced 2026-10-30 from `42dc227`, reviewed at SKILL.md level), via the `android-development` consolidation; merged here 2026-10-04. Modified independent consolidation, not an official Google product. License text: `LICENSE.txt`.

Upstream directory → file: `devtools/android-cli` → cli · `device-ai/appfunctions`, `device-ai/ml-kit-genai-prompt-api` → device-ai · `build-system/agp/agp-9-upgrade` → gradle-toolchain (recipe section) · `jetpack-compose/adaptive`, `jetpack-compose/migration/migrate-xml-views-to-jetpack-compose` → compose (`jetpack-compose/theming/styles` was removed upstream) · `jetpack-compose/jetpack-compose-performance`, `performance/anr-audit-and-fix` → performance · `system/glance-appwidget-updates-and-memory` → widgets-media (Glance section) · `identity/restore-credentials`, `identity/verified-email` → identity · `navigation/navigation-3`, `navigation/navigation-event` → navigation · `media/media3-cast-integration` → cast · `security/android-intent-security`, `security/android-permissions-security` → security · `performance/r8-analyzer` → r8 · `system/edge-to-edge` → edge-to-edge · `testing/testing-setup` → testing.

To refresh: diff those upstream directories against the latest refresh commit below and revise only the affected reference.

Selective Android refresh, 2026-11-14: compared `6daa53e` to `5815d27fda564aa9f07ebdcb5e57ed3e8d904e0d`; incorporated AppFunctions scoped testing, restore-credential fixes, adaptive version routing and Binder UID verification. Other covered diffs were version/sample changes or already reflected in the condensation. Original baseline retained for unrelated references.

Selective Android refresh, 2026-12-13: compared `34c494c` to `3b5552aefa4cdf0fe5996a002ff4dea7f0e14fe9` (v1.0.26); incorporated Android CLI build-system flags, permissions analysis, `preview release` and layout `package`/`disabled`, Restore Credentials context/retry/session rules, ML Kit GenAI API selection (Prompt 1.0.0 function calling, Decisions, Embeddings, Agent) and adaptive letterboxing fixes. Wear widgets, XR glasses, photo picker and passkey-creation diffs are outside the condensed references.

Selective Android refresh, 2026-12-04: compared `5815d27` to `34c494c3338b336e14c8b7af7f64da7c119a7884` (v1.0.25); incorporated Android CLI commands (`preview`, `analyze`, `describe`, `input`, `signals`, annotated screenshots), AppFunctions rc01, ML Kit GenAI terms, Glance in-memory bitmap preference, Navigation 3 deep-link and decorator APIs, and restore-credential creation and server-lifecycle rules. Verified-email, Cast, edge-to-edge and the remaining covered diffs were formatting, metadata or sample changes. New upstream skills (`identity/digital-credentials/*`, `migration/ios-to-android`, `security/android-jni-security`) are not condensed here.

Selective Android refresh, 2027-01-02: compared `3b5552a` to `c3391a1fd07434c7d4e4b34838cbca26e5f569d0` (v1.0.29); incorporated Restore Credentials restricted backup mode and origin rules, Glance per-widget bitmap cap, theming and refresh rules, AGP 9.6 KGP defaults, renamed R8 reference files, CLI `profiler leakcanary`. New upstream `performance/bitmap-memory-analyzer` and `jetpack-compose/migration/compose-m2-to-m3-migration` are linked, not condensed.

## `google-developer-knowledge`

Independent condensed routing and connection diagnosis adapted from the installed Google Developer Knowledge skill and [google/skills](https://github.com/google/skills/tree/65da4bfd8ff33d3be421deb219fb50501c09a826/skills/developers) (Google LLC, Apache-2.0); live documentation and upstream catalog linked, not vendored. Apache-2.0 text: `skills/android-compose/LICENSE.txt`.

## `chrome-web`

`references/extensions.md` and `references/webstore.md` are condensed and re-verified (developer.chrome.com, 2026-11) from the `chrome-extensions` skill in Google's **Modern Web Guidance** plugin v0.0.194 (Apache-2.0, license in `LICENSE.txt`). The Playwright test pattern and parts of `scripts/check_mv3.py` follow ideas from **Chrome Extension Builder** 2.3.0 (MIT, Khadin Akbar Ventures LLC); the script itself is original. `SKILL.md` is original. Modified independent consolidation, not an official Google product.

Live source of the web-platform guides: `npx modern-web-guidance@latest` (not bundled). Checked 2027-01-02: `chrome-extensions` unchanged through Modern Web Guidance v1.0.5.

## Remote MCP servers

Referenced by URL in `mcp.json`, not redistributed: `google-developer` (https://developerknowledge.googleapis.com/mcp), `google-cloud-cli` (https://cloudcli.googleapis.com/mcp), `google-cloud-storage` (https://storage.googleapis.com/storage/mcp), `google-compute` (https://compute.googleapis.com/mcp), `google-monitoring` (https://monitoring.googleapis.com/mcp).

`google-cloud-mcp` is original to this plugin.
