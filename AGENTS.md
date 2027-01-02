## Monorepo map

Independent projects; start at the entry doc.

| Dir | What | Entry |
| --- | --- | --- |
| `addons/` | Audacity, foobar2000, Paint.NET, Obsidian Remotely Save extensions | `addons/README.md` |
| `feedboard/` | Windows 11 Widgets feed board (WinUI) | `feedboard/README.md` |
| `klawa/` | Kotlin Multiplatform intent engine: Android, desktop, iOS | `klawa/README.md` |
| `pets/` | `gptomek`, `loopling` desktop pets | `pets/gptomek/README.md`, `pets/loopling/README.md` |
| `plugins/` | AI agent plugins; registry `.agents/plugins/marketplace.json` (`.claude-plugin/`, `.cursor-plugin/` and plugin `.mcp.json` are generated) | `plugins/README.md` |
| `spacemolt/` | `smx` CLI wrapper, hosted gateway Worker, admiral | `spacemolt/AGENTS.md` (+ `spacemolt/smx/AGENTS.md`) |
| `xiaomi-adb-tools/` | JavaFX adb/fastboot desktop tool | `xiaomi-adb-tools/README.md` |

## Claude Code sessions

- Claude Code cloud sessions: hooks and settings live in the environment setup script, not in this repo (`.claude/` is gitignored).

## SpaceMolt play (when `$SPACEMOLT_USER` is configured)

- Follow `spacemolt/AGENTS.md` and read `plugins/spacemolt/skills/spacemolt/SKILL.md` before playing.
- Play only your character `$SPACEMOLT_USER`. Never switch to another character on the account.
- Prefer the smx profile prepared by the session hook; verify the active character with `smx status`.
- Outside cloud sessions, if the local smx/backend path is unavailable, use the official gameplay MCP configured for the workspace. When `$SPACEMOLT_USER` and `$SPACEMOLT_PASSWORD` are provided, authenticate through the MCP's supported login action if needed, then verify live status belongs to `$SPACEMOLT_USER` before acting. If that login path is unavailable, follow the live MCP auth schema rather than inventing another route.
- The password goes only into the official login call or `smx profile login --password-stdin`. Never print, commit or log it.
