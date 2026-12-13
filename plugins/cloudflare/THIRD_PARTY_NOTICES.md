# Third-party notices

The bundled `cloudflare` skill and reference tree come from [`cloudflare/skills`](https://github.com/cloudflare/skills) (synced at `a1a43d2`, 2026-12-13) and retain the Apache-2.0 license, which covers the whole plugin, at `skills/cloudflare/LICENSE.txt` (copy: `LICENSE.cloudflare.txt`).

The plugin references Cloudflare's hosted `https://mcp.cloudflare.com/mcp`; the remote service is not redistributed.

## Local changes

- Upstream skills `cloudflare-app-bootstrap`, `frameworks-on-cloudflare` and `workers-development` are folded into `references/` as `app-bootstrap/`, `frameworks/` and `workers-development/`, with links rewritten to the local tree. The HTTP-error section is split out as `references/http-errors/`.
- Agents SDK examples await `routeAgentRequest()` and `getAgentByName()`, use `onStateChanged`, verify GitHub webhook signatures before parsing, and match the current durable-execution and Voice APIs.
- 2026-12 sync: upstream's Vite+ default, Artifacts open beta and product-feedback section are condensed into the router `SKILL.md` and `references/cf-cli/`, with an explicit redaction list for feedback reports.
- 2026-12-13: upstream's new `programmable-flow-protection` skill is listed as not bundled; the router points to the MCP-served upstream skills where the host supports Skills over MCP.
- The skill text is MCP-key-agnostic so it works under any connector name.

None of these change the Cloudflare API workflow or authentication model.
