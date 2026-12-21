# Code Mode for MCP

Code orchestrates tool calls and reduces intermediate data before the model
sees it. Apply it when a workflow combines several reads, joins results, or
loads large payloads to select a small subset. Use a direct tool for a single
small read.

| Runtime | Use when | Verify |
|---|---|---|
| Client-side execution | The host can run code and call the existing tools or their public API | Tool access in that host, bounded outputs, direct-tool fallback |
| Curated read tool | A recurring query or aggregation has a stable input and output | Reuse the service's existing validators and data path |
| Server-side Code Mode | A large catalog needs discovery on demand across clients | Sandbox, tool permissions, budgets, SDK/host compatibility and hosting costs |

## Client-side pilot

1. Select the existing read tools. Use one query across multiple sources where
   it suffices. Bound calls, parallelism and timeouts.
2. Filter, deduplicate and rank in code. Fetch only the shortlist. Return
   identifiers, source URLs, dates, excerpt kinds and any failed sources.
3. Keep tool output as data. Use typed inputs and explicit network destinations.
   Keep publish, edit and other writes on their existing tool paths with their
   original identity, approval and concurrency checks.
4. Compare the same task and data window with direct calls. Measure model-visible
   response bytes or tokens, latency, request count and result coverage. A
   smaller context can still cost more requests or omit useful results.

[Feedseek shortlist](https://github.com/trvny/feedseek/blob/main/docs/chatgpt/README.md#client-side-shortlist)
uses existing `recent` and `fetch` with a local Python helper. Hosts with
programmatic tool calls can compose the same tools directly.

## Server-side options

- Cloudflare's wrapper for existing MCP tools exposes one typed `code` tool.
  Its OpenAPI wrapper uses `search` plus `execute` for larger catalogs.
- Check the current wrapper SDK generation before implementation. At the
  reviewed guide revision, both wrappers return SDK v1 servers.
- Keep tenant identity and credentials in the trusted host. Expose a narrow
  allowlist inside the sandbox and bound execution time, calls and output.
  If a workflow can write, enforce permissions and approvals at the tool
  boundary on every call.
- Cloudflare's Dynamic Workers require Workers Paid. Use client-side execution
  for free-tier projects with a capable host.

[Cloudflare implementation guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/build-codemode-mcp-server/) ·
[Dynamic Workers pricing](https://developers.cloudflare.com/dynamic-workers/pricing/)
