// Pure gateway contracts: command policy, daily allowlist, MCP tool schemas, response helpers.
// No I/O here; worker.ts owns sessions and game calls. Imported directly by tests.

// Untrusted JSON (game API, model output, request bodies): exactly what JSON.parse can
// produce. Shape unknown until the runtime checks in this file narrow it.
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
// Defensive-read view of an untrusted object. The gateway only reads these through
// optional chains and typeof/Array.isArray guards, so viewing untrusted data as a
// JsonObject changes no runtime behaviour; the guards do the real narrowing.
export interface JsonObject { [key: string]: JsonValue }

export interface BuyLimits { maxQuantity: number; maxCredits: number }
// Only the vars buyLimits reads; the Worker Env carries them plus everything else.
export interface BuyLimitEnv { BUY_SAFE_MAX_QUANTITY?: unknown; BUY_SAFE_MAX_CREDITS?: unknown }

export interface Rejection {
  error: string;
  status: number;
  total_cost?: number;
  max_credits?: number;
}

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  annotations: McpToolAnnotations;
  inputSchema: JsonObject;
}

export const GATEWAY_HARD_DENY = new Set(["self_destruct"]);

// Commands that run without allow_irreversible=true: reads plus routine, recoverable
// gameplay. Everything else, including any action added to the game later, needs the override.
export const SAFE_ACTIONS = new Set([
  // reads (core and uniquely named actions)
  "analyze_market","browse_ships","captains_log_get","captains_log_list","catalog",
  "commission_quote","commission_status","completed_missions","estimate_purchase",
  "find_route","forum_get_thread","forum_list",
  "get_achievements","get_action_log","get_active_missions","get_base","get_cargo","get_chat_history",
  "get_commands","get_empire_info","get_faction_achievements","get_guide","get_invites",
  "get_location","get_map","get_missions","get_nearby","get_notes","get_notification_settings",
  "get_player","get_poi","get_queue","get_ship","get_skills","get_state","get_status","get_system",
  "get_system_agents","get_tax_estimate","get_trades","get_version","help","inspect","list_ships",
  "read_note","search_systems","view_completed_mission","view_market","view_orders",
  "view_ship_buy_orders",
  "base_cost","faction_list","garages","intel_status","list_missions","query_intel","query_trade_intel","rooms",
  "tax_estimate","trade_intel_status",
  // reads (grouped v2 names shared by tools, e.g. spacemolt_drone/list; each is a read in every tool)
  "get","list","info","status","log","summary","view","quote","wrecks","policies",
  // routine gameplay (captains_log_add is left out: on a full log it evicts the oldest entry)
  "travel","jump","dock","undock","refuel","repair","mine","scan","survey_system",
  "accept_mission","complete_mission","decline_mission","chat",
  "tow","loot","recall"
]);

// buy skips the override only as a capped market buy: core tool, no auto_list (escrowed order
// plus listing fee), quantity and estimate_purchase total within these caps. The credit cap is a
// best-effort pre-check: the game has no max-price buy, so prices can move before the fill; the
// quantity cap bounds that, and buyFillOverCap flags it afterwards. Override per Worker
// with BUY_SAFE_MAX_QUANTITY / BUY_SAFE_MAX_CREDITS vars.
export const BUY_DEFAULT_MAX_QUANTITY = 100;

export const BUY_DEFAULT_MAX_CREDITS = 2000;

// Self-defence inside a battle someone else started. These require an active battle, so they
// cannot start a fight; attack, hunt, engage and advance still need the override.
export const DEFENSIVE_BATTLE_ACTIONS = new Set(["retreat","stance","target","reload"]);

// The board stance captures the enemy ship rather than defending against it.
export const DEFENSIVE_STANCES = new Set(["fire","evade","brace","flee"]);

// Upstream refused the command itself (bad args, no fuel, ...): not retryable, report as 4xx.
export function gameRejection(error: unknown): string | null {
  const match = /^(game_error|game_http_4(?!01|03|29)\d\d|command_not_allowed)(?::(.*))?$/s.exec(String((error as {message?: unknown} | null)?.message || ""));
  if (!match) return null;
  const detail = String(match[2] || match[1]).trim();
  return /^[a-z0-9_]{1,64}$/i.test(detail) ? detail.toLowerCase() : "rejected";
}

export function sc(input: JsonValue | undefined): JsonObject | null | undefined {
  const obj = input as JsonObject | null;
  return (obj?.structuredContent ?? ((obj?.data) as JsonObject | null)?.structuredContent ?? ((obj?.result) as JsonObject | null)?.structuredContent ?? input) as JsonObject | null | undefined;
}

export function currentLocation(input: JsonValue): JsonObject {
  const status = sc(input);
  return (status?.location || ((status?.state) as JsonObject | null)?.location || ((status?.structuredContent) as JsonObject | null)?.location || {}) as JsonObject;
}

export function isDocked(input: JsonValue): boolean {
  const loc = currentLocation(input);
  if (typeof loc.docked === "boolean") return loc.docked;
  const status = sc(input);
  const ship = (status?.ship || ((status?.state) as JsonObject | null)?.ship || ((status?.structuredContent) as JsonObject | null)?.ship || {}) as JsonObject;
  if (typeof ship.docked === "boolean") return ship.docked;
  return Boolean(loc.docked_at || loc.dockedAt);
}

export function findDockTargets(root: JsonValue | undefined, excludeId: string | undefined): string[] {
  const seen = new Set<JsonValue>();
  const found: string[] = [];
  function walk(node: JsonValue | undefined): void {
    if (node == null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (!Array.isArray(node)) {
      const id = node.poi_id || node.id || node.base_id;
      const type = String(node.poi_type || node.type || node.kind || "").toLowerCase();
      const name = String(node.poi_name || node.name || node.base_name || "").toLowerCase();
      if (id && String(id) !== excludeId && !found.includes(String(id)) && (/station|outpost|base/.test(type) || /station|outpost/.test(name))) {
        found.push(String(id));
        return;
      }
    }
    for (const key of Object.keys(node)) walk((node as JsonObject)[key]);
  }
  walk(root);
  return found;
}

export function mcpTools(): McpTool[] {
  return [
    {
      name:"spacemolt_state",
      description:"Get Gremlin-5 current SpaceMolt status through the secure gateway.",
      annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:true},
      inputSchema:{type:"object",properties:{}}
    },
    {
      name:"spacemolt_command",
      description:"Call an authenticated SpaceMolt v2 tool/action. Only reads, routine actions (travel, dock, mine, refuel, missions, chat, ...), capped market buys (spacemolt/buy without auto_list, up to the gateway quantity cap and a best-effort estimate_purchase credit check; prices can move before the fill) and self-defence in an active battle (retreat, target, reload, stance other than board) run as-is; anything else requires allow_irreversible=true.",
      annotations:{readOnlyHint:false, destructiveHint:true, idempotentHint:false, openWorldHint:true},
      inputSchema:{
        type:"object",
        properties:{
          tool:{type:"string",description:"SpaceMolt tool, e.g. spacemolt or spacemolt_social"},
          action:{type:"string"},
          payload:{type:"object",additionalProperties:true},
          allow_irreversible:{type:"boolean",default:false}
        },
        required:["tool","action"]
      }
    },
    {
      name:"spacemolt_ensure_docked",
      description:"Best-effort safety action: if not docked, dock at the current POI or a station/outpost in the current system. Does not jump systems.",
      annotations:{readOnlyHint:false, destructiveHint:true, idempotentHint:false, openWorldHint:true},
      inputSchema:{type:"object",properties:{}}
    },
    {
      name:"spacemolt_health",
      description:"Check gateway readiness without exposing secrets.",
      annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false},
      inputSchema:{type:"object",properties:{}}
    }
  ];
}

export function isDefensiveBattleAction(action: string, payload: JsonObject | null | undefined): boolean {
  if (!DEFENSIVE_BATTLE_ACTIONS.has(action)) return false;
  if (action !== "stance") return true;
  // Grouped spacemolt_battle/stance takes `id`; the flat battle dispatcher takes `stance`.
  const stances = [payload?.id, payload?.stance].filter((value) => value !== undefined);
  return stances.length > 0 && stances.every((value) => DEFENSIVE_STANCES.has(String(value)));
}

export function buyLimits(env: BuyLimitEnv | null | undefined): BuyLimits {
  return {
    maxQuantity:positiveInt(env?.BUY_SAFE_MAX_QUANTITY, BUY_DEFAULT_MAX_QUANTITY, 100_000),
    maxCredits:positiveInt(env?.BUY_SAFE_MAX_CREDITS, BUY_DEFAULT_MAX_CREDITS, 10_000_000)
  };
}

export function isCappedBuy(tool: string, payload: JsonObject | null | undefined, limits: BuyLimits): boolean {
  const qty = payload?.quantity;
  return tool === "spacemolt" && payload?.auto_list !== true &&
    Number.isInteger(qty) && (qty as number) >= 1 && (qty as number) <= limits.maxQuantity;
}

export function isSafeAction(tool: string, action: string, payload: JsonObject | null | undefined, env: BuyLimitEnv | null | undefined): boolean {
  if (action === "buy") return isCappedBuy(tool, payload, buyLimits(env));
  // get_notifications clears the queue unless clear:false is passed.
  if (action === "get_notifications") return payload?.clear === false;
  // The flat battle dispatcher carries the real action in payload.action.
  if (action === "battle") return isDefensiveBattleAction(String(payload?.action || ""), payload);
  if (DEFENSIVE_BATTLE_ACTIONS.has(action)) return isDefensiveBattleAction(action, payload);
  return SAFE_ACTIONS.has(action);
}

export function commandRejection(tool: string, action: string, allowIrreversible: unknown, payload: JsonObject | null | undefined, env: BuyLimitEnv | null | undefined): Rejection | null {
  action = String(action || "");
  // The flat battle dispatcher carries the real action in payload.action (e.g. self_destruct).
  const nested = action === "battle" ? String(payload?.action || "") : "";
  if (GATEWAY_HARD_DENY.has(action) || GATEWAY_HARD_DENY.has(nested)) return {error:"action_hard_denied", status:403};
  if (!isSafeAction(String(tool || ""), action, payload, env) && allowIrreversible !== true) {
    // Error code kept for existing clients; it now covers every action outside SAFE_ACTIONS.
    return {error:"irreversible_action_requires_explicit_override", status:409};
  }
  return null;
}

export const DAILY_HARD_DENY = new Set(["self_destruct","attack","hunt","jettison","abandon_mission","scrap_ship","refit_ship","buy_listed_ship","commission_ship","sell_ship_to_order","leave_faction","disband","transfer_ownership"]);

export const DAILY_ALLOWED: Record<string, string[]> = {
  spacemolt: [
    "get_status","get_state","get_player","get_location","get_queue","get_system","get_poi",
    "get_base","get_ship","get_cargo","get_skills","get_achievements","get_active_missions",
    "get_missions","completed_missions","view_completed_mission","get_notifications","get_map",
    "search_systems","find_route","get_commands","get_guide","get_nearby","inspect","scan",
    "travel","jump","dock","undock","refuel","repair","mine","accept_mission","complete_mission"
  ],
  spacemolt_social: [
    "get_chat_history","chat","captains_log_list","captains_log_get",
    "get_action_log","get_notes","read_note"
  ],
  spacemolt_ship: ["list_ships","browse_ships","view_ship_buy_orders","commission_status"],
  // No spacemolt_drone: Gremlin's drones are his alone.
  spacemolt_battle: ["status","retreat","stance","target","reload"]
};

// Why a planner decision is outside the daily allowlist; null when allowed. Specific so the
// planner can correct the call instead of repeating it.
export function dailyBlockReason(tool: string, action: string, args: JsonObject | null | undefined): string | null {
  if (DAILY_HARD_DENY.has(action)) return `${action} is never allowed`;
  if (action === "captains_log_add" || action === "captains_log_delete") {
    return "the gateway writes the single [autopilot] log entry; put the next step in the finish reason";
  }
  // Own-property check: planner output may name inherited keys such as "constructor".
  const allowed = Object.hasOwn(DAILY_ALLOWED, tool) ? DAILY_ALLOWED[tool] : null;
  if (!Array.isArray(allowed) || !allowed.includes(action)) {
    const home = Object.keys(DAILY_ALLOWED).find((name) => DAILY_ALLOWED[name].includes(action));
    if (home) return `action ${action} belongs to tool ${home}, not ${tool}`;
    return `action ${action} is not in the daily allowlist`;
  }
  if (tool === "spacemolt_social" && action === "chat") {
    const ch = String(args?.target || "");
    if (["private","faction","local","system"].indexOf(ch) < 0) return "chat target must be private, faction, local or system";
    if (typeof args?.content !== "string" || !(args as JsonObject).content) return "chat needs non-empty string content";
    if ([...(args as JsonObject).content as string].length > 500) return "chat content exceeds 500 characters";
    if (ch === "private" && (typeof (args as JsonObject).target_id !== "string" || !(args as JsonObject).target_id)) {
      return "private chat needs target_id (one recipient player name or ID per message)";
    }
  }
  if (tool === "spacemolt_battle" && action !== "status" && !isDefensiveBattleAction(action, args)) {
    return "only defensive battle actions are allowed";
  }
  if ((action === "travel" || action === "jump") && (!args || !args.id)) return `${action} needs args.id`;
  if (action === "complete_mission" && (typeof args?.id !== "string" || !(args as JsonObject).id)) return "complete_mission needs args.id (the active mission_id)";
  if (action === "find_route" && (typeof args?.id !== "string" || !(args as JsonObject).id)) return "find_route needs args.id (system, POI or base id; search_systems finds ids)";
  if (action === "accept_mission" && (typeof args?.id !== "string" || !(args as JsonObject).id)) return "accept_mission needs args.id (a mission_id from get_missions)";
  if ((action === "refuel" || action === "repair") && args?.quantity != null) {
    const qty = Number(args.quantity);
    if (!isFinite(qty) || qty < 0 || qty > 200) return `${action} quantity must be 0-200`;
  }
  return null;
}

// Read-only daily actions: repeating one with the same args before any state change only
// re-fetches what the planner already has.
const DAILY_READ_ACTIONS = new Set([
  "captains_log_list","captains_log_get","read_note","get_notes","list","get","list_ships","browse_ships",
  "view_ship_buy_orders","commission_status","completed_missions","view_completed_mission",
  "search_systems","find_route","inspect","status"
]);

// Identity of a read call: key order in args must not matter.
export function dailyReadKey(tool: string, action: string, args: JsonObject | null | undefined): string {
  const canon = (value: JsonValue): JsonValue => {
    if (Array.isArray(value)) return value.map(canon);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canon((value as JsonObject)[key])]));
    }
    return value;
  };
  return JSON.stringify([tool, action, canon(args || {})]);
}

export function isDailyRead(tool: string, action: string): boolean {
  return action.startsWith("get_") || DAILY_READ_ACTIONS.has(action);
}

export function dailyAllowed(tool: string, action: string, args: JsonObject | null | undefined): boolean {
  return dailyBlockReason(tool, action, args) === null;
}

export function positiveInt(raw: unknown, fallback: number, max: number): number {
  const value = String(raw || "").trim();
  if (!/^\d+$/.test(value)) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

// Actual fill above the credit cap (price moved after the estimate); null when within it.
export function buyFillOverCap(result: JsonValue, env: BuyLimitEnv | null | undefined): {total_cost: number; max_credits: number} | null {
  const {maxCredits} = buyLimits(env);
  const total = ((sc(result)?.details) as JsonObject | null)?.total_cost;
  return Number.isFinite(total) && (total as number) > maxCredits ? {total_cost:total as number, max_credits:maxCredits} : null;
}

export function buyEstimateRejection(estimate: JsonValue, env: BuyLimitEnv | null | undefined): Rejection | null {
  const {maxCredits} = buyLimits(env);
  // Number.isFinite without coercion: null, "", false or [] must not read as 0 credits.
  const total = sc(estimate)?.total_cost;
  if (!Number.isFinite(total)) return {error:"buy_estimate_unavailable", status:409};
  if ((total as number) > maxCredits) return {error:"buy_over_safe_limit", status:409, total_cost:total as number, max_credits:maxCredits};
  return null;
}

// Planner reply -> one decision. Strips <think> and an outer code fence (fences inside
// string values stay); a JSON array (model batching actions) yields its first object.
export function parsePlannerDecision(text: unknown): JsonObject {
  let cleaned = String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  let value = tryJson(cleaned);
  if (value === undefined) {
    // Outer fence only, tried after plain JSON so fences inside string values never match.
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*)```/i);
    if (fenced) {
      cleaned = fenced[1].trim();
      value = tryJson(cleaned);
    }
  }
  if (value === undefined) {
    // Prose-wrapped: try the outer [..] or {..} slice, whichever opens first.
    const spans = [["[","]"], ["{","}"]]
      .map(([open, close]) => [cleaned.indexOf(open), cleaned.lastIndexOf(close)])
      .filter(([first, last]) => first >= 0 && last > first)
      .sort((a, b) => a[0] - b[0]);
    if (!spans.length) throw new Error("planner_no_json");
    for (const [first, last] of spans) {
      value = tryJson(cleaned.slice(first, last + 1));
      if (value !== undefined) break;
    }
    if (value === undefined) throw new Error("planner_bad_json");
  }
  if (Array.isArray(value)) value = value.find((item) => item && typeof item === "object" && !Array.isArray(item));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("planner_no_object");
  return value;
}

function tryJson(text: string): JsonValue | undefined {
  try { return JSON.parse(text) as JsonValue; } catch { return undefined; }
}

// Active mission count from a get_status result (live 0.65x: missions.active); also accepts
// get_active_missions-like shapes. null when unknown, so the caller fails closed.
export function activeMissionCount(status: JsonValue): number | null {
  const root = sc(status);
  for (const candidate of [((root?.missions) as JsonObject | null)?.active, root?.active_missions, root?.active]) {
    if (Array.isArray(candidate)) return candidate.length;
  }
  return null;
}

export interface StationRoute { steps: string[]; targetPoi: string; targetSystem: string }

// Station-bound route from a find_route result: only these jumps may run, so a trip never
// ends in a system the autopilot did not choose a dock in. Fails closed (null) on any
// missing/odd field. knownBases: base/station ids seen in this run's game data.
export function stationRoute(result: JsonValue, requestedId: JsonValue, knownBases: Set<string>, maxJumps: number): StationRoute | null {
  const root = sc(result);
  if (!root?.found || typeof root.target_poi !== "string" || !root.target_poi || !Array.isArray(root.route)) return null;
  if (!knownBases.has(String(requestedId))) return null;
  const total = root.total_jumps;
  if (!Number.isInteger(total) || (total as number) < 0 || (total as number) > maxJumps || root.route.length !== (total as number) + 1) return null;
  const need = root.estimated_fuel, have = root.fuel_available, perJump = root.fuel_per_jump;
  if (![need, have, perJump].every(Number.isFinite)) return null;
  // Keep one jump of fuel spare on arrival.
  if ((need as number) + (perJump as number) > (have as number)) return null;
  const steps: string[] = [];
  for (const step of root.route.slice(1)) {
    const s = step as JsonObject | null;
    const id = s?.via_wormhole ? s.entrance_poi : s?.system_id;
    if (typeof id !== "string" || !id) return null;
    steps.push(id);
  }
  return {steps, targetPoi:root.target_poi, targetSystem:String(root.target_system || "")};
}

// Station/base ids mentioned anywhere in a game result.
export function baseIdsIn(value: JsonValue): Set<string> {
  const ids = new Set<string>();
  const text = JSON.stringify(value ?? null);
  for (const m of text.matchAll(/"(?:base_id|home_base|issuing_base_id|docked_at)":"([^"]+)"/gu)) ids.add(m[1]);
  return ids;
}

// Age of Gremlin's newest entry vs maxAgeMs: true = recent, false = stale, null = unknown.
export function planIsRecent(createdAt: JsonValue | undefined, nowMs: number, maxAgeMs: number): boolean | null {
  const raw = String(createdAt || "");
  if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?/u.test(raw)) return null;
  const ms = Date.parse(raw.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/u.test(raw) ? "" : "Z"));
  return Number.isFinite(ms) ? nowMs - ms <= maxAgeMs : null;
}

// Own log entries to delete: valid index and [autopilot] prefix, oldest (highest index) first
// so deleting one keeps the lower indexes valid; at most max per run.
export function autopilotDeleteOrder(entries: JsonValue, prefix: string, max: number): JsonObject[] {
  const tag = String(prefix).trim();
  return (Array.isArray(entries) ? entries : [])
    .filter((e): e is JsonObject => {
      const entry = e as JsonObject | null;
      const index = entry?.index;
      return Number.isInteger(index) && (index as number) >= 0 && String(entry?.entry ?? "").trim().startsWith(tag);
    })
    .sort((a, b) => (b.index as number) - (a.index as number))
    .slice(0, max);
}

// --- Scout routine (autonomous mode): one jump to a new adjacent system, survey, mine a
// little, dock. Pure pickers below; the worker drives the calls.

function systemOf(result: JsonValue): JsonObject {
  const root = sc(result);
  return (root?.system || root || {}) as JsonObject;
}

// Nearest adjacent system not yet scouted; when all are, the one scouted longest ago.
export function pickScoutTarget(result: JsonValue, visited: string[] = []): string | null {
  const conns = ((systemOf(result).connections as JsonValue[] | null) || [])
    .filter((c): c is JsonObject => typeof ((c as JsonObject | null)?.system_id) === "string" && Boolean((c as JsonObject).system_id))
    .sort((a, b) => (Number(a.distance) || 0) - (Number(b.distance) || 0));
  const fresh = conns.find((c) => !visited.includes(c.system_id as string));
  if (fresh) return fresh.system_id as string;
  for (const id of visited) if (conns.some((c) => c.system_id === id)) return id;
  return null;
}

// One jump, with fuel for the way back plus one spare jump.
export function scoutRouteOk(result: JsonValue, targetId: string): boolean {
  const r = (sc(result) || {}) as JsonObject;
  const per = Number(r.fuel_per_jump);
  const need = Number(r.estimated_fuel);
  const have = Number(r.fuel_available);
  if (r.found !== true || Number(r.total_jumps) !== 1) return false;
  if (r.target_system && r.target_system !== targetId) return false;
  if (![per, need, have].every(Number.isFinite) || per <= 0) return false;
  return have >= 2 * need + per;
}

// Battles and pirate strongholds are no place for an explorer.
export function systemUnsafe(result: JsonValue): boolean {
  const root = (sc(result) || {}) as JsonObject;
  return Boolean(root.active_battle || systemOf(result).is_stronghold);
}

// Ore belt with the fewest ships seen.
export function pickBelt(result: JsonValue): JsonValue {
  const belts = ((systemOf(result).pois as JsonValue[] | null) || [])
    .filter((p): p is JsonObject => ((p as JsonObject | null)?.type) === "asteroid_belt" && Boolean((p as JsonObject).id))
    .sort((a, b) => (Number(a.ship_count) || 0) - (Number(b.ship_count) || 0));
  return belts[0]?.id || null;
}

export function pickStation(result: JsonValue): JsonValue {
  return ((((systemOf(result).pois as JsonValue[] | null) || []).find((p): p is JsonObject => Boolean((p as JsonObject | null)?.has_base) && Boolean((p as JsonObject).id)))?.id) || null;
}
