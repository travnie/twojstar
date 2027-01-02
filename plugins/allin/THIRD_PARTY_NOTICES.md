# Third-party notices

Every skill is Apache-2.0, following its Anthropic and OpenAI Dev Kit sources, and keeps its own `LICENSE.txt`. `mcp-dev` also condenses MIT-licensed material from the MCP ext-apps project, attributed below. Attribution for each skill is below or in its own `NOTICE.md`.

## `mcp-dev`

Condensed from Anthropic **mcp-server-dev** (Apache-2.0) and the MCP **ext-apps** plugin (MIT, modelcontextprotocol/ext-apps), re-verified 2026-11 against modelcontextprotocol.io (spec 2026-07-28 changelog, MCP Apps), claude.com/docs/connectors (auth, review criteria) and developers.openai.com/plugins (MCP Apps compatibility, `_meta` reference). Old version pins (ext-apps 1.2.2, spec 2025-11-25 as latest) dropped. `scripts/mcp_probe.py` is original.

search/fetch standard, MCP Apps archetypes, stateful-widget patterns and the validation ladder adapted from travnie's `openai-dev-kit` (`chatgpt-plugin-builder`, Apache-2.0), re-checked against developers.openai.com 2026-11.

`references/evals.md` condenses Anthropic `mcp-builder` `reference/evaluation.md`; `scripts/eval/` is its harness (Apache-2.0, `anthropics/skills@683bc88`) with twojstar's local fixes, and the stale default model replaced by a required `-m`.

SDK v2 traps (codemod, Zod ^4.2, `register*`, per-request server) checked against Anthropic `mcp-builder` (`anthropics/skills@ca45fc4`, Apache-2.0) on 2026-11-13; WebMCP bridge from ext-apps v2.1.0 (MIT). Upstream check 2026-12-04: `mcp-builder`, Anthropic `mcp-server-dev`/`plugin-dev`/`mcp-tunnels` and ext-apps unchanged since; Skills-over-MCP note gains official TS SDK 2.4.0 support. Upstream check 2027-01-02: `mcp-builder` and `skill-creator` unchanged; host matrix, auth types and Events re-checked against claude.com/docs, code.claude.com/docs and modelcontextprotocol.io.

## `plugin-dev`

Condensed from Anthropic **plugin-dev** (Apache-2.0) and re-verified 2026-11 against code.claude.com/docs, claude.com/docs (platform support matrix) and developers.openai.com/plugins (Agent Plugins, Codex overlay, submission rules). Stale enumerations (hook events, manifest fields) replaced by routing to the live docs MCPs. Rewritten, not verbatim.

`.app.json` / private-install flow and submission limits in `references/openai.md` adapted from travnie's `openai-dev-kit` (`chatgpt-plugin-builder`, Apache-2.0).

`references/claude-api.md` is a pointer sheet distilled from Anthropic's `claude-api` skill (`anthropics/skills@719bc4d`, Apache-2.0, resynced 2027-01-02) `SKILL.md` drift table, `shared/live-sources.md` and `shared/api-version-migration.md`.

## OpenAI Dev Kit (`plugin-dev`, `docs-lookup`)

OpenAI Dev Kit builder scripts and reference material (Apache-2.0) retained
under existing skills. Licenses: `skills/plugin-dev/LICENSE.txt`,
`skills/plugin-dev/NOTICE.md`,
`skills/plugin-dev/references/openai-kit/LICENSE.txt`,
`skills/plugin-dev/references/openai-kit/THIRD_PARTY_NOTICES.md`, and
`skills/docs-lookup/references/openai-dev/LICENSE.txt`.

## Remote MCP servers

Referenced by URL in `mcp.json`, not redistributed: `claude-code-docs` (https://code.claude.com/docs/mcp), `claude-ai-docs` (https://claude.com/docs/mcp), `claude-platform-docs` (https://platform.claude.com/docs/mcp), `mcp-docs` (https://modelcontextprotocol.io/mcp), `openai-docs` (https://developers.openai.com/mcp), `xai-docs` (https://docs.grok.com/api/mcp).

