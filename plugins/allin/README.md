# AllIn

<img src="assets/icon.svg" width="96" alt="AllIn">

Live official docs for Claude Code, claude.ai/Cowork, the Claude API, MCP, the Agent Client Protocol, OpenAI/Codex and xAI/Grok - looked up, not remembered. Builder skills for plugins, MCP servers and skills; replaces Anthropic's `plugin-dev` and `mcp-server-dev` and the MCP `mcp-apps` plugin (stale pins: hook list, manifest fields, ext-apps 1.x, pre-2026 spec).

## Just want answers

- Install and ask: "how do Claude Code hooks block a tool call?", "does Cowork run plugin agents?", "what changed in the MCP 2026-07-28 spec?".
- `docs-lookup` picks the right server, reads the full page, answers with the link.
- Builder skills: same connector-first route (these nine, plus GitHub, Microsoft Learn, Cloudflare or Context7 when connected); WebFetch fallback only when no connector covers the site or it fails.

| Docs MCP (public, authless) | Covers |
|---|---|
| `claude-code-docs` - `https://code.claude.com/docs/mcp` | Claude Code: CLI, settings, hooks, subagents, skills, plugins, LSP, Agent SDK |
| `claude-ai-docs` - `https://claude.com/docs/mcp` | claude.ai/Cowork features, plugins & skills, surface support matrix, connectors, directory review |
| `claude-platform-docs` - `https://platform.claude.com/docs/mcp` | Claude API, SDK reference, Managed Agents, models |
| `mcp-docs` - `https://modelcontextprotocol.io/mcp` | MCP spec revisions, SDKs, extensions (Apps, Skills), Inspector |
| `acp-docs` - `https://agentclientprotocol.com/mcp` | Agent Client Protocol (editor ↔ coding agent): spec v1/v2, libraries, registry, RFDs |
| `openai-docs` - `https://developers.openai.com/mcp` | OpenAI API, Codex/ChatGPT plugins, Agent Plugins manifest, Apps SDK |
| `xai-docs` - `https://docs.grok.com/api/mcp` | Grok Build (plugins, skills, hooks, MCP, CLI) and the xAI API |
| `mdn-docs` - `https://mcp.mdn.mozilla.net/` | MDN Web Docs (HTML, CSS, JS, Web APIs, HTTP) and browser compatibility data; experimental at Mozilla |
| `google-developer` - `https://developerknowledge.googleapis.com/mcp` | Google developer docs: Android, Chrome, Firebase, Flutter, Gemini API, Cloud. Tools: `search_documents`, `get_documents`. `answer_query` needs an API key or OAuth, so anonymous use is search + get |

`openai-docs` is OpenAI's official docs endpoint. Verify connection reuse or registered App bindings in the target host.

## Building something

| Skill | What it does |
|---|---|
| `plugin-dev` | Surface matrix (chat/Cowork/Code/Codex/Grok Build), portable layout, gotchas, Claude Code component shapes, Claude→OpenAI conversion, other hosts (Grok Build, Copilot CLI, Antigravity, Gemini CLI, M365 Cowork) |
| `mcp-dev` | Deployment choice, tool design + directory rules, OpenAPI wrapping, OAuth (CIMD/DCR), MCP Apps (standard vs `window.openai`), Skills over MCP, MCPB, submission; `skills/mcp-dev/scripts/mcp_probe.py` probes any remote server (both spec eras) and lints annotations |
| `skill-creator-v2` | Skill lifecycle hub: need-a-skill check, index reconcile, create/edit, evals + viewer + benchmark, description optimization (`claude -p`, Claude Code), OpenAI `agents/openai.yaml`, claude.ai compat audit, `quick_validate` / `package_skill`. Standalone copy: uninstall it |

## Surfaces

- [Code Mode](skills/mcp-dev/references/code-mode.md): client-side composition, server-side tradeoffs.
- [OpenAI MCP Extensions](skills/mcp-dev/references/openai-extensions.md): host support, navigation, forms, mentions, annotations.
- **claude.ai chat / Cowork:** skills + the nine remote MCPs; the sandbox runs `mcp_probe.py` against public URLs.
- **Claude Code:** same, plus `claude plugin validate`, Inspector, local servers, MCPB packing.
- **Codex / ChatGPT:** `.codex-plugin/plugin.json` overlay; skills are provider-neutral where it matters.
- **Antigravity:** `agy plugin import claude` or the `.antigravity-plugin/` + `mcp_config.json` overlay from the account build; **Gemini CLI:** needs a `gemini-extension.json`. Neither overlay is kept in this repo: both would duplicate the `mcp.json` URL list.
- **Grok Build TUI, Copilot CLI:** load this plugin from the Claude marketplace; the TUI needs the generated `.mcp.json` for MCP servers.
- **Grok Build desktop (Agents Window, formerly Cursor):** generated `.cursor-plugin/plugin.json`; import the repo in Customize → From GitHub Repository.

Hosts without a bundled MCP (GitHub Copilot, Antigravity, M365): docs fetched from their official sites; GitHub and Microsoft Learn connectors used only if the session already has them.

Related, not duplicated: `skill-creator-v2` (SKILL.md authoring, packaging, claude.ai compat), built-in `plugin-authoring` (mods), `product-self-knowledge` (plans, pricing), `cloudflare` (Worker hosting).

Sources and licenses: each skill's `NOTICE.md` / `LICENSE.txt`.

OpenAI/Codex material: focused API/Codex workflows in `skills/docs-lookup/references/`; OpenAI scaffolds and validator in `skills/plugin-dev/scripts/`; build and MCP Apps reference notes in `skills/plugin-dev/references/openai-kit/`.

## twojstar package

Canonical source here is the portable `plugin.json` + `mcp.json` + `skills/`; the Claude, Grok Build and Codex adapters are generated (`plugins/_shared/`).

```sh
python -m pip install -r plugins/_shared/requirements.txt
python plugins/_shared/package_plugin.py plugins/allin /tmp/allin.zip
```

Claude Code: `/plugin install allin@twojstar` (after `/plugin marketplace add travnie/twojstar`); the generated `renames` map migrates `devkit-claude`/`claudin`/`szwajcar` installs (run the install command once if it reports the plugin not cached). Codex has no rename map: uninstall the old ID, install `allin@twojstar`.

## Links

https://claude.com/docs
https://code.claude.com/docs
https://learn.chatgpt.com
https://developers.openai.com
https://help.openai.com
https://docs.grok.com
