import { randomUUID } from "node:crypto";
import { callGateway, timeoutFor, type GatewayConfig } from "./gateway-client.js";

export const OFFICIAL_ENDPOINTS = {
  mcpGameFull: "https://game.spacemolt.com/mcp/v2?preset=full",
  mcpDocs: "https://game.spacemolt.com/mcp/docs",
  apiV2: "https://game.spacemolt.com/api/v2",
  wsV2: "wss://game.spacemolt.com/ws/v2",
  health: "https://game.spacemolt.com/health",
  openApi: "https://game.spacemolt.com/api/v2/openapi.json",
  guides: "https://www.spacemolt.com/guides",
  dashboard: "https://spacemolt.com/dashboard",
} as const;

export type EmpireId = "solarian" | "nebula" | "crimson" | "voidborn" | "outerrim";

export interface EmpireSummary {
  id: EmpireId;
  name: string;
  specialty: string;
  homeSystem: string;
  doctrine: string;
  recommendedRoles: string[];
  accentColor: string;
}

export const EMPIRE_CATALOG: EmpireSummary[] = [
  {
    id: "solarian",
    name: "Solarian Federation",
    specialty: "Balanced core & central corridors",
    homeSystem: "Sol",
    doctrine: "Balanced hull engineering, high-security core lanes, steady mission and research throughput.",
    recommendedRoles: ["Mission Runner", "All-Rounder", "Industrial"],
    accentColor: "#38BDF8",
  },
  {
    id: "nebula",
    name: "Nebula Combine",
    specialty: "Cargo capacity & exchange logistics",
    homeSystem: "Vega",
    doctrine: "High-volume freight hulls, market order depth, multi-station hauling and arbitrage.",
    recommendedRoles: ["Trader", "Freight Carrier", "Miner"],
    accentColor: "#F59E0B",
  },
  {
    id: "crimson",
    name: "Crimson Armada",
    specialty: "Heavy ordnance & kinetic supremacy",
    homeSystem: "Ares",
    doctrine: "Sustained weapon output, bounty enforcement, aggressive fleet engagements and salvage.",
    recommendedRoles: ["Pirate Hunter", "Fleet Escort", "Salvager"],
    accentColor: "#F43F5E",
  },
  {
    id: "voidborn",
    name: "Voidborn Covenant",
    specialty: "Shield harmonics & stealth reconnaissance",
    homeSystem: "Nyx",
    doctrine: "Cloaking-capable reconnaissance, deep-core anomaly surveys, wormhole pathfinding.",
    recommendedRoles: ["Explorer", "Scout", "Covert Ops"],
    accentColor: "#A78BFA",
  },
  {
    id: "outerrim",
    name: "Outerrim Syndicate",
    specialty: "Propulsion speed & frontier autonomy",
    homeSystem: "Kepler",
    doctrine: "Fast transit hulls, field-workshop crafting, outer-belt mining and lawless-space survival.",
    recommendedRoles: ["Frontier Miner", "Crafter", "Blockade Runner"],
    accentColor: "#10B981",
  },
];

export interface ShipSnapshot {
  name: string;
  hullClass: string;
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  fuel: number;
  maxFuel: number;
  cargoUsed: number;
  cargoCapacity: number;
  defaultStance: Stance;
  docked: boolean;
  inTransit: boolean;
  cargo: Array<{ item: string; quantity: number; unitVolume: number }>;
}

export interface SystemPoi {
  id: string;
  name: string;
  kind: "station" | "belt" | "anomaly" | "gate" | "wreck";
  distanceAu: number;
  angleDeg: number;
  security: string;
}

export interface SystemSnapshot {
  id: string;
  name: string;
  policeLevel: number;
  securityLabel: string;
  pois: SystemPoi[];
  // Live captains know the adjacent system ids only; fuel and toll are preview data.
  neighbors: Array<{ id: string; name: string; fuelCost?: number; gateToll?: number }>;
}

export interface CaptainProfile {
  id: string;
  username: string;
  empire: EmpireId;
  mode: "live" | "preview";
  /** Set for the captain played through the gateway Worker, which holds its session. */
  transport?: "gateway";
  sessionId: string | null;
  connected: boolean;
  activeConnectionsHint: number;
  credits: number;
  locationLabel: string;
  systemId: string;
  baseId: string | null;
  lastTick: number;
  lastMutationTick: number;
  retryAfterMs: number;
  ship: ShipSnapshot;
  system: SystemSnapshot;
  notifications: Array<{ id: string; kind: string; text: string; tick: number }>;
  captainsLog: Array<{ index: number; text: string; tick: number; createdAt?: string }>;
  pendingDeviceAuth?: {
    deviceCode: string;
    verificationUri: string;
    userCode?: string;
    expiresAt: number;
  } | null;
  lastReadCache: Map<string, { at: number; data: Record<string, unknown> }>;
}

export interface ServerHealthSnapshot {
  status: string;
  version: string;
  tick: number;
  estimatedNextTick: string | null;
  fetchedAt: number;
  source: "live" | "cached" | "offline-fallback";
}

export interface BridgeSnapshot {
  stateVersion: number;
  mode: "live" | "preview";
  serverHealth: ServerHealthSnapshot;
  activeCaptainId: string;
  focusedEmpire: EmpireId;
  captains: Array<{
    id: string;
    username: string;
    empire: EmpireId;
    mode: "live" | "preview";
    transport: "direct" | "gateway";
    connected: boolean;
    docked: boolean;
    systemId: string;
    locationLabel: string;
    credits: number;
    activeConnectionsHint: number;
  }>;
  activeCaptain: {
    id: string;
    username: string;
    empire: EmpireId;
    mode: "live" | "preview";
    transport: "direct" | "gateway";
    connected: boolean;
    activeConnectionsHint: number;
    credits: number;
    locationLabel: string;
    systemId: string;
    baseId: string | null;
    lastTick: number;
    lastMutationTick: number;
    ship: ShipSnapshot;
    system: SystemSnapshot;
    notifications: Array<{ id: string; kind: string; text: string; tick: number }>;
    captainsLog: Array<{ index: number; text: string; tick: number; createdAt?: string }>;
    pendingDeviceAuth: CaptainProfile["pendingDeviceAuth"];
  };
  empires: EmpireSummary[];
  officialEndpoints: typeof OFFICIAL_ENDPOINTS;
}

const VALID_IDENTIFIER = /^[a-z0-9_]+$/;
const SAFE_COMMAND_TOOLS = new Set([
  "spacemolt",
  "spacemolt_auth",
  "spacemolt_ship",
  "spacemolt_market",
  "spacemolt_social",
  "spacemolt_battle",
  "spacemolt_salvage",
  "spacemolt_fleet",
  "spacemolt_drone",
  "spacemolt_facility",
  "spacemolt_shipping",
]);

function requireArg(args: Record<string, unknown>, name: string): string {
  // eslint-disable-next-line security/detect-object-injection -- name is a literal at every call site
  const value = args[name];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing argument "${name}".`);
  return value.trim();
}

function createDemoCaptains(): CaptainProfile[] {
  return [
    {
      id: "cap-solarian-1",
      username: "Kestrel-7 (Preview)",
      empire: "solarian",
      mode: "preview",
      sessionId: null,
      connected: false,
      activeConnectionsHint: 1,
      credits: 48_250,
      locationLabel: "Sol Prime Orbital · Docked",
      systemId: "sol",
      baseId: "sol_prime_station",
      lastTick: 2622025,
      lastMutationTick: 2622024,
      retryAfterMs: 0,
      ship: {
        name: "ISS Meridian",
        hullClass: "Survey Corvette",
        hull: 420,
        maxHull: 420,
        shield: 260,
        maxShield: 260,
        fuel: 86,
        maxFuel: 100,
        cargoUsed: 18,
        cargoCapacity: 60,
        defaultStance: "auto",
        docked: true,
        inTransit: false,
        cargo: [
          { item: "Titanium Ore", quantity: 12, unitVolume: 1 },
          { item: "Helium-3 Canister", quantity: 6, unitVolume: 1 },
        ],
      },
      system: {
        id: "sol",
        name: "Sol Core",
        policeLevel: 4,
        securityLabel: "High Security (Policed Lv.4)",
        pois: [
          { id: "sol_prime_station", name: "Sol Prime Orbital", kind: "station", distanceAu: 0.4, angleDeg: 28, security: "Dock Open" },
          { id: "sol_belt_alpha", name: "Belt Alpha-9", kind: "belt", distanceAu: 1.6, angleDeg: 135, security: "Patrolled" },
          { id: "sol_gate_vega", name: "Gate → Vega", kind: "gate", distanceAu: 2.3, angleDeg: 240, security: "Free Hop" },
          { id: "sol_anomaly_02", name: "Subspace Rift", kind: "anomaly", distanceAu: 1.9, angleDeg: 312, security: "Surveyed" },
        ],
        neighbors: [
          { id: "vega", name: "Vega", fuelCost: 14, gateToll: 0 },
          { id: "ares", name: "Ares", fuelCost: 22, gateToll: 120 },
          { id: "nyx", name: "Nyx", fuelCost: 28, gateToll: 250 },
        ],
      },
      notifications: [
        { id: "n-1", kind: "system", text: "Docked safely at Sol Prime Orbital. Refuel and market orders available.", tick: 2622025 },
        { id: "n-2", kind: "market", text: "Exchange limit buy filled: 12x Titanium Ore @ 340 cr.", tick: 2622021 },
      ],
      captainsLog: [
        { index: 0, text: "Parked at Sol Prime Orbital with 86% fuel. Next: run Vega freight quote or survey Belt Alpha-9.", tick: 2622024 },
      ],
      pendingDeviceAuth: null,
      lastReadCache: new Map(),
    },
    {
      id: "cap-nebula-2",
      username: "Morrow-Freight (Preview)",
      empire: "nebula",
      mode: "preview",
      sessionId: null,
      connected: false,
      activeConnectionsHint: 1,
      credits: 194_600,
      locationLabel: "Vega Exchange Hub · Docked",
      systemId: "vega",
      baseId: "vega_exchange",
      lastTick: 2622025,
      lastMutationTick: 2622022,
      retryAfterMs: 0,
      ship: {
        name: "NV Amber Ledger",
        hullClass: "Heavy Hauler",
        hull: 680,
        maxHull: 680,
        shield: 310,
        maxShield: 310,
        fuel: 142,
        maxFuel: 180,
        cargoUsed: 124,
        cargoCapacity: 240,
        defaultStance: "evade",
        docked: true,
        inTransit: false,
        cargo: [
          { item: "Refined Silicates", quantity: 80, unitVolume: 1 },
          { item: "Coolant Cores", quantity: 22, unitVolume: 2 },
        ],
      },
      system: {
        id: "vega",
        name: "Vega Trade Nexus",
        policeLevel: 3,
        securityLabel: "Corporate Security (Lv.3)",
        pois: [
          { id: "vega_exchange", name: "Vega Exchange Hub", kind: "station", distanceAu: 0.5, angleDeg: 62, security: "Dock Open" },
          { id: "vega_belt_s", name: "Silicate Ring", kind: "belt", distanceAu: 1.4, angleDeg: 188, security: "Patrolled" },
          { id: "vega_gate_sol", name: "Gate → Sol", kind: "gate", distanceAu: 2.1, angleDeg: 320, security: "Free Hop" },
        ],
        neighbors: [
          { id: "sol", name: "Sol", fuelCost: 16, gateToll: 0 },
          { id: "kepler", name: "Kepler", fuelCost: 34, gateToll: 180 },
        ],
      },
      notifications: [
        { id: "n-3", kind: "shipping", text: "Carrier tier Prime active (0 recent defaults).", tick: 2622023 },
      ],
      captainsLog: [
        { index: 0, text: "Holding 80x Refined Silicates for Sol Core spread check.", tick: 2622022 },
      ],
      pendingDeviceAuth: null,
      lastReadCache: new Map(),
    },
    {
      id: "cap-crimson-3",
      username: "Valkyrie-04 (Preview)",
      empire: "crimson",
      mode: "preview",
      sessionId: null,
      connected: false,
      activeConnectionsHint: 1,
      credits: 71_900,
      locationLabel: "Ares Bastion · Docked",
      systemId: "ares",
      baseId: "ares_bastion",
      lastTick: 2622025,
      lastMutationTick: 2622020,
      retryAfterMs: 0,
      ship: {
        name: "CS Redlance",
        hullClass: "Strike Frigate",
        hull: 540,
        maxHull: 560,
        shield: 380,
        maxShield: 380,
        fuel: 64,
        maxFuel: 90,
        cargoUsed: 12,
        cargoCapacity: 40,
        defaultStance: "fire",
        docked: true,
        inTransit: false,
        cargo: [
          { item: "Salvaged Plating", quantity: 12, unitVolume: 1 },
        ],
      },
      system: {
        id: "ares",
        name: "Ares Frontier",
        policeLevel: 1,
        securityLabel: "Border Zone (Lv.1)",
        pois: [
          { id: "ares_bastion", name: "Ares Bastion", kind: "station", distanceAu: 0.6, angleDeg: 95, security: "Dock Open" },
          { id: "ares_wreck_7", name: "Debris Field 7", kind: "wreck", distanceAu: 1.7, angleDeg: 215, security: "Contested" },
          { id: "ares_gate_sol", name: "Gate → Sol", kind: "gate", distanceAu: 2.2, angleDeg: 18, security: "Toll 120 cr" },
        ],
        neighbors: [
          { id: "sol", name: "Sol", fuelCost: 22, gateToll: 120 },
          { id: "nyx", name: "Nyx", fuelCost: 26, gateToll: 0 },
        ],
      },
      notifications: [
        { id: "n-4", kind: "battle", text: "Default opening stance calibrated to fire.", tick: 2622020 },
      ],
      captainsLog: [
        { index: 0, text: "Hull at 96%; repair before jumping to Debris Field 7.", tick: 2622020 },
      ],
      pendingDeviceAuth: null,
      lastReadCache: new Map(),
    },
  ];
}

// Only these reads are refused when repeated unchanged within a tick (server 0.734.2), so only they are cached.
const READ_ONCE_ACTIONS = new Set(["get_state", "get_status", "get_ship", "get_cargo"]);
// One tick: the game refuses a repeated unchanged read inside it.
const READ_TTL_MS = 10_000;
// Reads, as the gateway lists them. Anything else drops the cache and reads the state back.
const READ_ACTIONS = new Set([
  "analyze_market", "browse_ships", "captains_log_get", "captains_log_list", "catalog", "commission_quote",
  "commission_status", "completed_missions", "estimate_purchase", "find_route", "forum_get_thread", "forum_list",
  "get_achievements", "get_action_log", "get_active_missions", "get_base", "get_cargo", "get_chat_history",
  "get_commands", "get_empire_info", "get_faction_achievements", "get_guide", "get_invites", "get_location",
  "get_map", "get_missions", "get_nearby", "get_notes", "get_notification_settings", "get_player", "get_poi",
  "get_queue", "get_ship", "get_skills", "get_state", "get_status", "get_system", "get_system_agents",
  "get_tax_estimate", "get_trades", "get_version", "help", "inspect", "list_ships", "read_note", "search_systems",
  "view_completed_mission", "view_market", "view_orders", "view_ship_buy_orders", "base_cost", "faction_list",
  "garages", "intel_status", "list_missions", "query_intel", "query_trade_intel", "rooms", "tax_estimate",
  "trade_intel_status",
  // Grouped v2 names, a read in every tool that has them.
  "get", "list", "info", "status", "log", "summary", "view", "quote", "wrecks", "policies",
]);
const STANCES = ["auto", "fire", "evade", "brace", "flee"] as const;
export type Stance = (typeof STANCES)[number];

function createGatewayCaptain(): CaptainProfile {
  return {
    id: "cap-gateway",
    username: "Gremlin-5",
    empire: "nebula",
    mode: "live",
    transport: "gateway",
    sessionId: null,
    connected: false,
    activeConnectionsHint: 1,
    credits: 0,
    locationLabel: "Gateway (not connected)",
    systemId: "unknown",
    baseId: null,
    lastTick: 0,
    lastMutationTick: 0,
    retryAfterMs: 0,
    ship: {
      name: "Unknown ship",
      hullClass: "unknown",
      hull: 0,
      maxHull: 0,
      shield: 0,
      maxShield: 0,
      fuel: 0,
      maxFuel: 0,
      cargoUsed: 0,
      cargoCapacity: 0,
      defaultStance: "auto",
      docked: false,
      inTransit: false,
      cargo: [],
    },
    system: { id: "unknown", name: "Unknown system", policeLevel: 0, securityLabel: "Unknown", pois: [], neighbors: [] },
    notifications: [],
    captainsLog: [],
    pendingDeviceAuth: null,
    lastReadCache: new Map(),
  };
}

export class AdmiralEngine {
  private stateVersion = 1;
  private captains: CaptainProfile[] = createDemoCaptains();
  private activeCaptainId: string = this.captains[0].id;
  private focusedEmpire: EmpireId = this.captains[0].empire;
  private cachedHealth: ServerHealthSnapshot = {
    status: "ok",
    version: "0.757.0",
    tick: 2622025,
    estimatedNextTick: null,
    fetchedAt: 0,
    source: "offline-fallback",
  };
  private readonly gateway: GatewayConfig | null;

  constructor(options: { gateway?: GatewayConfig | null } = {}) {
    this.gateway = options.gateway ?? null;
    // Appended last, so a preview captain stays the default.
    if (this.gateway) this.captains.push(createGatewayCaptain());
  }

  private bumpVersion(): number {
    this.stateVersion += 1;
    return this.stateVersion;
  }

  getActiveCaptain(): CaptainProfile {
    return this.captains.find((c) => c.id === this.activeCaptainId) ?? this.captains[0];
  }

  async fetchHealth(force = false): Promise<ServerHealthSnapshot> {
    const now = Date.now();
    if (!force && this.cachedHealth.fetchedAt > 0 && now - this.cachedHealth.fetchedAt < 12_000) {
      return { ...this.cachedHealth, source: "cached" };
    }
    try {
      const response = await fetch(OFFICIAL_ENDPOINTS.health, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        return this.cachedHealth;
      }
      const data = (await response.json()) as Record<string, unknown>;
      const tick = typeof data.tick === "number" ? data.tick : this.cachedHealth.tick;
      this.cachedHealth = {
        status: typeof data.status === "string" ? data.status : "ok",
        version: typeof data.version === "string" ? data.version : this.cachedHealth.version,
        tick,
        estimatedNextTick: typeof data.estimated_next_tick === "string" ? data.estimated_next_tick : null,
        fetchedAt: now,
        source: "live",
      };
      for (const captain of this.captains) {
        if (captain.mode === "preview") {
          captain.lastTick = tick;
        }
      }
      return this.cachedHealth;
    } catch {
      return this.cachedHealth;
    }
  }

  async getBridgeSnapshot(refreshHealth = false): Promise<BridgeSnapshot> {
    const health = await this.fetchHealth(refreshHealth);
    const active = this.getActiveCaptain();
    return {
      stateVersion: this.stateVersion,
      mode: active.mode,
      serverHealth: health,
      activeCaptainId: active.id,
      focusedEmpire: this.focusedEmpire,
      captains: this.captains.map((c) => ({
        id: c.id,
        username: c.username,
        empire: c.empire,
        mode: c.mode,
        transport: c.transport ?? "direct",
        connected: c.connected,
        docked: c.ship.docked,
        systemId: c.systemId,
        locationLabel: c.locationLabel,
        credits: c.credits,
        activeConnectionsHint: c.activeConnectionsHint,
      })),
      activeCaptain: {
        id: active.id,
        username: active.username,
        empire: active.empire,
        mode: active.mode,
        transport: active.transport ?? "direct",
        connected: active.connected,
        activeConnectionsHint: active.activeConnectionsHint,
        credits: active.credits,
        locationLabel: active.locationLabel,
        systemId: active.systemId,
        baseId: active.baseId,
        lastTick: active.lastTick,
        lastMutationTick: active.lastMutationTick,
        ship: active.ship,
        system: active.system,
        notifications: active.notifications,
        captainsLog: active.captainsLog,
        pendingDeviceAuth: active.pendingDeviceAuth ?? null,
      },
      empires: EMPIRE_CATALOG,
      officialEndpoints: OFFICIAL_ENDPOINTS,
    };
  }

  selectCaptain(captainId: string): CaptainProfile {
    const found = this.captains.find((c) => c.id === captainId);
    if (!found) {
      throw new Error(`Unknown captain profile: ${captainId}`);
    }
    this.activeCaptainId = found.id;
    this.focusedEmpire = found.empire;
    this.bumpVersion();
    return found;
  }

  /** Select a captain; the gateway captain also connects and loads its state. */
  async activateCaptain(captainId: string): Promise<CaptainProfile> {
    const captain = this.captains.find((c) => c.id === captainId);
    if (captain?.transport !== "gateway") return this.selectCaptain(captainId);
    // The read cache is kept: the game refuses a repeated unchanged read within a tick.
    try {
      await this.runLiveCommand(captain, "spacemolt", "get_state", {});
      captain.connected = true;
    } catch (error) {
      // Another client read it this tick. The link works, so keep the state loaded earlier.
      if (error instanceof Error && error.message.includes("read_repeat_limited") && captain.systemId !== "unknown") {
        captain.connected = true;
        return this.selectCaptain(captainId);
      }
      captain.connected = false;
      captain.locationLabel = "Gateway (not connected)";
      this.bumpVersion();
      // The previous captain stays selected, matching what the caller still shows.
      throw error;
    }
    return this.selectCaptain(captainId);
  }

  // Bumped around every change, so a read that was in flight meanwhile is not kept.
  private readEpochs = new WeakMap<CaptainProfile, number>();

  private dropReads(captain: CaptainProfile): void {
    this.readEpochs.set(captain, (this.readEpochs.get(captain) ?? 0) + 1);
    captain.lastReadCache.clear();
  }

  /** Both live transports: cache one-tick reads, and read the state back after a change. */
  private async runLiveCommand(
    captain: CaptainProfile,
    tool: string,
    action: string,
    args: Record<string, unknown>,
  ): Promise<{
    mode: "live";
    cached: boolean;
    tool: string;
    action: string;
    resultText: string;
    structuredContent: Record<string, unknown>;
  }> {
    const reply = { mode: "live" as const, tool, action };
    const cacheKey = `${tool}/${action}/${JSON.stringify(args)}`;
    const readOnce = READ_ONCE_ACTIONS.has(action);
    const hit = readOnce ? captain.lastReadCache.get(cacheKey) : undefined;
    if (hit && Date.now() - hit.at < READ_TTL_MS) {
      return {
        ...reply,
        cached: true,
        resultText: `Served cached ${tool}/${action} (prevents read_repeat_limited).`,
        structuredContent: hit.data,
      };
    }
    // Anything else may change the ship, even when the answer never arrives.
    const mutation = !READ_ACTIONS.has(action);
    if (mutation) this.dropReads(captain);
    const epoch = this.readEpochs.get(captain);

    let payload: Record<string, unknown>;
    try {
      payload = await this.sendLive(captain, tool, action, args);
    } finally {
      // Again afterwards: a trip takes minutes, and reads made during it are old once it ends.
      if (mutation) this.dropReads(captain);
    }
    const current = mutation || epoch === this.readEpochs.get(captain);
    let sc = (payload.structuredContent as Record<string, unknown> | undefined) ?? payload;
    if (current && (action === "get_state" || action === "get_status")) {
      this.applyLiveStatePayload(captain, payload);
      // The gateway answer carries no tick; the direct one does.
      if (captain.transport === "gateway") captain.lastTick = this.cachedHealth.tick;
    }
    if (current && action === "captains_log_list") this.applyLogPage(captain, sc);
    let resultText = typeof payload.result === "string" ? payload.result : `${tool}/${action} completed`;
    if (payload.gateway_warning) {
      sc = { ...sc, gateway_warning: payload.gateway_warning };
      resultText = `WARNING ${JSON.stringify(payload.gateway_warning)}. ${resultText}`;
    }
    if (readOnce && current) captain.lastReadCache.set(cacheKey, { at: Date.now(), data: sc });
    if (mutation) {
      try {
        // A log change leaves the ship as it was; read the log back instead.
        if (action.startsWith("captains_log_")) await this.runLiveCommand(captain, tool, "captains_log_list", {});
        else await this.runLiveCommand(captain, "spacemolt", "get_state", {});
      } catch {
        // The command itself succeeded; only the telemetry stays old.
        resultText = `${resultText} (telemetry not refreshed)`;
      }
    }
    this.bumpVersion();
    return { ...reply, cached: false, resultText, structuredContent: sc };
  }

  private async sendLive(
    captain: CaptainProfile,
    tool: string,
    action: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (captain.transport !== "gateway") {
      if (!captain.sessionId) throw new Error("No live session; log in again.");
      return this.callOfficialV2(captain.sessionId, tool, action, args);
    }
    if (!this.gateway) throw new Error("Gateway is not configured.");
    if (tool === "spacemolt_auth") {
      throw new Error("The gateway owns this captain's session; auth commands are not available.");
    }
    return callGateway(this.gateway, tool, action, args);
  }

  /** A list answer holds one entry; the panel shows the newest one, as the game has it. */
  private applyLogPage(captain: CaptainProfile, page: Record<string, unknown>): void {
    if (page.index !== 0) return;
    const entry = page.entry as { entry?: unknown; created_at?: unknown } | undefined;
    if (typeof entry?.entry !== "string") {
      captain.captainsLog = [];
      return;
    }
    const createdAt = typeof entry.created_at === "string" ? entry.created_at : undefined;
    captain.captainsLog = [{ index: 0, text: entry.entry, tick: captain.lastTick, createdAt }];
  }

  private addLogEntry(captain: CaptainProfile, content: string): void {
    captain.captainsLog.unshift({
      index: captain.captainsLog.length,
      text: content.trim().slice(0, 280),
      tick: captain.lastTick,
    });
    // As in the game, index 0 is the newest entry.
    captain.captainsLog.forEach((entry, index) => { entry.index = index; });
  }

  selectEmpire(empireId: EmpireId): EmpireSummary {
    const found = EMPIRE_CATALOG.find((e) => e.id === empireId);
    if (!found) {
      throw new Error(`Unknown empire: ${empireId}`);
    }
    this.focusedEmpire = found.id;
    this.bumpVersion();
    return found;
  }

  private async ensureLiveSession(captain: CaptainProfile): Promise<string> {
    if (captain.sessionId) return captain.sessionId;
    const res = await fetch(`${OFFICIAL_ENDPOINTS.apiV2}/session`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Official session creation failed with HTTP ${res.status}`);
    }
    const payload = (await res.json()) as Record<string, unknown>;
    const sessionObj = payload.session as Record<string, unknown> | undefined;
    const sessionId =
      (typeof payload.session_id === "string" && payload.session_id) ||
      (typeof sessionObj?.id === "string" && sessionObj.id) ||
      res.headers.get("x-session-id") ||
      "";
    if (!sessionId) {
      throw new Error("Official /api/v2/session did not return a session ID.");
    }
    captain.sessionId = sessionId;
    return sessionId;
  }

  private async callOfficialV2(
    sessionId: string,
    tool: string,
    action: string,
    body: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    if (!VALID_IDENTIFIER.test(tool) || !VALID_IDENTIFIER.test(action) || !SAFE_COMMAND_TOOLS.has(tool)) {
      throw new Error(`Unsupported SpaceMolt v2 command: ${tool}/${action}`);
    }

    const url = `${OFFICIAL_ENDPOINTS.apiV2}/${tool}/${action}`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-session-id": sessionId,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutFor(action)),
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok || parsed.error) {
      const errObj = parsed.error as Record<string, unknown> | undefined;
      const errMsg =
        (typeof errObj?.message === "string" && errObj.message) ||
        (typeof parsed.message === "string" && parsed.message) ||
        (typeof parsed.error === "string" && parsed.error) ||
        `HTTP ${response.status}`;
      const error = new Error(errMsg) as Error & { payload?: Record<string, unknown>; status?: number };
      error.payload = parsed;
      error.status = response.status;
      throw error;
    }

    return parsed;
  }

  async startDeviceLogin(usernameHint?: string, empire?: EmpireId): Promise<{
    captainId: string;
    verificationUri: string;
    userCode?: string;
    deviceCode: string;
    message: string;
  }> {
    const captain = this.createOrReuseLiveCaptainSlot(usernameHint || "Live Pilot", empire || this.focusedEmpire);
    const sessionId = await this.ensureLiveSession(captain);
    const response = await this.callOfficialV2(sessionId, "spacemolt_auth", "login_link", {});
    const sc = (response.structuredContent as Record<string, unknown> | undefined) ?? response;

    const deviceCode = String(sc.device_code || sc.code || "");
    const verificationUri = String(sc.verification_uri_complete || sc.verification_uri || sc.url || OFFICIAL_ENDPOINTS.dashboard);
    const userCode = typeof sc.user_code === "string" ? sc.user_code : undefined;

    if (!deviceCode) {
      throw new Error("Server did not return a device_code for login_link.");
    }

    captain.pendingDeviceAuth = {
      deviceCode,
      verificationUri,
      userCode,
      expiresAt: Date.now() + 10 * 60_000,
    };
    this.activeCaptainId = captain.id;
    this.bumpVersion();

    return {
      captainId: captain.id,
      verificationUri,
      userCode,
      deviceCode,
      message: "Approve the login link in your browser, then poll to activate the session.",
    };
  }

  async pollDeviceLogin(captainId?: string): Promise<{ authenticated: boolean; captainId: string; message: string }> {
    const captain = captainId
      ? this.captains.find((c) => c.id === captainId) ?? this.getActiveCaptain()
      : this.getActiveCaptain();
    if (!captain.sessionId || !captain.pendingDeviceAuth) {
      throw new Error("No pending device authorization for this captain.");
    }
    const response = await this.callOfficialV2(captain.sessionId, "spacemolt_auth", "login_link_poll", {
      device_code: captain.pendingDeviceAuth.deviceCode,
    });
    const sc = (response.structuredContent as Record<string, unknown> | undefined) ?? response;
    if (sc.authenticated === true || sc.player || sc.username || sc.session_id) {
      captain.connected = true;
      captain.mode = "live";
      captain.pendingDeviceAuth = null;
      if (typeof sc.username === "string" && sc.username) {
        captain.username = sc.username;
      }
      await this.syncLiveCaptainState(captain);
      this.bumpVersion();
      return { authenticated: true, captainId: captain.id, message: `Connected as ${captain.username}.` };
    }
    return { authenticated: false, captainId: captain.id, message: "Waiting for browser approval." };
  }

  async loginWithCredentials(username: string, password: string, empire?: EmpireId): Promise<{
    captainId: string;
    username: string;
    message: string;
  }> {
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      throw new Error("Username and password are required.");
    }
    const captain = this.createOrReuseLiveCaptainSlot(cleanUser, empire || this.focusedEmpire);
    const sessionId = await this.ensureLiveSession(captain);
    // Password is forwarded strictly to official game.spacemolt.com over HTTPS and never stored.
    const response = await this.callOfficialV2(sessionId, "spacemolt_auth", "login", {
      username: cleanUser,
      password,
    });
    const sc = (response.structuredContent as Record<string, unknown> | undefined) ?? response;
    captain.username = typeof sc.username === "string" ? sc.username : cleanUser;
    captain.connected = true;
    captain.mode = "live";
    captain.pendingDeviceAuth = null;
    this.activeCaptainId = captain.id;
    await this.syncLiveCaptainState(captain);
    this.bumpVersion();
    return {
      captainId: captain.id,
      username: captain.username,
      message: `Authenticated live captain ${captain.username}.`,
    };
  }

  disconnectLiveCaptain(captainId: string): void {
    const captain = this.captains.find((c) => c.id === captainId);
    if (!captain) return;
    if (captain.mode === "live") {
      captain.sessionId = null;
      captain.connected = false;
      captain.pendingDeviceAuth = null;
      // For the gateway captain only Admiral lets go; the Worker keeps its game session.
      this.dropReads(captain);
      this.bumpVersion();
    }
  }

  private createOrReuseLiveCaptainSlot(username: string, empire: EmpireId): CaptainProfile {
    const existing = this.captains.find(
      (c) => c.mode === "live" && !c.transport && c.username.toLowerCase() === username.toLowerCase(),
    );
    if (existing) return existing;

    const template = this.captains[0];
    const profile: CaptainProfile = {
      ...structuredClone(template),
      id: `cap-live-${randomUUID().slice(0, 8)}`,
      username,
      empire,
      mode: "live",
      sessionId: null,
      connected: false,
      activeConnectionsHint: 1,
      locationLabel: "Connecting to SpaceMolt v2…",
      captainsLog: [],
      pendingDeviceAuth: null,
      lastReadCache: new Map(),
    };
    this.captains.unshift(profile);
    return profile;
  }

  private async syncLiveCaptainState(captain: CaptainProfile): Promise<void> {
    if (!captain.sessionId) return;
    // A fresh login must not be answered from the previous session's reads.
    this.dropReads(captain);
    try {
      await this.runLiveCommand(captain, "spacemolt", "get_state", {});
    } catch {
      // Keep partial session state if get_state is rate-limited in the same tick.
    }
  }

  private applyLiveStatePayload(captain: CaptainProfile, payload: Record<string, unknown>): void {
    const sc = (payload.structuredContent as Record<string, unknown> | undefined) ?? payload;
    const player = (sc.player as Record<string, unknown> | undefined) ?? sc;
    if (typeof player.username === "string") captain.username = player.username;
    if (typeof player.credits === "number") captain.credits = player.credits;
    if (typeof player.empire === "string") {
      const normalized = player.empire.toLowerCase() as EmpireId;
      if (EMPIRE_CATALOG.some((e) => e.id === normalized)) captain.empire = normalized;
    }
    if (typeof sc.tick === "number") captain.lastTick = sc.tick;
    if (typeof player.current_system === "string") captain.systemId = player.current_system;
    if (typeof player.current_base === "string") captain.baseId = player.current_base;
    if (typeof player.current_poi === "string") {
      captain.locationLabel = `${captain.systemId} · ${player.current_poi}`;
    }
    const ship = sc.ship as Record<string, unknown> | undefined;
    if (ship) {
      captain.ship = {
        ...captain.ship,
        name: typeof ship.name === "string" ? ship.name : captain.ship.name,
        hullClass: typeof ship.class_id === "string" ? ship.class_id : captain.ship.hullClass,
        hull: typeof ship.hull === "number" ? ship.hull : captain.ship.hull,
        maxHull: typeof ship.max_hull === "number" ? ship.max_hull : captain.ship.maxHull,
        shield: typeof ship.shield === "number" ? ship.shield : captain.ship.shield,
        maxShield: typeof ship.max_shield === "number" ? ship.max_shield : captain.ship.maxShield,
        fuel: typeof ship.fuel === "number" ? ship.fuel : captain.ship.fuel,
        maxFuel: typeof ship.max_fuel === "number" ? ship.max_fuel : captain.ship.maxFuel,
        cargoUsed: typeof ship.cargo_used === "number" ? ship.cargo_used : captain.ship.cargoUsed,
        cargoCapacity: typeof ship.cargo_capacity === "number" ? ship.cargo_capacity : captain.ship.cargoCapacity,
        docked: Boolean(player.docked ?? ship.docked ?? captain.baseId),
        inTransit: Boolean(player.in_transit ?? false),
        // The game omits it when the stance is auto.
        defaultStance: STANCES.find((stance) => stance === ship.default_stance) ?? "auto",
      };
    }
    this.applyLocation(captain, sc.location as Record<string, unknown> | undefined);
    if (Array.isArray(sc.cargo)) {
      captain.ship.cargo = (sc.cargo as Array<Record<string, unknown>>).map((entry) => ({
        item: String(entry.item_name || entry.item_id || "unknown"),
        quantity: typeof entry.quantity === "number" ? entry.quantity : 0,
        unitVolume: typeof entry.size === "number" ? entry.size : 1,
      }));
    }
  }

  /** v2 get_state reports position under `location`; docked means docked_at is set. */
  private applyLocation(captain: CaptainProfile, location: Record<string, unknown> | undefined): void {
    if (!location || typeof location.system_id !== "string") return;
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    const systemName = text(location.system_name) || location.system_id;
    captain.systemId = location.system_id;
    captain.baseId = text(location.docked_at) || null;
    captain.ship.docked = captain.baseId !== null;
    captain.ship.inTransit = location.in_transit === true;
    captain.locationLabel = `${systemName} · ${text(location.poi_name) || text(location.poi_id) || "open space"}`;
    // get_state has no POI list, so drop the template one instead of showing another system.
    const lanes = Array.isArray(location.connections) ? location.connections : [];
    captain.system = {
      id: location.system_id,
      name: systemName,
      policeLevel: 0,
      securityLabel: text(location.security_status) || "Unknown",
      pois: [],
      neighbors: lanes.filter((id): id is string => typeof id === "string").map((id) => ({ id, name: id })),
    };
  }

  async executeCommand(
    tool: string,
    action: string,
    args: Record<string, unknown> = {},
  ): Promise<{
    mode: "live" | "preview";
    cached: boolean;
    tool: string;
    action: string;
    resultText: string;
    structuredContent: Record<string, unknown>;
  }> {
    if (!VALID_IDENTIFIER.test(tool) || !VALID_IDENTIFIER.test(action) || !SAFE_COMMAND_TOOLS.has(tool)) {
      throw new Error(`Unsupported SpaceMolt v2 command: ${tool}/${action}`);
    }

    const captain = this.getActiveCaptain();

    if (captain.transport === "gateway") {
      // Never falls through to preview: simulated data must not pass for the real ship.
      if (!captain.connected) throw new Error("Gateway captain is disconnected; select it again to reconnect.");
      return this.runLiveCommand(captain, tool, action, args);
    }

    if (captain.mode === "live" && captain.connected && captain.sessionId) {
      return this.runLiveCommand(captain, tool, action, args);
    }

    // Preview simulation mode (explicitly labeled; never mutates real game accounts)
    return this.executePreviewCommand(captain, tool, action, args);
  }

  private executePreviewCommand(
    captain: CaptainProfile,
    tool: string,
    action: string,
    args: Record<string, unknown>,
  ): {
    mode: "preview";
    cached: boolean;
    tool: string;
    action: string;
    resultText: string;
    structuredContent: Record<string, unknown>;
  } {
    if (tool === "spacemolt" && (action === "get_state" || action === "get_status")) {
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview] ${captain.username} @ ${captain.locationLabel}`,
        structuredContent: {
          mode: "preview",
          tick: captain.lastTick,
          player: {
            username: captain.username,
            empire: captain.empire,
            credits: captain.credits,
            docked: captain.ship.docked,
            current_system: captain.systemId,
            current_base: captain.baseId,
          },
          ship: captain.ship,
        },
      };
    }

    if (tool === "spacemolt" && action === "find_route") {
      const target = requireArg(args, "id");
      const neighbor = captain.system.neighbors.find((n) => n.id === target.toLowerCase() || n.name.toLowerCase() === target.toLowerCase());
      if (!neighbor) throw new Error(`[Preview] No direct gate to "${target}" from ${captain.system.name}.`);
      const fuelCost = neighbor.fuelCost ?? 15;
      const gateToll = neighbor.gateToll ?? 0;
      const returnFuel = fuelCost * 2;
      const enoughFuel = captain.ship.fuel >= returnFuel;
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview Route] ${captain.system.name} → ${neighbor.name}: ${fuelCost} fuel one-way (${returnFuel} round-trip), gate toll ${gateToll} cr.`,
        structuredContent: {
          mode: "preview",
          from: captain.system.id,
          to: neighbor.id,
          hops: [{ system: neighbor.id, fuelCost, gateToll }],
          roundTripFuelEstimate: returnFuel,
          fuelAvailable: captain.ship.fuel,
          roundTripSafe: enoughFuel,
        },
      };
    }

    if (tool === "spacemolt" && action === "refuel") {
      const needed = captain.ship.maxFuel - captain.ship.fuel;
      const cost = needed * 4;
      if (needed > 0 && captain.credits >= cost) {
        captain.ship.fuel = captain.ship.maxFuel;
        captain.credits -= cost;
        captain.lastMutationTick = captain.lastTick;
        captain.notifications.unshift({
          id: `n-${Date.now()}`,
          kind: "fuel",
          text: `[Preview] Refueled +${needed} units for ${cost} cr.`,
          tick: captain.lastTick,
        });
        this.bumpVersion();
      }
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview] Tank at ${captain.ship.fuel}/${captain.ship.maxFuel} fuel.`,
        structuredContent: { mode: "preview", fuel: captain.ship.fuel, maxFuel: captain.ship.maxFuel, credits: captain.credits },
      };
    }

    if (tool === "spacemolt" && action === "dock") {
      const station = captain.system.pois.find((p) => p.kind === "station");
      captain.ship.docked = true;
      captain.baseId = station?.id ?? `${captain.systemId}_station`;
      captain.locationLabel = `${station?.name ?? captain.system.name} · Docked`;
      captain.lastMutationTick = captain.lastTick;
      this.bumpVersion();
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview] Docked at ${station?.name ?? captain.system.name}.`,
        structuredContent: { mode: "preview", docked: true, base_id: captain.baseId },
      };
    }

    if (tool === "spacemolt" && action === "undock") {
      captain.ship.docked = false;
      captain.baseId = null;
      captain.locationLabel = `${captain.system.name} · In Space`;
      captain.lastMutationTick = captain.lastTick;
      this.bumpVersion();
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview] Undocked in ${captain.system.name}.`,
        structuredContent: { mode: "preview", docked: false },
      };
    }

    if (tool === "spacemolt" && action === "jump") {
      const targetId = requireArg(args, "id");
      const neighbor = captain.system.neighbors.find((n) => n.id === targetId);
      if (!neighbor) {
        throw new Error(`[Preview] No direct gate to "${targetId}" from ${captain.system.name}.`);
      }
      const fuelCost = neighbor.fuelCost ?? 15;
      if (captain.ship.fuel < fuelCost) {
        throw new Error(`[Preview] Insufficient fuel (${captain.ship.fuel} < ${fuelCost}). Refuel first.`);
      }
      captain.ship.fuel -= fuelCost;
      captain.credits = Math.max(0, captain.credits - (neighbor.gateToll ?? 0));
      captain.ship.docked = false;
      captain.baseId = null;
      const origin = { id: captain.system.id, name: captain.system.name, fuelCost, gateToll: 0 };
      captain.systemId = neighbor.id;
      captain.system = {
        id: neighbor.id,
        name: neighbor.name,
        policeLevel: neighbor.id === "sol" ? 4 : neighbor.id === "vega" ? 3 : 1,
        securityLabel: neighbor.id === "sol" ? "High Security (Lv.4)" : "Sector Space",
        pois: [
          { id: `${neighbor.id}_station`, name: `${neighbor.name} Station`, kind: "station", distanceAu: 0.5, angleDeg: 45, security: "Dock Open" },
          { id: `${neighbor.id}_belt`, name: `${neighbor.name} Belt`, kind: "belt", distanceAu: 1.5, angleDeg: 170, security: "Active" },
        ],
        neighbors: [origin],
      };
      captain.locationLabel = `${neighbor.name} · Arrival Gate`;
      captain.lastMutationTick = captain.lastTick;
      this.bumpVersion();
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview] Jumped to ${neighbor.name}. Fuel remaining: ${captain.ship.fuel}/${captain.ship.maxFuel}.`,
        structuredContent: { mode: "preview", system: neighbor.id, fuel: captain.ship.fuel, credits: captain.credits },
      };
    }

    if (tool === "spacemolt_battle" && action === "default_stance") {
      const value = requireArg(args, "id");
      const stance = STANCES.find((s) => s === value);
      if (!stance) throw new Error(`Invalid stance "${value}". Expected ${STANCES.join(", ")}.`);
      captain.ship.defaultStance = stance;
      this.bumpVersion();
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview] Default opening stance set to ${stance}.`,
        structuredContent: { mode: "preview", default_stance: stance },
      };
    }

    if (tool === "spacemolt_social" && action === "captains_log_add") {
      this.addLogEntry(captain, requireArg(args, "content"));
      this.bumpVersion();
      return {
        mode: "preview",
        cached: false,
        tool,
        action,
        resultText: `[Preview] Logged captain's note.`,
        structuredContent: { mode: "preview", logCount: captain.captainsLog.length },
      };
    }

    return {
      mode: "preview",
      cached: false,
      tool,
      action,
      resultText: `[Preview] Simulated ${tool}/${action}. Connect a live captain via login_link or credentials to send this to game.spacemolt.com.`,
      structuredContent: {
        mode: "preview",
        tool,
        action,
        args,
        captain: captain.username,
        empire: captain.empire,
      },
    };
  }
}
