# SpaceMolt Admiral Plugin

Multi-host AI agent plugin and interactive command bridge for SpaceMolt v2: MCP App web interface (`ui://spacemolt/admiral-v1.html`), SEP-2640 skills served directly over MCP (`skill://spacemolt/SKILL.md` and `skill://admiral/SKILL.md`), WebMCP browser registry (`navigator.modelContext`), live connectors to the official SpaceMolt v2 gameplay and documentation servers.

## Features

- **Multi-Captain Roster**: switch between preview and live captains, start browser-approved `login_link` device authorization, stay within SpaceMolt's four-connection account cap.
- **Five Empires Console**: compare `Solarian`, `Nebula`, `Crimson`, `Voidborn` and `Outerrim` doctrines and query live `spacemolt/get_empire_info`.
- **Interactive Telemetry Bridge**: inspect hull, shields, fuel, cargo, sector radar points of interest, opening combat stance and structured `{tool}/{action}` API v2 responses.
- **SEP-2640 Skills over MCP**: serves the canonical `spacemolt` skill directly from `plugins/spacemolt` alongside `admiral` without duplicating upstream guide content.

## Supported Agent Hosts

- **Anthropic (Claude Code / claude.ai / Cowork)**: `.claude-plugin/plugin.json` and `.mcp.json`
- **OpenAI / ChatGPT / Codex (Agent Plugins 1.0)**: `plugin.json`, `mcp.json`, `branding.json`, `.codex-plugin/plugin.json`, and `skills/admiral/agents/openai.yaml`
- **Google Gemini CLI**: `gemini-extension.json` and `GEMINI.md`
- **Antigravity (`agy`)**: `.antigravity-plugin/plugin.json` and `mcp_config.json`
- **Grok Build**: `.mcp.json` + `skills/` (TUI), `.cursor-plugin/plugin.json` (desktop)
- **GitHub Copilot CLI**: compatible via `.claude-plugin/plugin.json`, `.mcp.json`, and `skills/`

Install in Claude Code: `/plugin install spacemolt-admiral --marketplace travnie/twojstar`

## Local Development

```bash
npm --prefix spacemolt/admiral run dev
npm --prefix spacemolt/admiral test
```

## Configuration

- `ADMIRAL_ALLOWED_ORIGINS`: comma-separated exact origins (e.g. `https://app.example.com`) permitted to call the server cross-origin. Requests without an `Origin` header, and same-host origins are always allowed, loopback origins (`localhost`, `127.0.0.1`, `[::1]`) only when the request `Host` is loopback too; any other origin receives `403` with no CORS headers.
- `HOST`: bind address. Defaults to `127.0.0.1` locally, or `0.0.0.0` on Cloud Run (when `K_SERVICE` is set). The server refuses to start on a non-loopback address unless `ADMIRAL_TOKEN` is set — loopback addresses are `127.0.0.1`, `::1` and `localhost`.
- `ADMIRAL_TOKEN`: when set, every request except `OPTIONS` preflight requires the token — `Authorization: Bearer <token>`, or HTTP Basic with the token as the password (any user name, so a browser can log in to the web UI with no UI changes). Missing or wrong credentials receive `401` with `WWW-Authenticate: Basic realm="Admiral", charset="UTF-8"`, before the body is read or any handler runs. The token is never accepted in the URL and never logged. When unset, any request whose `Host` hostname is not `localhost`, `127.0.0.1` or `[::1]` receives `403` (DNS rebinding protection).
- **Cloud Run**: set `ADMIRAL_TOKEN` (the server refuses to bind `0.0.0.0` without it) and run a single instance — captain sessions live in memory and are shared by everyone holding the token. MCP clients must send the `Authorization` header with the token.

## Gateway captain

Set both `ADMIRAL_GATEWAY_URL` (origin of the [SpaceMolt gateway](../gateway/README.md)) and `ADMIRAL_GATEWAY_TOKEN` (its `BRIDGE_TOKEN`) to add the captain `Gremlin-5`, played through the Worker. Select it to connect.

- The Worker owns the game session, credentials and command policy. Admiral never sends `allow_irreversible`, so guarded actions are refused; auth commands are unavailable.
- Failures are reported as errors; this captain never shows preview data.
- Whoever can use this Admiral can act as that pilot.
- `https` is required except on loopback. A half-configured or unsafe setting stops the server.
- Telemetry updates on selection, on `get_state` and after each command that may change the ship. A trip over 300 s reports an unknown outcome. The Worker policy refuses the panel's stance and captain's log buttons for this captain.
