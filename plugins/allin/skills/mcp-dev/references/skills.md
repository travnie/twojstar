# Skills over MCP

A server serves Agent Skills (`SKILL.md` + supporting files) next to its tools. Extension `io.modelcontextprotocol/skills`, SEP-2640 **Final**; spec in `modelcontextprotocol/ext-skills`, guide at modelcontextprotocol.io/extensions/skills (via `mcp-docs`). SDK and host support is still rolling out: check the client matrix (`/extensions/client-matrix`) before promising it works anywhere.

## When

- Tools do things, resources expose content, prompts return messages. A skill teaches the model how to *combine* them: multi-step workflows, policies, templates, references that would otherwise bloat tool descriptions.
- Never replace an executable capability with prose.
- Host support missing → ship the same skill in a plugin (`plugin-dev`) instead; both can share one source directory.

## Server side

Declare in `server/discover` (spec 2026-07-28+):

```json
{ "capabilities": { "resources": {},
    "extensions": { "io.modelcontextprotocol/skills": { "directoryRead": true } } } }
```

- Must implement `skills/list` (paginated, cacheable) and `skills/get` (by URI, works even for unlisted skills). Files are served with plain `resources/read`; `resources/directory/read` only if `directoryRead: true`.
- Entry = `uri` of `SKILL.md` (prefer `skill://<name>/SKILL.md`), the **unchanged** `frontmatter`, and `resources`: a full manifest (every file: URI, SHA-256 `digest`, byte `size`). The spec also allows `"dynamic"`; Claude doesn't, so never send it. Never split one entry across pages.
- List/get/read results carry `resultType: "complete"`, `ttlMs`, `cacheScope`.
- `SKILL.md` frontmatter needs `name` + `description`; the parent directory name must equal `name` (1-64 lowercase letters, digits, single inner hyphens; `anthropic-skills` is reserved and can hide all your skills). Relative links resolve against the skill root.
- Limits: ≤512 files and ≤16 MiB per skill (hosts must accept at least that). Claude also: ≤100 skills and ≤512 KiB list per server, `SKILL.md` ≤1 MB.
- Errors: unknown skill/file/dir → `-32602`; internal → `-32603`.
- Manifests must be computed from the bytes actually served. A stale digest makes hosts reject the skill.

## Host behaviour to design for

- Reading `SKILL.md` does not activate it. The host checks frontmatter (and, with a full manifest, every size and digest), asks for approval, then loads.
- Approval binds to the whole manifest. Any changed, added or removed file revokes it, so don't churn files casually.
- No prefetch: files are read only when the model asks. Keep `SKILL.md` small and link everything else.
- Content is untrusted. `allowed-tools` and script execution need explicit per-skill approval; cross-server reads need per-call approval.

## Claude hosts (code.claude.com/docs/en/mcp#use-skills-from-mcp-servers, claude.com/docs/connectors/building/skills, 2027-01)

- GA. Claude Code v2.1.331+ (claude.ai connectors v2.1.347+): terminal, VS Code, local Desktop sessions, cloud sessions started at claude.ai/code or in the apps. claude.ai chat: connectors, unified experience only, supported model picked (most chats on **Auto** don't load them). **Not** in `claude -p`, GitHub Actions, Agent SDK, `claude --cloud`/Slack/scheduled/project-thread cloud sessions, custom `ANTHROPIC_BASE_URL`, HIPAA/ZDR orgs. Pro/Max/Ultra on; Team/Enterprise off until an Owner enables it, **on by default from 2027-01-21**.
- Needs revision 2026-07-28 over Streamable HTTP (stdio for Claude Code) with a working `server/discover`; keep answering `initialize` for older clients. A connector's skills can take a day to appear, list changes hours.
- Claude ignores `allowed-tools`, `hooks`, `model`, `paths`, `metadata`, `` !`cmd` `` and `@file` in MCP skills: anything relying on them belongs in a plugin skill.
- Names: `<server>:<skill>`; connectors `claude_ai_<Name>:<skill>`, plugin servers `plugin_<plugin>_<server>:<skill>` (punctuation except `-` → `_`). Rules: `Skill(mcp__<server>__*)`, `Skill(<server>:<skill>)`.
- Approval per skill version (auto mode: classifier); any file change re-prompts. Scanned connector skills (directory, or Enterprise with scanning on; all files must come back in <55 s): ≤100 KB/text file, ≤400 KB/skill; archives, WebP/OTF and `dist/` text don't load.
- Same content for every user → plugin skill. Depends on the user's account → serve it. Both → it shows up twice; if unsupported surfaces force a bundled copy, make that one a router to the served ones, not a duplicate.
- Seen live: Cloudflare `mcp.cloudflare.com/mcp` serves its full `cloudflare/skills` catalog by default; GitHub MCP only with `?features=skills` / `X-MCP-Features: skills` (replaces its server instructions).

## Implementations

Official TS SDK `@modelcontextprotocol/server` 2.4.0+ (docs use 2.5.0; raise the floor where a lockfile holds an older 2.x): `(await loadSkills('./skills')).attach(mcp)`, served through `createMcpHandler` or `serveStdio` (`server.connect()` refuses `server/discover`, so Claude lists no skills). Python `mcp` 2.3.0 has no helper: add the methods via its `Extension` class. `loadSkills` from `@modelcontextprotocol/server/ext/skills/node`, or `await SkillsExtension.load(files)` from `…/ext/skills`. `attach` is marked experimental; manifests are computed from served bytes. mcp-use's TS SDK auto-discovers a `skills/` directory beside the server (`skills: true|false|{directory}`). Otherwise implement the two methods and the resource reads yourself. Look up current SDK support in the ext-skills `docs/implementations.md`.
