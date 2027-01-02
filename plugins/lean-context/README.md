# lean-context

Trims noisy tool results before the model reads them. A `PostToolUse` command hook (needs `node` on PATH). Command hooks
load in Claude Code (terminal, desktop, cloud), Cowork and claude.ai chat on the unified experience (terminal and chat
tested, chat on 2027-01-02). Other claude.ai chats ignore hooks.

Claude-only: hand-written manifest, deliberately outside the ChatGPT/Codex registry and the generated marketplace, which
require skills.

| Result | Change |
| --- | --- |
| `ReadNotifications`, `*__pull_request_read` comments/reviews | Bot bodies of 800+ chars (edited status comments: any size): HTML and comments dropped, badges reduced to their label, then capped. A `<details>` folds to one line, unless it holds a `diff`/`suggestion` or nests further ones |
| Docs searches (Claude, OpenAI, Google, Microsoft, Cloudflare, MCP) over 8,000 chars | Hits are shortened towards that budget; each keeps its title and link, so many hits can exceed it |

Calls with `_save_result_to_file` (claude.ai writes the result to a file for the model to grep), humans, `claudiusz69`, CI events, page fetches and every other tool pass untouched. Code is not rewritten (best effort,
there is no Markdown parser): it stays as it was, or leaves together with the folded section or cut tail that held it. A trimmed result names a file with the
original, in a per-user directory under the OS temp dir; files older than 7 days are removed on the next save. Any hook error leaves the result as it was.

## Package

Zip the contents of this folder without `tests/`, then add it at claude.ai → Customize → Plugins. Bump `version` in
`.claude-plugin/plugin.json` on every change.

```sh
node --test plugins/lean-context/tests/*.test.mjs
```
