---
name: "plugin-dev"
description: "Build, fix, validate or port AI agent plugins for Claude, ChatGPT/Codex, Grok Build (TUI and the ex-Cursor desktop app), Copilot CLI, Antigravity and Gemini CLI. Covers manifests, skills, MCP packaging, hooks, marketplaces, OpenAI scaffolds and submission workflows."
license: Apache-2.0
---

# Agent plugins

Plugin and Claude-product facts change weekly (hook events, manifest keys, CLI flags). **Look up, don't recall.** This skill = where to look + what bites across surfaces. SKILL.md content and packaging → `skill-creator-v2`. Mods (chat panels, status lines, hook modules) → `plugin-authoring`. MCP servers, MCP Apps and skills served over MCP (SEP-2640) → `mcp-dev`.

## Live docs

Look facts up with `docs-lookup` (which server answers what, how to read pages). Building with the Claude API / SDKs → `references/claude-api.md` (pointers + drift table).

## Surface matrix (claude.com/docs/plugins/platform-support, 2027-01)

"Chat" = claude.ai conversations. Accounts on the unified experience (chat + Cowork in one; the message box offers no Chat/Cowork choice) also load agents and hooks there.

| Component | Chat | Cowork | Claude Code | Codex/ChatGPT | Grok Build TUI |
|---|---|---|---|---|---|
| `skills/<n>/SKILL.md` | ✓ | ✓ | ✓ | ✓ (portable) | ✓ |
| `commands/*.md` | as a skill | `/plugin:cmd` | ✓ | convert to skills | ✓ (Claude compat) |
| `agents/*.md` | unified only | ✓ | ✓ | convert to skills | ✓ |
| `hooks/hooks.json` | unified only (`PostToolUse` command hook seen live 2027-01-02) | ✓ | ✓ | Codex desktop manual installs only; not directory-eligible | ✓, `PreToolUse` + `UserPromptSubmit` block; fail-open unless `failClosed` |
| remote MCP (`http`/`sse`, fixed URL) | Connectors tab, user connects | ✓ | ✓ | `mcp.json` `streamable-http` | ✓ `.mcp.json`; root portable `mcp.json` ignored (`hosts.md`) |
| static `headers` on remote MCP | ✓ sent (verified 2026-12-19; docs silent) | ? untested | ✓ | portable schema allows; untested | ✓ |
| local MCP / `.mcpb` | ignored | local sessions | ✓ | desktop-only | stdio ✓ |
| `${user_config.*}` in MCP URL | ignored | ignored without default | prompts | not expanded — use MCP auth | use `${ENV}` instead |
| top-level `bin/` | **refuses whole plugin** | refuses | ✓ | keep helpers in skill `scripts/` | ? untested |
| LSP, output styles, themes, `settings` | ignored | ignored | ✓ | drop | LSP ✓, rest own config |

Other hosts (Grok Build, Copilot CLI, Antigravity, Gemini CLI, M365 Copilot Cowork): Grok's TUI and Copilot CLI load this layout as-is; Grok's desktop app (formerly Cursor) wants `.cursor-plugin/plugin.json` or a root Agent Plugins `plugin.json`; Antigravity imports it (`agy plugin import claude`) or takes an `.antigravity-plugin/` overlay; Gemini CLI needs `gemini-extension.json`. Paths, overlays, traps, docs → `references/hosts.md`.

Skills over MCP (server-served skills): chat ✓ (unified), Claude Code local and claude.ai/code cloud sessions ✓ (v2.1.331+; connectors v2.1.347+), `-p`/CI/scheduled ✗, ChatGPT partial. Same content for every user → plugin skill; account-dependent content → server; not both (shows up twice); details `mcp-dev` `references/skills.md`.

Design rule: put the value in **skills + remote MCP**; everything else is an add-on for Claude Code. Never put tokens in `.mcp.json` URLs (user connects/auths per surface). Static non-secret `headers` are how a plugin tunes a remote server in chat, e.g. GitHub's `X-MCP-Toolsets` (one connector, several toolsets; a URL path takes only one). Never a credential there: auth stays with the host's OAuth.

## Portable layout (default)

```
plugin/
├── .claude-plugin/plugin.json   # Claude identity; mcpServers: "./.mcp.json"
├── .codex-plugin/plugin.json    # OpenAI overlay: skills, mcpServers, interface{displayName, shortDescription, longDescription, brandColor, composerIcon, logo, defaultPrompt[]}
├── .mcp.json                    # { "mcpServers": { name: { "type": "http", "url": … } } }
├── skills/<name>/SKILL.md (+ references/ scripts/ agents/openai.yaml assets/icon.svg)
├── assets/icon.svg + icon.png   # 512², rounded square
└── README.md
```

Some repos invert this: root Agent Plugins `plugin.json` + `mcp.json` are canonical and the Claude, Codex, Antigravity and Gemini files are generated. Check the repo's README first and edit only the canonical files.

Optional overlays for Grok desktop (`.cursor-plugin/plugin.json`), Antigravity (`.antigravity-plugin/plugin.json` + `mcp_config.json`) and Gemini CLI (`gemini-extension.json`) sit beside these — full multi-host layout in `references/hosts.md`.

Keep `.mcp.json` committed even where `mcp.json` is canonical: a root `plugin.json` becomes the manifest for Grok's TUI, which ignores portable `mcp.json` and reads `.mcp.json`. (Grok also honours `mcpServers` inside that root file, but the Agent Plugins schema forbids the field.)

OpenAI's newer portable form (root `plugin.json` with `$schema: agent-plugins.org/.../plugin.schema.json` + `extensions.com.openai`, root `mcp.json` with `type: "streamable-http"`) wins over `.codex-plugin/` when present — not merged. Details, auth blocks, marketplace format: `references/openai.md`.

## Gotchas

- `name` kebab-case, stable: it's the namespace (`plugin:skill`) and the update key. Renaming = new plugin; tell the user to uninstall the old one.
- `icon` in `plugin.json`: path to a PNG inside the plugin (512² is safe). Only Anthropic's directory reads it; Claude Code ignores it, and a marketplace entry reports it as unknown, so keep it out of `marketplace.json` and the Codex overlay (Codex uses `interface.logo`/`composerIcon`).
- Bump `version` or users never get the update (Claude Code pins it; OpenAI rejects same version).
- Paths `./`-relative, inside the plugin root. Unknown top-level keys are stripped (warning); unknown keys inside `userConfig`/`lspServers`/`channels`/`monitors` fail the load.
- `${CLAUDE_PLUGIN_ROOT}` for bundled scripts (replaced on every update); `${CLAUDE_PLUGIN_DATA}` for writable state (one folder per plugin, shared by all projects, survives updates). Local MCP servers: bundle them with all runtime dependencies (single-file build or committed `node_modules`; no install step runs on plugin load) and run with `node ${CLAUDE_PLUGIN_ROOT}/servers/x.js`, not `npx -y <pkg>`. Codex sets `PLUGIN_ROOT`/`PLUGIN_DATA`, plus the Claude names for hook commands only; in Codex `mcp.json` use `${PLUGIN_ROOT}`.
- Skill instructions say "the model"/"Claude" carefully: OpenAI review wants provider-neutral wording unless product-specific.
- claude.ai frontmatter allowlist and chat rewrites → `skill-creator-v2` `references/claude-ai-compat.md`.
- LSP plugins ship config, not the server: the binary must be on PATH where Claude Code runs. Chat never runs LSP.

## OpenAI-specific tooling

For ChatGPT/Codex plugin work, load `references/openai-kit/plugin-building.md`
and its focused MCP Apps references. Original OpenAI Dev Kit tools are retained
as `scripts/scaffold_plugin.py`, `scripts/scaffold_node_ext_apps.mjs`, and
`scripts/validate_plugin.py`. Verify current requirements with `docs-lookup`
(`openai-docs`, falling back to official pages if unavailable) before
scaffolding. This is one cross-provider plugin development skill, not a second
OpenAI-only skill.

## Verify

1. JSON parses; every referenced path exists; skill `quick_validate` (skill-creator-v2).
2. `claude plugin validate <dir>` (authoritative; runs in the chat sandbox too, no sign-in needed; `--profile directory` for directory rules), then `claude plugin eval` if the plugin has evals (needs a signed-in CLI).
   Grok: `npm i -g @xai-official/grok` (or a scratch folder outside the plugin + `npx grok`), `grok plugin validate <dir>`, then `grok plugin marketplace add <repo>` + `grok plugin install <name>@<market> --trust` + `grok inspect --json` and read `provides.mcpServers`: `validate` passes even when no server loads.
3. MCP URLs answer `initialize` (see `mcp-dev` probe).
4. Zip with the plugin folder contents at archive root (≤5,000 files, ≤200 MB); deliver; user uploads in Customize → Plugins (account) — it syncs to Claude Code next session. Public Git repo with a marketplace → **Add > Add marketplace** instead: updates arrive by themselves, no ZIPs (≤25 marketplaces; GitHub, public GitLab/Bitbucket).

Component deep dives (commands, agents, hooks, userConfig, marketplaces): `references/claude-code.md`.
