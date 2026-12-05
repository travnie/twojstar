# Third-party and source notices

The `github-ops` skill was supplied with this task and remains the operational source of truth. The repository normalizes its OpenAI host policy for CHAT and CODEX, adds portable plugin packaging, and carries narrow review-driven portability/safety fixes: safer `gh` installation guidance, GraphQL review-thread queries, host-neutral content-integrity instructions, and corrected CI-annotation fallback logic.

`skills/github-ops/references/pr-merge-gate.md` explicitly states that its gate patterns are adapted from `lufox-digital/git-workflow-skill` (formerly `netresearch/git-workflow-skill`; resynced 2026-12-04 at `d12296a`) under CC-BY-SA-4.0 and that ShareAlike applies to the derived portions. The corresponding license text is retained as `LICENSE`.

The plugin is distributed under CC-BY-SA-4.0 (`LICENSE`), the license of its merge-gate source. ShareAlike applies to the derived portions of `pr-merge-gate.md`.

The plugin references GitHub's hosted remote MCP endpoint; the remote service itself is not redistributed.
