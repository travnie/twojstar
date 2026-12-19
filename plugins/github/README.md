# GitHub

Portable Agent Plugins 1.0 package combining the supplied `github-ops` skill with GitHub's hosted MCP server, `https://api.githubcopilot.com/mcp/`.

## Toolsets

One connector; `mcp.json` picks toolsets with the static header `X-MCP-Toolsets: default,actions,git,pull_requests,github_support_docs_search`. The server reads toolsets only from that header: a URL path takes one toolset, and there is no query parameter. Packaging carries the header into the Claude, Antigravity and Gemini configs. Verified on claude.ai 2026-12-19: the plugin connector sends it (53 tools instead of ~156 with `/x/all`). A host that drops it falls back to the default set (context, repos, issues, pull_requests, users).

## Install

- **Claude Code:** `/plugin install github --marketplace travnie/twojstar`
- **claude.ai, ChatGPT, Codex:** upload the `github` package built from this folder (see *Package*), or install it from the directory listing once published.

## Components

- `skills/github-ops/` — the supplied environment-first GitHub workflow and merge-gate reference, with narrow review-driven portability and safety fixes.
- `mcp.json` — the hosted Streamable HTTP MCP endpoint plus its toolset header.
- `mcp-auth.json` and `AUTHENTICATION.md` — public auth policy and onboarding notes.
- `agents/openai.yaml` — the host adapter normalized to `[CHAT, CODEX]`.

The skill keeps its split between git/gh in an existing checkout and MCP in chat. Review-driven fixes remove unsafe ad-hoc CLI installation, use GraphQL for review threads, avoid undeclared host tools, and make annotation fallback deterministic. The plugin manifest reuses the skill's own SVG instead of maintaining a second logo copy.

## Skills over MCP (opt-in, not enabled)

GitHub MCP server 2.1+ can serve its own workflow skills (issue triage, PR review feedback, workflow failures, …) through the MCP Skills extension instead of server instructions: append `?features=skills` to the URL or send `X-MCP-Features: skills`. Off here on purpose: a changed URL is a new connector (fresh OAuth), and `github-ops` already covers the workflows this repo needs.

## Authentication

See [`AUTHENTICATION.md`](AUTHENTICATION.md). No credentials or account-specific ChatGPT App IDs are committed.

## Package

From the repository root:

```sh
python -m pip install -r plugins/_shared/requirements.txt
python plugins/_shared/package_plugin.py plugins/github /tmp/github.zip
```
