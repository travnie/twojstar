---
name: "cloudflare"
description: "Cloudflare platform: Workers, Pages, KV/D1/R2, cron, Durable Objects, Workers AI, AI Gateway, Agents SDK, MCP on Workers, framework apps incl. Next.js (vinext), local dev and debugging, REST API, cf CLI, wrangler, Workers profiling, Cloudflare error pages (52x, 1xxx, 403). Use for any Cloudflare, Worker or binding task and Workers code review. Prefer live docs over memory."
---

# Cloudflare Platform Skill

Synced with `github.com/cloudflare/skills` at `632f781` (2027-01-02): the `cloudflare` router's references for the products below, plus the upstream `cf-cli`, `wrangler`, `workers-best-practices`, `workers-profiling`, `workers-development`, `agents-sdk`, `durable-objects`, `nextjs-on-cloudflare`, `frameworks-on-cloudflare` and `cloudflare-app-bootstrap` skills folded in as references. Start from the user's goal, pick the product, then read that reference's README and follow its links.

Your knowledge of Cloudflare APIs, types, limits and pricing may be outdated. **Prefer retrieval over pre-training.** The references are task routes into the docs, not copies of them: they deliberately avoid restating commands, signatures and numeric limits. When a reference and the docs disagree, **trust the docs**.

## Where you run

- **Docs:** the bundled Cloudflare MCP's `docs` / `search` tools first, else `https://developers.cloudflare.com/<product>/llms.txt` or the `.../index.md` pages the references link to.
- **Account access = the bundled Cloudflare MCP** (`execute` → `cloudflare.request()` against the REST API, authorized by OAuth as the user's account). Reads (D1 `.../d1/database/{id}/query`, KV, Worker settings, logs) are fine. Deploys, writes, secrets, deletes → only when the user asked. Never ask for or paste an API token.
- **Chat sandbox (claude.ai, ChatGPT):** no `wrangler`/`cf` login. Clone the repo with the host's GitHub path; type-checks, tests, builds and deploys go through the repo's CI / Workers Builds — don't reinstall and rebuild locally what a workflow already does. Local `wrangler types` / `--dry-run` only when no workflow covers it.
- **Local agent (Claude Code, Codex, other CLIs):** the full CLI set is available, per the CLI choice below — `cf` (`references/cf-cli/`; if another `cf` is on `PATH`, use its `cloudflare` alias; `cf` below means whichever of the two you picked) and, in Wrangler projects, `wrangler` (`references/wrangler/`). Account work goes through whichever is authed: the project's CLI or the bundled MCP. Confirm the account first: `wrangler whoami` against the config's `account_id`, `cf auth whoami` for `cf` (it doesn't read Wrangler config). Wrangler examples (`wrangler d1 execute --remote`, `wrangler tail`, `wrangler secret put`) stay Wrangler-only; in a `cf` project find the equivalent with `cf cli search`. Same rule as above for writes. Builds, tests and deploys that the repo's CI or Workers Builds already run still go through them — push and read the run instead of a local `deploy`. Local dev, Local Explorer and debugging → `references/workers-development/`.
- **`compatibility_date`**: new Worker → today's date; existing Worker → don't bump casually (read the compatibility-flags docs first). Never copy a date from an example.

## Choose the CLI (do this first)

`cf` 1.0 is GA and Cloudflare's default CLI for new **and** existing projects:

- `wrangler.jsonc` / `wrangler.json` / `wrangler.toml` and no `cloudflare.config.ts` → Wrangler for dev, build, deploy (`references/wrangler/`). `cf` resource commands (DNS, zones, storage) are fine alongside. Suggest `cf migrate` once (typed `cloudflare.config.ts`, one CLI, Vite builds; `--dry-run` previews it); run it only with the user's approval.
- `cloudflare.config.ts`, a new project, or no Cloudflare config → `cf` (`references/cf-cli/`). Don't install Wrangler or create a Wrangler config.
- Exceptions, checked first: the user explicitly asks for Wrangler → Wrangler. A new **framework** project follows its Workers guide (`references/frameworks/`); where that still scaffolds Wrangler config, the first bullet applies.

New Workers and supported Vite-based apps default to [Vite+](https://developers.cloudflare.com/workers/vite-plugin/vite-plus/index.md) with the [Cloudflare Vite plugin](https://developers.cloudflare.com/workers/vite-plugin/index.md) for checks, formatting and tests, and new JS/TS Workers lint with [`@cloudflare/oxlint-config`](https://github.com/cloudflare/oxlint-config); dev, build and deploy stay with the CLI chosen above, and framework projects keep the setup from `references/frameworks/`. Keep an existing toolchain during unrelated changes.

Many docs pages show only Wrangler commands and config; in a `cf` project don't run them or add a Wrangler config. One CLI per project for dev, build and deploy. Where a reference or doc names a Wrangler command, find the `cf` equivalent with `cf cli search "<task>"` or the [Wrangler to cf reference](https://developers.cloudflare.com/cf/wrangler/reference/index.md) — never translate from memory.

## What are you trying to build?

New sites and apps — static, SPA or full-stack — go on **Workers + Workers Static Assets**. Keep existing Pages projects on Pages during unrelated maintenance; migrate only when asked.

| Need | Product | Reference |
|---|---|---|
| API, webhook, edge logic, production Worker code | Workers | `references/workers/` (best practices: config, runtime patterns, platform APIs) |
| New website / SPA / full-stack app | Workers + Static Assets | `references/static-assets/` |
| Framework app on Workers (Astro, SvelteKit, React Router, TanStack Start, Nuxt, Hono, SPA) | Framework tooling + Workers | `references/frameworks/` |
| Next.js app on Workers (new or migrating) | vinext on Workers | `references/nextjs/` |
| Get an existing app running locally (bindings, secrets, seed data) | Local development | `references/app-bootstrap/` |
| Inspect local binding data, traces or logs; debug a deployed Worker | Local Explorer, Workers observability | `references/workers-development/` |
| Worker far from its regional database / backends | Workers placement | `references/workers/configuration.md` → *Place compute near regional databases* |
| Existing Pages site / its server endpoints | Pages + Pages Functions | `references/pages/`, `references/pages-functions/` |
| Scheduled job | Cron Triggers | `references/cron-triggers/` |
| Give a Worker access to a resource | Bindings | `references/bindings/` |
| Read-heavy config / cache, stale-tolerant | KV | `references/kv/` |
| Relational records, SQL | D1 | `references/d1/` |
| Per-entity coordinated state, strong consistency, WebSockets, alarms | Durable Objects | `references/durable-objects/` |
| Files, uploads, large objects | R2 | `references/r2/` |
| Run a model at the edge (text, embeddings, images, speech) | Workers AI | `references/workers-ai/` |
| Proxy / cache / log / rate-limit / route calls to any AI provider | AI Gateway | `references/ai-gateway/` |
| Stateful AI agent, chat agent, MCP server or client, scheduled/durable agent work | Agents SDK | `references/agents-sdk/` |
| Automate account config via HTTP | REST API | [REST API docs](https://developers.cloudflare.com/fundamentals/api/index.md); the bundled MCP's `execute`; from a terminal, `cf` resource commands |
| Reach an Access-protected page or API from an agent, script or crawler | Access service tokens | [Service token docs](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/index.md) |
| Proxied site shows a Cloudflare error page, `52x`, 1xxx code or Cloudflare `403` | Error triage | `references/http-errors/` (decide: zone config or origin) |
| Run, configure, deploy, Previews, secrets, environments | `cf` CLI / Wrangler | `references/cf-cli/` (default), `references/wrangler/` (unmigrated Wrangler projects) |
| Profile CPU or memory of a deployed Worker / DO | Workers profiling | `references/workers-profiling/` |

Not bundled — go straight to docs (Cloudflare MCP `docs` tool or the [directory](https://developers.cloudflare.com/directory/index.md)): Workflows, Queues, Containers, Sandbox, Dynamic Workers, Workers for Platforms, Hyperdrive, Vectorize, AI Search, Browser Rendering, Secrets Store, Artifacts, Basin/K2, Tunnel, WAF/DDoS/Bot Management/API Shield/Turnstile, Images, Stream, Realtime, Email, Zaraz, Observability/Tail Workers/Analytics Engine, Terraform/Pulumi, Flagship, GraphQL Analytics API, Gateway Forward Workers, Workers Builds/Previews internals. Artifacts is in open beta (no longer access-gated). Upstream has dedicated skills for some of these (`artifacts`, `flagship`, `basin`, `k2`, `sandbox-*`, `gateway-workers`, `turnstile-spin`, `web-perf`, `cloudflare-email-service`, `cloudflare-one*`, `programmable-flow-protection`) — not bundled.

**Skills over MCP.** The Cloudflare MCP server also serves the whole upstream catalog as MCP skills (`skill://<name>/SKILL.md`; host names them `<server>:<name>`, e.g. `plugin_cloudflare_cloudflareApi:wrangler` in Claude Code). When the host lists them, load the specialized one for its product (they track upstream daily; the bundled references here are a snapshot). Its `cloudflare` router duplicates this skill — ignore it. Hosts without MCP skills (Claude Code cloud sessions, `claude -p`, CI, most non-Claude hosts): use the bundled references and docs.

When products could overlap, decide on the deciding requirement: data shape, consistency (KV eventual vs D1/DO strong), coordination (Durable Objects), execution lifecycle (cron vs Workflows vs Queues), and how much infra the user wants to run. Check current limits and pricing before promising a fit — especially on the free tier.

## Working principles

- Read the reference README, then only the linked sub-file the task needs (configuration / api / patterns / gotchas). Don't load whole trees.
- Writing or reviewing Worker code → `references/workers/README.md` first; it routes to `configuration.md`, `runtime-patterns.md` (streaming, `waitUntil`, no floating promises, no request-scoped global state, Web Crypto) and `platform-apis.md` (binding access, serialization boundaries).
- After touching config or bindings in TypeScript, regenerate types (`wrangler types` in Wrangler projects, `cf workers types` in `cf` projects) — never hand-edit generated declarations.
- Treat `wrangler secret put/delete` as a deploy. Rollbacks don't roll back data in bound resources.
- Report what changed, the target environment, checks actually run, and remaining gaps; link the docs the answer depended on.

## Cloudflare product feedback

On a concrete Cloudflare bug, blocker or workaround, offer to draft a report per [Agent feedback](https://developers.cloudflare.com/cf/agent-feedback/index.md). Redact credentials, tokens, secrets; account, zone and other resource IDs; personal data (names, emails, IPs); private hostnames and URLs; proprietary code, config, logs, conversations and request/response bodies; show the redacted report and submit only with the user's explicit approval.

## Skill feedback

If the user reports that guidance here is wrong, outdated or missing, read `references/skill-feedback.md`.
