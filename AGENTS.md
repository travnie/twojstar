## Monorepo map

Independent projects; start at the entry doc.

| Dir | What | Entry |
| --- | --- | --- |
| `addons/` | Audacity, foobar2000, Paint.NET, Obsidian Remotely Save extensions | `addons/README.md` |
| `benches/` | Codebench, Docbench, Streambench Workers (one npm workspace) | `benches/AGENTS.md` |
| `docs/` | `CODEOWNERS`; plugin privacy, support, terms | `docs/plugins/SUPPORT.md` |
| `feedboard/` | Windows 11 Widgets feed board (WinUI) | `feedboard/README.md` |
| `klawa/` | Kotlin Multiplatform intent engine: Android, desktop, iOS | `klawa/README.md` |
| `pets/` | `gptomek`, `loopling` desktop pets | `pets/gptomek/README.md`, `pets/loopling/README.md` |
| `plugins/` | AI agent plugins; registry `.agents/plugins/marketplace.json` (`.claude-plugin/` is generated) | `plugins/README.md` |
| `spacemolt/` | `smx` CLI wrapper, hosted gateway Worker, admiral | `spacemolt/AGENTS.md` (+ `spacemolt/smx/AGENTS.md`) |
| `weather-feed/` | weather.bartek.lol Worker | `weather-feed/README.md` |
| `xiaomi-adb-tools/` | JavaFX adb/fastboot desktop tool | `xiaomi-adb-tools/README.md` |

CI: `.github/workflows/`, mostly one per project.

## Code Review Rules

- Avoid repeating what's already covered by CI checks, linting etc.
