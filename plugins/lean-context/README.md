# lean-context

Trims noisy tool results before the model reads them. A `PostToolUse` command hook (needs `node` on PATH). Command hooks
are documented to load in Claude Code (terminal, desktop, cloud) and Cowork; only the terminal has been tested. Chat
ignores hooks.

Claude-only: hand-written manifest, deliberately outside the ChatGPT/Codex registry and the generated marketplace, which
require skills.

| Result | Change |
| --- | --- |
| `ReadNotifications`, `*__pull_request_read` comments/reviews | Bot bodies of 800+ chars (edited status comments: any size): badges, HTML and comments dropped, each `<details>` folded to one line unless it holds a `diff`/`suggestion`, then capped |
| Docs searches (Claude, OpenAI, Google, Microsoft, Cloudflare) over 8,000 chars | Each hit cut to a share of that budget; title and link survive |

Humans, `claudiusz69`, CI events, page fetches and every other tool pass untouched. Fenced and inline code is never
rewritten. A trimmed result names a file in the OS temp dir with the original; any hook error leaves the result as it was.

## Package

Zip the contents of this folder without `tests/`, then add it at claude.ai → Customize → Plugins. Bump `version` in
`.claude-plugin/plugin.json` on every change.

```sh
node --test plugins/lean-context/tests/
```
