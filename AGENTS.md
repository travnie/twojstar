## Monorepo map

Independent projects, each with its own manifests, docs and workflows. Start at the entry doc.

| Dir | What | Entry |
| --- | --- | --- |
| `addons/` | Audacity, foobar2000, Paint.NET, Obsidian Remotely Save extensions | `addons/README.md` |
| `benches/` | Codebench, Docbench, Streambench Workers (one npm workspace) | `benches/AGENTS.md` |
| `docs/` | `CODEOWNERS`; plugin privacy, support, terms | `docs/plugins/` |
| `feedboard/` | Windows 11 Widgets feed board (WinUI) | `feedboard/README.md` |
| `intent-keyboard/` | Kotlin Multiplatform intent engine: Android, desktop, iOS | `intent-keyboard/README.md` |
| `pets/` | `gptomek`, `loopling` desktop pets | each pet's `README.md` |
| `plugins/` | AI agent plugins; registry `.agents/plugins/marketplace.json` (`.claude-plugin/` is generated) | `plugins/README.md` |
| `spacemolt/` | `smx` CLI wrapper, hosted gateway Worker, admiral | `spacemolt/AGENTS.md` (+ `spacemolt/smx/AGENTS.md`) |
| `weather-feed/` | weather.bartek.lol Worker | `weather-feed/README.md` |
| `xiaomi-adb-tools/` | JavaFX adb/fastboot desktop tool | `xiaomi-adb-tools/README.md` |

CI: `.github/workflows/`, mostly one per project.

## Code Review Rules

- Avoid repeating what's already covered by CI checks, linting etc.

## Claude Code sessions

These rules apply to Claude Code sessions, not general repository development. SpaceMolt play rules below apply only when `$SPACEMOLT_USER` is configured.

- Claude Code cloud sessions: hooks and settings live in the environment setup script, not in this repo (`.claude/` is gitignored).

### SpaceMolt play (only when `$SPACEMOLT_USER` is configured)

- Follow `spacemolt/AGENTS.md` and read `plugins/spacemolt/skills/spacemolt/SKILL.md` before playing.
- Play only the character in `$SPACEMOLT_USER`. Never switch to another character on the account.
- Prefer the smx profile prepared by the session hook; verify the active character with `smx status`.
- Outside cloud sessions, if the local smx/backend path is unavailable, use the official gameplay MCP configured for the workspace. When `$SPACEMOLT_USER` and `$SPACEMOLT_PASSWORD` are provided, authenticate through the MCP's supported login action if needed, then verify live status belongs to `$SPACEMOLT_USER` before acting. If that login path is unavailable, follow the live MCP auth schema rather than inventing another route.
- The password goes only into the official login call or `smx profile login --password-stdin`. Never print, commit or log it.
- At session end, write one concise Markdown mission-log entry to the character-specific Anchor folder `Home/Claude/SpaceMolt/<$SPACEMOLT_USER>`: goal, actions, result, credits and next step. Create the folder if missing. Keep the in-game captain log current when useful. If Anchor is unavailable, say so in the final response instead of silently dropping the log.
- Never read or edit another character's notes as this character's state.

#### Cloud sessions (scheduled play)

- The environment's session-start hook (cloud setup script, not this repo) installs `smx`, fetches the official backend (mirror release, else source build) and logs in profile `claude` from env. Play through `smx`; check `smx backend status` and `smx status`.
- Never read, echo or pass `SPACEMOLT_PASSWORD` yourself here; only the hook uses it (auto mode blocks it anyway), so password-based MCP login is out.
