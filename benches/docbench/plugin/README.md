# Docbench plugin foundation

Portable Agent Plugins 1.0 package for Docbench.

First stage is intentionally **skills-only**: packages the local-first file workflow and listing metadata without pretending a ChatGPT file entrypoint or MCP server already exists.

Future MCP App/file-entrypoint work tracked in [`CHATGPT_PLUGIN.md`](CHATGPT_PLUGIN.md). When a real host-integrated runtime exists, add `mcp.json` here and keep this package as the single plugin surface rather than creating a parallel wrapper.

Repository marketplace at `.agents/plugins/marketplace.json` exposes this folder for local authoring and testing.

## Install

- **Claude Code:** `/plugin install docbench --marketplace travnie/twojstar`
- **claude.ai, ChatGPT, Codex:** install from the directory listing once published, or zip this folder and upload as a custom plugin.
