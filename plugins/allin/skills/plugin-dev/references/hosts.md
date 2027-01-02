# Other agent hosts

How a default-layout plugin (`.claude-plugin/` + `.codex-plugin/` + `.mcp.json` + `skills/`) lands outside Claude and Codex. Checked 2026-11 against each vendor's docs; Antigravity and Grok Build (docs + CLI 1.0.122) re-checked 2027-01-02.

## Where to look things up

Only `xai-docs` and `google-developer` ship in this plugin. For the rest, **don't assume a connector exists**: if the session's tool list happens to have it, use it; otherwise WebFetch the official pages. Mention the connector to the user as an optional faster path, nothing more.

| Host | Official docs | Optional connector, if the user has it |
|---|---|---|
| Grok Build TUI / desktop (formerly Cursor) | docs.grok.com/build, docs.grok.com/build/agents-window | `xai-docs` (bundled) |
| GitHub Copilot CLI / cloud agent / VS Code | docs.github.com/en/copilot (`cli-plugin-reference`, `add-skills`) | GitHub MCP `github_support_docs_search` |
| Google Antigravity (`agy`, App, IDE) | antigravity.google/docs (`plugins`, `build-plugins`, `skills`, `mcp`, `hooks`) | `google-developer` (bundled; `developerknowledge.googleapis.com/mcp`) |
| Gemini CLI | geminicli.com/docs (`extensions/reference`, `cli/skills`) | `google-developer` (bundled) |
| Microsoft 365 Copilot / Copilot Cowork | learn.microsoft.com/microsoft-365-copilot/cowork/cowork-plugin-development | Microsoft Learn MCP `learn.microsoft.com/api/mcp` |

## Compatibility at a glance

| Host | Reads Claude plugin as-is? | What to add for a clean fit |
|---|---|---|
| Grok Build TUI (`grok`) | **Yes** — marketplaces, plugins, skills, MCP, agents, hooks, `CLAUDE.md` | `.mcp.json` when a root `plugin.json` exists (trap below); optional `metadata.short-description` |
| Grok Build desktop = Agents Window, formerly Cursor | Skills, rules, hooks from `.claude/` yes; plugins need their own manifest | `.cursor-plugin/plugin.json` (`name`; `logo`, `displayName`, `category`, `mcpServers: "./.mcp.json"`; unknown keys rejected, `author` only `name`/`email`) **or** root Agent Plugins `plugin.json` + `mcp.json`. Repo import needs `.cursor-plugin/marketplace.json` (`name`, `owner`, `plugins[].{name,source,description}`) |
| Copilot CLI | **Yes** — legacy manifest search order `.plugin/` → root → `.github/plugin/` → `.claude-plugin/plugin.json`; `.mcp.json`, `hooks/hooks.json`, `agents/` (`*.agent.md`), `skills/`; marketplaces incl. `.claude-plugin/marketplace.json` | nothing. A root Agent Plugins `plugin.json` (`$schema` 1.0.0/1.1.0) **wins** and switches to strict mode: skills + root `mcp.json` only, Copilot extras under `com.github.copilot/` — don't add one casually |
| Antigravity | Skills yes; plugin via **`agy plugin import claude`** (MCP, skills, subagents, instructions from `~/.claude/plugins/` or a path) or an overlay | A root Agent Plugins `plugin.json` (`$schema` 1.0.0; 1.1.0 in the App only) + `mcp.json` now loads natively. Native: `.antigravity-plugin/plugin.json` (`$schema` `antigravity.google/schemas/v1/plugin.json`; wins over root `plugin.json`) with `displayName` (no Claude/Gemini/Antigravity/Cursor prefix, no "Plugin"/"MCP" suffix), `logo` (square ≥128 px, svg/png), `suggestedPrompts` (≤3). native MCP only from root `mcp_config.json` (`mcpServers.<n>.serverUrl`, alias `url`; `.mcp.json` always ignored, `mcp.json` read only in Agent Plugins mode); hooks in root `hooks.json`; `rules/`; validate `agy plugin validate` (`--strict` turns expected other-host warnings into failures in a multi-host repo) |
| Gemini CLI (Google steers users to Antigravity CLI: `agy plugin import gemini`) | Skills yes; plugin no | `gemini-extension.json` (`name` = dir name, `version`, `description`, `mcpServers`, `contextFileName`, `settings[]` for env vars); skills in `skills/`, hooks `hooks/hooks.json`, agents `agents/` (preview), commands as TOML |
| M365 Copilot Cowork | Treats the Claude layout as the superset | convert with `atk import openplugin --path ./plugin --privacy-url … --terms-url …` (or `wiqd plugin import`) for the M365 store |

## Multi-host package (worked example: the account build of `allin`)

```
allin/
├── .claude-plugin/plugin.json        # Claude; also read by Copilot CLI, Grok
├── .codex-plugin/plugin.json         # Codex/ChatGPT overlay
├── .cursor-plugin/plugin.json        # Grok Build desktop
├── .antigravity-plugin/plugin.json   # Antigravity overlay (displayName, logo, suggestedPrompts)
├── gemini-extension.json             # Gemini CLI (mcpServers with httpUrl)
├── .mcp.json                         # Claude/Codex/Copilot/Grok: type http + url
├── mcp_config.json                   # Antigravity: serverUrl (no type)
└── skills/  assets/  README.md
```

Three MCP files, one server list: change them together (`.mcp.json` `type`+`url` / Gemini `httpUrl` / Antigravity `serverUrl`) — or keep one portable `mcp.json` and generate the rest at packaging. Gemini's `name` must equal the install directory name. A root Agent Plugins `plugin.json` wins in Copilot, Codex and Grok's TUI and changes what they read: add it only together with both `mcp.json` and `.mcp.json`.

## Cross-host traps

- **Grok TUI + root `plugin.json` = no MCP.** Seen live (grok 1.0.122, 2027-01-02): a root `plugin.json` outranks `.grok-plugin/` and `.claude-plugin/`; then only `.mcp.json` or an `mcpServers` path/object in that root file count, portable `mcp.json` and inline servers in the Claude manifest are skipped silently. Without a root manifest, inline `mcpServers` in `.claude-plugin/plugin.json` load fine.
- **Grok sign-in needs dynamic client registration.** Servers without it (GitHub, Google Cloud) load but their tools don't work: the user adds their own entry with a token header (`grok mcp add … --header`, desktop `~/.cursor/mcp.json`) or, on desktop, an `auth` block with their OAuth client. A separate entry doesn't inherit the plugin's static headers.
- **Skill locations everyone reads:** `.agents/skills/` (project) and `~/.agents/skills/` (personal) — Copilot, Antigravity, Grok (TUI: personal only; desktop: both), Codex. `.claude/skills/` is also read by Copilot CLI, Visual Studio and Grok.
- **`allowed-tools` means different things:** Claude Code pre-approves; Copilot auto-allows (pre-approving `shell` is a real risk); Grok ignores it. Don't rely on it for safety or for permissions.
- **Names:** Antigravity rejects `name`/`displayName` starting with "Claude", "Gemini", "Antigravity", "Cursor" in its marketplace; Agent Plugins names allow `.` but not `--`/`..`. Keep plain kebab-case.
- **Env vars:** `${CLAUDE_PLUGIN_ROOT}` is aliased by Copilot (agent `mcp-servers`) and by Codex in hook commands only (Codex `mcp.json` needs `${PLUGIN_ROOT}`); Antigravity wants relative `./scripts/…` in hooks instead; Gemini uses `${extensionPath}`; Grok's TUI sets `GROK_PLUGIN_ROOT`; its desktop app expands `${CURSOR_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_ROOT}`, not the standard's `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`. Hook scripts that must run everywhere: resolve their own path (`$(dirname "$0")`).
- **MCP precedence differs:** Copilot = last loaded wins (a plugin overrides your same-named server); Gemini = `settings.json` wins over extensions; Grok = `config.toml` wins over `.mcp.json`/Claude configs. Use distinctive server names.
- **Remote MCP placeholders:** Copilot passes remote URLs/headers literally (no `${VAR}`); Grok and Gemini expand env vars. No secrets in URLs either way.

## Check per host

`claude plugin validate` · `grok inspect --json` after a real install (`validate` misses absent MCP servers) · `copilot plugin install ./dir` + `/skills list` · `agy plugin validate --strict ./dir` · `gemini extensions link .`.

# Grok Build detail

Re-check with `xai-docs` (`search_docs` → `get_doc_page` by slug, e.g. `build/features/skills-plugins-marketplaces`). Everything below is the **TUI** unless marked desktop. The unified CLI (`grok --version` ≥ 2, merges the old `grok` and `cursor-agent`) ships on its own channel; npm `@xai-official/grok` is still 1.x.

### Compatibility

Grok Build reads Claude Code marketplaces, plugins, skills, MCP configs, agents, hooks and `CLAUDE.md` / `CLAUDE.local.md` / `.claude/rules/` with zero config, plus `AGENTS.md` and `~/.agents/skills|commands/`. A house-layout plugin (`.claude-plugin/` + `.mcp.json` + `skills/`) works as-is — no `.grok-plugin/`. Don't add `.grok/` files unless something Grok-only is needed.

### xAI marketplace (`github.com/xai-org/plugin-marketplace`)

An index: a PR adds one entry to `.grok-plugin/marketplace.json` with `source: { source: "url", url, sha, path? }` (full 40-char `sha`; `path` = subfolder, so a monorepo works), `homepage`, `description`, `category`, brand-scoped `keywords`/`domains`; then `scripts/generate-plugin-index.py` and `scripts/validate-catalog.py`. `.claude-plugin/plugin.json` is accepted. A branded plugin from someone else's account (e.g. a personal `github` or `cloudflare` package) is treated as impersonation: submit only your own brands. The desktop marketplace is separate: cursor.com/marketplace/publish, manual review, open source only.

### Where it looks

| Thing | Paths |
|---|---|
| Skills | `./.grok/skills/` (walked to repo root), `~/.grok/skills/`, enabled plugins' `skills/`, `[skills] paths` in `~/.grok/config.toml` |
| Plugins | `./.grok/plugins/`, `~/.grok/plugins/`, `~/.grok/plugins/marketplaces/`, `[plugins] paths`, `--plugin-dir <PATH>` |
| Hooks | `~/.grok/hooks/*.json`, project `.grok/hooks/` (needs `/hooks-trust`), plugins, `.claude/settings.json`, `.cursor/hooks.json` |
| MCP | `~/.grok/config.toml` `[mcp_servers.<n>]`, project `.grok/config.toml` (walked to git root), then `~/.claude.json`, `.cursor/mcp.json`, project `.mcp.json` (lower priority; `[compat.claude] mcps = false` to disable) |
| Agents | `.grok/agents/`, `~/.grok/agents/` (+ Claude agents); personas = tone overlays only |

### Skill frontmatter differences

- Extra keys ignored, so portable SKILL.md is fine.
- Adds `when-to-use` (extra trigger phrases), `user-invocable` (literal `true` only; `false` hides from user **and** model), `paths` (gitignore globs, hidden until a matching file is touched).
- `allowed-tools` accepted but neither grants nor restricts. `model`, `effort`, `license`, `compatibility` accepted, not applied.
- `metadata.author` / `metadata.short-description` show in the UI — cheap win, set them.

### Hooks differences

- Events mirror Claude's names (SessionStart/End, UserPromptSubmit, Pre/PostToolUse, PostToolUseFailure, PermissionDenied, Stop/StopFailure, Notification, SubagentStart/Stop, Pre/PostCompact). Claude tool names (`Bash`, `Read`, `Edit`) map automatically in `matcher`.
- **`PreToolUse` and `UserPromptSubmit` block**: exit 2 or explicit `deny`/`block`. Timeouts, crashes, malformed output **fail open** unless the hook sets `"failClosed": true` (Claude spelling: `"onFailure": "block"`). Default timeouts: `PostToolUse`/`Stop`/`SubagentStop` 600 s, `UserPromptSubmit` 30 s, `SessionEnd` 1.5 s, rest (incl. `PreToolUse`) 5 s. Project hooks need `/hooks-trust`.
- Desktop: camelCase events in `hooks/hooks.json` (`beforeShellExecution`, `afterFileEdit`, …), plugin hooks are command-only; Claude-format hooks from `.claude/settings*.json` are mapped (no `Notification`/`PermissionRequest`).
- Handler types `command` and `http`. Env: `GROK_PLUGIN_ROOT`, `GROK_PLUGIN_DATA`, `GROK_HOOK_EVENT`, `GROK_SESSION_ID`, `GROK_WORKSPACE_ROOT`. `grok inspect` lists a Claude plugin's `hooks.json`; whether `${CLAUDE_PLUGIN_ROOT}` expands when it runs is still undocumented and untested.

### MCP config

`grok mcp add --transport http <name> <url> [--header "Authorization: Bearer ${TOKEN}"]`; OAuth runs a browser flow, tokens in `~/.grok/mcp_credentials.json`. `${VAR}` / `${VAR:-default}` expand in `url`, `command`, `args`, `env`, `headers` — secrets stay in env. Tools namespaced `<server>__<tool>`. `tool_timeout_sec` default 6000 (long blocking tools OK).

### Check

`grok inspect [--json]` (everything discovered + origin), `grok plugin validate`, `grok mcp doctor [name]`, stderr logs in `~/.grok/logs/mcp/<server>.stderr.log`. Claude flags accepted as aliases (`--allowedTools`, `--append-system-prompt`, `-p` headless); `grok agent stdio` runs it as an ACP agent.

### Grok as a model (xAI API)

Current model ids, pricing, structured outputs, prompt caching, multi-agent, Batch API: query `xai-docs` (`developers/models`, `developers/model-capabilities/text/*`, `developers/advanced-api-usage/*`). Also on Vertex AI and Microsoft Foundry. Don't hardcode model names — they rotate (e.g. `grok-4.7` as of 2026-11).
