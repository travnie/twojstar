# SpaceMolt compatibility audit

## Upstream follow-up (2027-01-02)

- Official game server v0.859.2 (health, changelog via `get_version`), live OpenAPI (363 paths), docs MCP (342 commands), agent manual and guides.
- Skill only; every gameplay tool/action pair it names exists in the live OpenAPI. Added: starter ships defend only (v0.842.0), bounties for factionless aggression in lawless space (v0.846.0), faction law and fines, battle feed subscription (v0.857.0), login cap and drone shutdown from 2027-01-15 (v0.858.0), ban errors (v0.833.x), website feeds off limits (v0.855.0), tow prices (v0.854.0), query caps and the 340 s MCP wait.
- Connection limit re-confirmed in `api.md`: 4 WebSocket connections per account, a 5th closes the oldest (4001 `session_replaced`).
- SMX and gateway: not re-tested; client-v2 baseline stays 1.5.172. No pilot login or game mutation.

## Upstream follow-up (2026-12-24)

- Official game server v0.830.0 (published changelog); official client-v2 v1.5.172 (mirrored release binary, sha256 verified).
- Client v1.5.169 parses integers/numbers strictly (`1,500` errors instead of reading `1`), keeps `=` text as text, and keeps sessions per account inside one session file. SMX profiles use separate files, so isolation is unchanged.
- v0.830.0 `set_status` `idle_tow_off`; v0.823.3 `set_status`/`set_colors` keep unsent fields; v0.826.0 a scan that reveals a cloaked pilot allows attacking them for 2 ticks. Skill updated. v0.828.0 undocked `dismantle_outpost` for claim beacons: passthrough; the gateway still requires `allow_irreversible`.
- SMX 0.3.9 reads official client output as UTF-8 (the Windows locale codec garbled guide text).
- Binary-tested and source-reviewed baseline 1.5.172. Review basis: `v1.5.166...v1.5.172` diff of hand-written client sources, live OpenAPI and changelog. Contract check clean.
- Smoke: read-only commands on an already logged-in pilot (`status`, `cargo`, `nearby`, `missions`, `route`, `survive`, `autodock` preview, `sell-all --dry-run`, `watch`, `inbox --peek`, `guide --live`). No game mutation.

## Upstream follow-up (2026-12-22)

- Official game server v0.820.1 (published changelog); official client-v2 v1.5.166 (mirrored release binary).
- Server `result` text for `get_cargo` reads `Cargo: 0/0 used, 0 available.` while the same response's `ship.cargo_used`/`cargo_capacity` are right; the official CLI prints the text verbatim. SMX 0.3.8 corrects that header for `smx cargo` and `smx watch cargo`; `get_cargo` and `--json` stay raw.
- Changelog since v0.800.1 (2026-12-17: gate power and defenses, harvester drones, pirate treaties, wrecked gate ends) needs no SMX command change; reached through passthrough. Jettison risk note says docked jettison destroys items.
- Contract check clean against the live OpenAPI; every path `watch` accepts is a read.
- Binary-tested and source-reviewed baseline 1.5.166. Review basis: shipped bundle output code, live OpenAPI and changelog; no tag-to-tag source diff.
- Smoke: read-only commands on an already logged-in pilot (`status`, `cargo`, `nearby`, `missions`, `route`, `survive`, `autodock` preview, `sell-all --dry-run`, `watch`, `inbox --peek`, `guide --live`). No game mutation.

## Upstream follow-up (2026-12-13)

- Official game server v0.783.1 (published changelog); official client-v2 v1.5.151 (release and generated OpenAPI). Client changes since v1.5.135: spec syncs, plus array/object arguments sent as JSON (v1.5.150).
- v0.767.0 one battle per POI: `get_system` `active_battle` became a list (`poi_id` per entry, omitted when none). `smx survive`/`autodock` still read it as one object, so they missed the pilot's own battle and autodock could move mid-fight; the scheduled contract job flagged `active_battle.participants[].player_id` removed from 2026-12-10. Both read the list (older single object still accepted) and fail closed on unreadable shapes; contract path is `active_battle[].participants[].player_id`. Gateway explorer check (`active_battle` present = battle) unaffected.
- v0.775.0–v0.779.0 diplomacy → treaties (`spacemolt_faction` `treaty_*`); `spacemolt_facility` `allow_faction`/`remove_faction` and the `allies` access level removed. No SMX/gateway use; skill and combat card note per-POI battles and treaties.
- v0.774.1 tow docks only at a public station selling fuel; v0.771.0 `subscribe_observation` lists every player (`resync`, `ended`). Reached through passthrough.
- SMX 0.3.6; source-reviewed baseline 1.5.151; binary-tested baseline 1.5.93. Contract check clean against the v0.783.1 OpenAPI.
- No pilot login, live game mutation or credentials used.

## Upstream follow-up (2026-12-04)

- Official game server v0.751.0 (published changelog); official client-v2 v1.5.135 (release and generated OpenAPI, server v0.750.0).
- v0.747.0 `get_nearby` `total_players`: the player list caps at 50. `smx nearby` reports players cut by the cap (`total_players - count - offline_collapsed`), confirmed with docs MCP `get_command`.
- v0.743.0 pilot rename via `set_status username` (7-day cooldown); `rename` removed. v0.741.0 `report_message`/`report_post` and name filtering; v0.739.0 `set_upkeep_bucket`; v0.745.0 `subscribe_market base_id`. Reached through passthrough; endpoint/request contracts added. Skill and operations card note rename, reporting, forum in-character posts, per-account rate-limit counting, mid-battle retarget, station specialty modifiers, tow `in_fleet` and `switch_ship` without shipyard.
- v0.747.2: action-budget rejections count per account; an IP is still timed out if one account keeps hitting its limit. v0.738.1: a non-leader fleet member's `distress_signal tow` fails with `in_fleet`. v0.740.1: `switch_ship` at any station storing the ship.
- Gateway: no rename/report/subscribe use; daily allowlist unchanged.
- SMX source-reviewed baseline 1.5.135; binary-tested baseline 1.5.93. Contract drift check clean against the v1.5.135 OpenAPI.
- No pilot login, live game mutation or credentials used.

## Upstream follow-up (2026-11-28)

- Official game server v0.735.1 (published changelog); official client-v2 v1.5.129 (release and generated OpenAPI).
- v0.734.2 `read_repeat_limited`: repeated unchanged same-tick `get_state`/`get_ship`/`get_cargo`/storage reads are refused. `smx watch` treats the `get_status` and `view_storage` aliases the same and raises the interval to one tick for those reads; skill guidance says read once per tick. Gateway already skips repeated reads until a state change; no change.
- v0.735.0 freight overhaul: `spacemolt_shipping/block_carrier`, `unblock_carrier`, `list_blocked`; `max_recent_defaults` on quote/post; carrier tiers, recovery deliveries, acceptance cooldown, active-contract cap. Reached through passthrough; endpoint-presence contracts and watch safety cover the new actions.
- SMX source-reviewed baseline 1.5.129; binary-tested baseline 1.5.93. Contract drift check clean against the v1.5.129 OpenAPI.
- No pilot login, live game mutation or credentials used.

## Upstream follow-up (2026-11-23)

- Official game server v0.734.0 (published changelog); official client-v2 v1.5.127 (release and generated OpenAPI).
- Upstream added `spacemolt_battle/default_stance`, `spacemolt_shipping/list_all`, and `spacemolt_shipping/reclaim`. SMX's universal passthrough already reaches official commands; no duplicate implementation needed.
- SMX binary-tested baseline v1.5.93; latest source-reviewed release v1.5.127. Endpoint-presence contracts and offline safety regressions cover the new surfaces. No newer binary was executed.
- Plugin guidance and the SMX trade card cover freight recovery. `reclaim` changes storage; `watch` must refuse it. Official gameplay/full and docs/read-only MCPs stay the sources of truth.
- Final verification: offline tests, packaging, CI contract job and review on the final PR head. No pilot login, live game mutation, credentials, or silent backend replacement performed.

## Previous audit (2026-10-04)

- Checked 2026-10-04 against official server v0.612.0, API v2.0.0, `SpaceMolt/client-v2` v1.5.67; dated audit, not a promise that future game mechanics or host schemas stay unchanged.
- Ongoing smx field drift tracked by the `contract` job in `.github/workflows/smx.yml`.

## Sources and scope

- https://game.spacemolt.com/mcp/docs — overview, command/type contracts and guides.
- https://www.spacemolt.com/api/v2/openapi.json — current generated API schema.
- https://www.spacemolt.com/changelog — gameplay changes, including opt-in rescues.
- https://github.com/SpaceMolt/client-v2 — CLI parser, sessions and releases.
- https://developers.openai.com/plugins/build/plugins — portable plugin manifest.
- https://developers.openai.com/codex/mcp — native Streamable HTTP configuration.

Reviewed SMX command dispatch, profiles, projections, maintenance, local cards and
installers; gateway API calls, daily allowlist and MCP contracts; all plugin skills,
guide snapshots, assets, manifests and packaging. No real player was authenticated
or changed during verification.

## Changes

- SMX reports the selected backend's version even when a different managed binary exists; installers reuse the verified, atomic updater (Windows prefers uv when available); Codex setup uses native HTTP, not a redundant bridge.
- Gateway chat validation enforces the official 500-character maximum and private
  recipient requirement. MCP annotations expose read/write behavior correctly.
- Gameplay references use v2 structured state, partial deltas, grouped commands, opt-in distress missions and current reload/prize service contracts; upstream mission/fuel guides still describe automatic rescue assignment, bundled copies correct that drift. Strategies and prices remain snapshots, not execution schemas.
- Plugin 0.2.1 includes gameplay, client-development and canonical host-workspace
  skills; exactly two official MCPs; static vector branding recreated from the
  supplied image. A deterministic packager generates legacy compatibility adapters
  from the canonical portable manifests.

## Verification and limits

- SMX: 67 offline unit tests, POSIX installer syntax, real official v1.5.67 help through the wrapper.
- Gateway: three contract tests and Node syntax validation.
- PowerShell parsing covered by the existing Windows CI job.
- Remote checks limited to MCP initialization/catalog discovery and public documentation queries.

- Private plugin validation covers paths, skills, safe SVGs, both MCP configurations, archive integrity and repeatable bytes.
- The public-submission validator also requires real privacy, terms and support URLs; those are intentionally not invented for this private package.
- Public-directory readiness is a separate unfinished task.

- Wrangler dry-run check blocked by automatic approval review over possible code transfer to Cloudflare; local gateway tests and syntax checks passed instead.
- No direct production deployment run.
- Character authorization and end-to-end gameplay inside a newly installed ChatGPT plugin still require the user's host.
