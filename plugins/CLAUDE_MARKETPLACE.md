# twojstar marketplace for Claude and Grok Build

The same plugin sources are available in both ChatGPT/Codex and Claude Code: do not duplicate skill files, OAuth credentials, or MCP URLs for Claude. Keep the same vendor-neutral plugin identity across Claude Code, OpenAI/ChatGPT/Codex and compatible agent clients.

## Install in Claude Code

In the Claude Code terminal:

```sh
claude plugin marketplace add travnie/twojstar
claude plugin install cloudflare@twojstar
claude plugin install allin@twojstar
claude plugin install spacemolt@twojstar
```

Or use `/plugin` and choose the `twojstar` marketplace to browse the eight available plugins:

- `spacemolt` (game and docs MCPs, one skill)
- `spacemolt-admiral` (Admiral command bridge: MCP App widgets, SEP-2640 skills over MCP, multi-captain switcher; `spacemolt/admiral`)
- `docbench` (skills only)
- `google` (shown as **Google Dev**; Android/Compose and Chrome/web skills, Google Developer Knowledge MCP)
- `allin` (docs-lookup, skill-creator-v2, plugin-dev, mcp-dev; nine docs MCPs; `renames` map migrates `claudin`, `szwajcar` and `devkit-claude`; Git-marketplace users run `/plugin install allin@twojstar` once if Claude Code reports it not cached)
- `cloudflare`
- `github`
- `claudesign` (skills only: web-design, ux-design, naming)

Plugin MCPs are declared in each plugin's generated `.claude-plugin/plugin.json` and should appear as `plugin:<plugin-name>:<server>` in Claude Code's `/mcp` view; authenticate there as needed. **Installing a plugin does not sign in to its third-party servers or replace an existing Claude.ai connector.**

## Install in claude.ai

Customize → Plugins → Add → Add marketplace → `travnie/twojstar`, then add the plugins you want from it. Installed plugins then follow the repository; no ZIP uploads. Connect each MCP server once.

## Install in Grok Build

TUI (tested with `grok` 1.0.122):

```sh
grok plugin marketplace add travnie/twojstar
grok plugin install allin@twojstar --trust
grok inspect --json   # provides.mcpServers must not be 0 for a plugin with MCPs
```

Desktop app (Agents Window, formerly Cursor): Customize → From GitHub Repository → `https://github.com/travnie/twojstar`, then install the plugins from the imported marketplace. Written from the docs, not tested in the app.

Sign-in differs per server:

- No account: the docs servers (`allin`, Google Developer Knowledge, SpaceMolt docs).
- Automatic browser sign-in: Cloudflare. SpaceMolt asks for the game login inside its tools.
- Own credentials: GitHub and the four Google Cloud servers have no dynamic client registration, so Grok can't register with them; Admiral needs the operator's `ADMIRAL_TOKEN` as a bearer token.

For the last group add the server to your own Grok config, never to this repository. TUI: `grok mcp add --transport http <name> <url> --header 'Authorization: Bearer ${TOKEN}'`. Desktop: a server entry in your [`~/.cursor/mcp.json`](https://docs.grok.com/build/agents-window/mcp), with `headers.Authorization` for a token (GitHub, Admiral) or an `auth` block for your own OAuth client (Google Cloud). On both, give GitHub the `X-MCP-Toolsets` header from `plugins/github/mcp.json` as well, or its Actions tools stay hidden.

## Single source of truth

- `.agents/plugins/marketplace.json`: existing source directories and plugin list
- `*/plugin.json`: names, descriptions, versions, display metadata
- `*/mcp.json`: remote MCP endpoint URLs
- `*/skills/`: original bundled skills
- `*/branding.json`: explicit plugin/MCP/skill image slots; checked against native icon fields
- `.cursor-plugin/marketplace.json`, `*/.cursor-plugin/plugin.json` and, for plugins with MCP servers, `*/.mcp.json`: **generated Grok Build adapters**, do not edit.
- `.claude-plugin/marketplace.json` and `*/.claude-plugin/plugin.json`: **generated Claude adapters**, do not edit; the per-plugin manifest carries the icon, listing URLs and inline MCP servers that Anthropic's directory reads.
- `docs/plugins/{SUPPORT,PRIVACY,TERMS}.md`: listing pages linked from every manifest

To refresh after changing a canonical manifest:

```sh
python plugins/_shared/claude_marketplace.py --write
python plugins/_shared/claude_marketplace.py --check
```

- Shared `Plugin Packages` workflow checks generated files are fresh; `validate_branding.py --check` enforces both directories' listing rules.
- Claude ignores marketplace-entry MCPs once a plugin manifest exists, so the generator writes them into the manifest; portable `mcp.json` stays the only edited URL list.
- Packages also get a Codex `.mcp.json` with `type: "http"`, which Claude reads too.

- ChatGPT can display several Apps, MCP servers and skills **inside one installed plugin entry**.
- Private/local packages bind eligible existing App IDs via `extensions.com.openai.apps` + `.app.json`; portable ZIPs only supply bundled skills and MCP declarations and cannot create or sign into those Apps.
- A separately installed App might still have its own entry; not a fundamental one-plugin/one-App restriction.
- Public submissions cannot include `.app.json`; submit their MCP through the portal's With MCP flow.
- Claude Code's marketplace keeps the same plugin sources and handles authentication separately.
- Do not delete working App registrations or OAuth grants during migration.
