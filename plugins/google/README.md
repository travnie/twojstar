# Google Dev plugin

<img src="assets/icon.svg" width="96" alt="Google Dev">

Google developer platforms with live docs. Replaces the `android` plugin (uninstall it first; same MCP URL, but access depends on the host's connection).

## Components

| Component | What it does |
|---|---|
| MCP `google-developer` | `https://developerknowledge.googleapis.com/mcp` — no authorization needed. `search_documents`, `get_documents`, `answer_query` over developer.android.com, developer.chrome.com, web.dev, Firebase, Google Cloud, ai.google.dev, Flutter/Dart, Go, Maps, Workspace |
| MCP `google-cloud-cli` | `https://cloudcli.googleapis.com/mcp` (preview) — `run_gcloud_command`, `run_bq_command` |
| MCP `google-cloud-storage` | `https://storage.googleapis.com/storage/mcp` — buckets and objects |
| MCP `google-compute` | `https://compute.googleapis.com/mcp` — VMs, disks, snapshots |
| MCP `google-monitoring` | `https://monitoring.googleapis.com/mcp` — time series, alerts, dashboards (read-only) |
| Skill `google-cloud-mcp` | Tool choice, project handling and confirmation rules for the four Cloud servers. [Connecting them](skills/google-cloud-mcp/references/connection.md) needs your own Google OAuth client |
| Skill `android-compose` | Recon-first Android/Kotlin/Compose: architecture, Gradle/AGP 9, Nav 3, testing, Compose performance, ANRs, R8, security, identity, widgets, Media3/Cast, on-device AI. Builds through CI |
| Skill `chrome-web` | Manifest V3 extensions (runtime traps, permissions, side panel, userScripts), Chrome Web Store publishing, Baseline-aware web platform APIs. `scripts/check_mv3.py` static check + headless Chromium load test |
| Skill `google-developer-knowledge` | Focused document retrieval over the no-auth MCP, REST fallback, and on-demand upstream skill discovery |

Gemini implementation and deeper Cloud workflows → [Google Dev Kit](../google-dev-kit/README.md). If not installed, use the relevant live upstream skill via `google-developer-knowledge`.

## Surfaces

[WebMCP](skills/chrome-web/references/webmcp.md),
[browser verification](skills/chrome-web/references/browser-testing.md),
[Media Session](skills/chrome-web/references/media-session.md) and
[Android regression evidence](skills/android-compose/references/testing.md#emulator-or-device-regression-evidence)
extend the existing Chrome and Android workflows.

- **claude.ai chat / Cowork:** skills + the remote MCPs (each connected separately). Use Playwright Chromium for extension load tests when available.
- **Claude Code / Codex:** same, plus `npx modern-web-guidance@latest` for Google's curated web guides. Developer Knowledge MCP search works without authorization (`answer_query` needs a key); an optional API key (`X-Goog-Api-Key`) belongs in the client's MCP config, never in this plugin. The four Cloud MCPs still need Google OAuth.

## Upstream

`android-compose` refs: [android/skills](https://github.com/android/skills) (Apache-2.0) at `6daa53e`, selectively refreshed against `5815d27` (2026-11-14) and `34c494c` (2026-12-04, v1.0.25). `chrome-web` refs: Google Modern Web Guidance 0.0.194 (Apache-2.0), re-verified 2026-11, `chrome-extensions` unchanged through 1.0.3; Chrome Extension Builder 2.3.0 (MIT) for test ideas. Attribution in each skill's `NOTICE.md`. Not an official Google product.

## twojstar package

Canonical source here is the portable `plugin.json` + `mcp.json` + `skills/`; the Claude Code marketplace entry and the Codex overlay are generated (`plugins/_shared/`).

```sh
python -m pip install -r plugins/_shared/requirements.txt
python plugins/_shared/package_plugin.py plugins/google /tmp/google.zip
```

Claude Code: `/plugin install google@twojstar` (after `/plugin marketplace add travnie/twojstar`).
