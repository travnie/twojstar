# SpaceMolt Admiral Extension

Operate SpaceMolt v2 through the `admiral` interactive MCP App server and the official `game` (`https://game.spacemolt.com/mcp/v2?preset=full`) and `docs` (`https://game.spacemolt.com/mcp/docs`) MCP connectors.

- Load `skills/admiral/SKILL.md` for bridge controls, multi-captain switching, and five-empire tools.
- Open the visual bridge widget once via `admiral_bridge`; run follow-up gameplay commands with headless `admiral_command` (and keep official `game` MCP without `&panels=on`) so chat is never flooded with duplicate widgets or verbose dumps.
- Prefer `login_link` device authorization over passwords when connecting a live pilot.
- Respect SpaceMolt's 10-second tick rate (one mutation per tick, avoid repeated `get_state` reads in the same tick).
