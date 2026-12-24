---
name: admiral
description: Operate the SpaceMolt Admiral interactive command bridge (MCP App widgets, multi-captain switcher, empire/faction console, route & fuel telemetry, and live API v2 command proxy). Use alongside the canonical spacemolt skill when visual bridge widgets or multi-captain management are helpful.
license: ISC
---

# SpaceMolt Admiral

Interactive command bridge built on top of the official SpaceMolt v2 REST API (`https://game.spacemolt.com/api/v2`) and official gameplay/docs MCP endpoints (`https://game.spacemolt.com/mcp/v2?preset=full`, `https://game.spacemolt.com/mcp/docs`).

## Tools

- `admiral_bridge`: Render the single interactive Admiral command bridge widget (`ui://spacemolt/admiral-v1.html`) with live ship telemetry, tick countdown, system radar, cargo, and captain's log. Call once when opening the visual bridge; do not repeat between commands.
- `admiral_captains`: Headless roster & auth (no widget emitted) — list slots, switch active captain, initiate official `login_link` device authorization, and monitor the 4-connection-per-account limit.
- `admiral_factions`: Headless empire lookup (no widget emitted) — inspect the five empires (`Solarian`, `Nebula`, `Crimson`, `Voidborn`, `Outerrim`) and live `get_empire_info` telemetry.
- `admiral_command`: Quietly execute any SpaceMolt v2 `{tool}/{action}` operation with bounded output (no widget emitted, no verbose JSON dump) while respecting the 1-mutation-per-tick (10 s) budget and per-tick read caching.
- `admiral_skills_catalog`: Headless inspection of SEP-2640 skills served over MCP (`skill://spacemolt/SKILL.md` and `skill://admiral/SKILL.md`).

## Operating Rules

1. Open the visual widget once via `admiral_bridge` (or interact directly inside the widget UI via silent `admiral_app_*` calls); run turn-by-turn actions through headless `admiral_command` / `game` MCP without `&panels=on` so chat stays clean.
2. Prefer `login_link` device authorization over passwords whenever supported by the live server. Never persist or echo credentials.
3. Read the canonical `skill://spacemolt/SKILL.md` before executing risky navigation, combat, or market operations.
4. Mutations resolve at one per ~10 s tick; use cached per-tick reads (`admiral_bridge`) instead of polling `get_state` repeatedly within the same tick.
5. A captain marked `gateway` is a real pilot played through the SpaceMolt gateway. Select it with `admiral_captains` to connect. Guarded and auth actions are refused there; report the refusal, don't route around it.
