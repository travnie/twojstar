import {
  App,
  PostMessageTransport,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";

type EmpireId = "solarian" | "nebula" | "crimson" | "voidborn" | "outerrim";
type TabId = "bridge" | "captains" | "factions" | "operations" | "skills";

interface EmpireSummary {
  id: EmpireId;
  name: string;
  specialty: string;
  homeSystem: string;
  doctrine: string;
  recommendedRoles: string[];
  accentColor: string;
}

interface BridgeSnapshot {
  stateVersion: number;
  mode: "live" | "preview";
  serverHealth: {
    status: string;
    version: string;
    tick: number;
    estimatedNextTick: string | null;
    fetchedAt: number;
    source: string;
  };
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
    ship: {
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
      defaultStance: "auto" | "fire" | "evade" | "brace" | "flee";
      docked: boolean;
      inTransit: boolean;
      cargo: Array<{ item: string; quantity: number; unitVolume: number }>;
    };
    system: {
      id: string;
      name: string;
      policeLevel: number;
      securityLabel: string;
      pois: Array<{
        id: string;
        name: string;
        kind: "station" | "belt" | "anomaly" | "gate" | "wreck";
        distanceAu: number;
        angleDeg: number;
        security: string;
      }>;
      neighbors: Array<{ id: string; name: string; fuelCost?: number; gateToll?: number }>;
    };
    notifications: Array<{ id: string; kind: string; text: string; tick: number }>;
    captainsLog: Array<{ index: number; text: string; tick: number; createdAt?: string }>;
    pendingDeviceAuth: {
      deviceCode: string;
      verificationUri: string;
      userCode?: string;
      expiresAt: number;
    } | null;
  };
  empires: EmpireSummary[];
  officialEndpoints: Record<string, string>;
}

interface SkillInspectorEntry {
  uri: string;
  name: string;
  description: string;
  source: string;
  files: Array<{
    uri: string;
    path: string;
    size: number;
    digest: string;
  }>;
}

interface WebMcpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

interface NavigatorModelContext {
  registerTool?: (tool: WebMcpToolSpec, options?: { signal?: AbortSignal }) => unknown;
}

const isEmbeddedIframe = typeof window !== "undefined" && window.parent !== window;

let mcpApp: App | null = null;
let mcpConnected = false;

const uiState: {
  activeTab: TabId;
  snapshot: BridgeSnapshot | null;
  skills: SkillInspectorEntry[];
  liveEmpireInfo: Record<string, unknown> | null;
  selectedPoiId: string | null;
} = {
  activeTab: "bridge",
  snapshot: null,
  skills: [],
  liveEmpireInfo: null,
  selectedPoiId: null,
};

function byId<T extends Element = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as unknown as T;
}

function showBanner(message: string, kind: "ok" | "error"): void {
  const banner = byId<HTMLDivElement>("status-banner");
  banner.textContent = message;
  banner.className = `status-banner ${kind === "error" ? "is-error" : "is-ok"}`;
  banner.hidden = false;
}

function clearBanner(): void {
  const banner = byId<HTMLDivElement>("status-banner");
  banner.hidden = true;
}

function setTab(tab: TabId): void {
  uiState.activeTab = tab;
  document.querySelectorAll<HTMLButtonElement>(".nav-tab").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === tab);
  });
  const panels: Record<TabId, string> = {
    bridge: "view-bridge",
    captains: "view-captains",
    factions: "view-factions",
    operations: "view-operations",
    skills: "view-skills",
  };
  (Object.keys(panels) as TabId[]).forEach((key) => {
    byId<HTMLElement>(panels[key]).hidden = key !== tab;
  });
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      accept: "application/json",
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || data.error) {
    throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`);
  }
  return data as T;
}

function applyIncomingPayload(payload: Record<string, unknown> | undefined): void {
  if (!payload) return;
  if (payload.snapshot && typeof payload.snapshot === "object") {
    uiState.snapshot = payload.snapshot as BridgeSnapshot;
  }
  if (Array.isArray(payload.skills)) {
    uiState.skills = payload.skills as SkillInspectorEntry[];
  }
  if (payload.liveEmpireInfo && typeof payload.liveEmpireInfo === "object") {
    uiState.liveEmpireInfo = payload.liveEmpireInfo as Record<string, unknown>;
  }
  if (payload.commandResult && typeof payload.commandResult === "object") {
    const cr = payload.commandResult as Record<string, unknown>;
    byId("cmd-meta").textContent = `${String(cr.tool ?? "")}/${String(cr.action ?? "")} · ${String(cr.mode ?? "")}`;
    byId("cmd-output").textContent = JSON.stringify(cr.structuredContent ?? cr, null, 2);
  }
  if (payload.selectedSkillFile && typeof payload.selectedSkillFile === "object") {
    const sf = payload.selectedSkillFile as { skill: string; path: string; content: string };
    byId("skill-reader-title").textContent = `skill://${sf.skill}/${sf.path}`;
    byId("skill-reader-meta").textContent = `${sf.content.length} chars`;
    byId("skill-reader-body").textContent = sf.content;
  }
  if (typeof payload.viewTab === "string") {
    const tab = payload.viewTab as TabId;
    if (["bridge", "captains", "factions", "operations", "skills"].includes(tab)) {
      setTab(tab);
    }
  }
  renderAll();
}

async function refreshState(refreshHealth = false): Promise<void> {
  if (mcpConnected && mcpApp) {
    const res = await mcpApp.callServerTool({
      name: "admiral_app_refresh",
      arguments: { refreshHealth },
    });
    applyIncomingPayload(res.structuredContent as Record<string, unknown> | undefined);
    return;
  }
  const data = await apiJson<{ snapshot: BridgeSnapshot; skills: SkillInspectorEntry[] }>(
    `/api/admiral/state${refreshHealth ? "?refresh=1" : ""}`,
  );
  uiState.snapshot = data.snapshot;
  uiState.skills = data.skills;
  renderAll();
}

async function selectCaptain(captainId: string): Promise<void> {
  captainSwitches++;
  clearBanner();
  if (mcpConnected && mcpApp) {
    const res = await mcpApp.callServerTool({
      name: "admiral_app_select_captain",
      arguments: { captainId },
    });
    applyIncomingPayload(res.structuredContent as Record<string, unknown> | undefined);
    return;
  }
  const data = await apiJson<{ snapshot: BridgeSnapshot }>("/api/admiral/captains/select", {
    method: "POST",
    body: JSON.stringify({ captainId }),
  });
  uiState.snapshot = data.snapshot;
  renderAll();
}

async function selectEmpire(empire: EmpireId): Promise<void> {
  clearBanner();
  if (mcpConnected && mcpApp) {
    const res = await mcpApp.callServerTool({
      name: "admiral_app_select_empire",
      arguments: { empire },
    });
    applyIncomingPayload(res.structuredContent as Record<string, unknown> | undefined);
    return;
  }
  const data = await apiJson<{ snapshot: BridgeSnapshot }>("/api/admiral/factions/select", {
    method: "POST",
    body: JSON.stringify({ empire }),
  });
  uiState.snapshot = data.snapshot;
  renderAll();
}

async function executeSpaceMoltCommand(
  tool: string,
  action: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  clearBanner();
  if (mcpConnected && mcpApp) {
    // A trip answers on arrival, long after the SDK's 60 s default; the host may still cut it off.
    const res = await mcpApp.callServerTool(
      { name: "admiral_app_exec", arguments: { tool, action, args } },
      { timeout: 310_000 },
    );
    // A refused command is a result, not a rejected promise.
    if (res.isError) {
      const text = res.content.find((part) => part.type === "text");
      throw new Error(text?.type === "text" ? text.text : `${tool}/${action} failed`);
    }
    applyIncomingPayload(res.structuredContent as Record<string, unknown> | undefined);
    const sc = (res.structuredContent as Record<string, unknown> | undefined)?.commandResult as
      | Record<string, unknown>
      | undefined;
    if (sc?.resultText) showBanner(String(sc.resultText), "ok");
    return sc ?? {};
  }
  const data = await apiJson<{ commandResult: Record<string, unknown>; snapshot: BridgeSnapshot }>(
    "/api/admiral/command",
    {
      method: "POST",
      body: JSON.stringify({ tool, action, args }),
    },
  );
  uiState.snapshot = data.snapshot;
  const cr = data.commandResult;
  byId("cmd-meta").textContent = `${String(cr.tool ?? "")}/${String(cr.action ?? "")} · ${String(cr.mode ?? "")}`;
  byId("cmd-output").textContent = JSON.stringify(cr.structuredContent ?? cr, null, 2);
  if (typeof cr.resultText === "string") {
    showBanner(cr.resultText, "ok");
  }
  renderAll();
  return cr;
}

async function openSkillFile(skill: string, path: string): Promise<void> {
  const data = await apiJson<{ skill: string; path: string; content: string }>(
    `/api/admiral/skills/file?skill=${encodeURIComponent(skill)}&path=${encodeURIComponent(path)}`,
  );
  byId("skill-reader-title").textContent = `skill://${data.skill}/${data.path}`;
  byId("skill-reader-meta").textContent = `${data.content.length} chars`;
  byId("skill-reader-body").textContent = data.content;
}

function pct(val: number, max: number): number {
  if (!max || max <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((val / max) * 100)));
}

function renderRadar(snap: BridgeSnapshot): void {
  const svg = byId<SVGSVGElement>("sector-radar");
  while (svg.firstChild) svg.removeChild(svg.firstChild);

  const ns = "http://www.w3.org/2000/svg";
  const cx = 180;
  const cy = 180;

  const mk = (tag: string, attrs: Record<string, string | number>): SVGElement => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  };

  for (const r of [48, 96, 144]) {
    svg.appendChild(
      mk("circle", {
        cx,
        cy,
        r,
        fill: "none",
        stroke: "#1E293B",
        "stroke-width": 1,
        "stroke-dasharray": r === 144 ? "4 4" : "none",
      }),
    );
  }
  svg.appendChild(mk("line", { x1: 20, y1: cy, x2: 340, y2: cy, stroke: "#1E293B", "stroke-width": 1 }));
  svg.appendChild(mk("line", { x1: cx, y1: 20, x2: cx, y2: 340, stroke: "#1E293B", "stroke-width": 1 }));

  svg.appendChild(
    mk("polygon", {
      points: `${cx},${cy - 8} ${cx + 6},${cy + 6} ${cx},${cy + 3} ${cx - 6},${cy + 6}`,
      fill: "#06B6D4",
    }),
  );

  const kindColor: Record<string, string> = {
    station: "#10B981",
    belt: "#F59E0B",
    gate: "#38BDF8",
    anomaly: "#A78BFA",
    wreck: "#F43F5E",
  };

  for (const poi of snap.activeCaptain.system.pois) {
    const radius = Math.min(142, Math.max(24, poi.distanceAu * 56));
    const rad = (poi.angleDeg * Math.PI) / 180;
    const x = cx + Math.cos(rad) * radius;
    const y = cy + Math.sin(rad) * radius;
    const color = kindColor[poi.kind] || "#94A3B8";
    const isSelected = uiState.selectedPoiId === poi.id;

    if (isSelected) {
      svg.appendChild(
        mk("circle", {
          cx: x,
          cy: y,
          r: 11,
          fill: "none",
          stroke: "#06B6D4",
          "stroke-width": 1.5,
        }),
      );
    }

    const node = mk("circle", {
      cx: x,
      cy: y,
      r: poi.kind === "station" ? 6 : 5,
      fill: color,
      style: "cursor:pointer",
    });
    node.addEventListener("click", () => {
      uiState.selectedPoiId = poi.id;
      renderAll();
    });
    svg.appendChild(node);

    const label = mk("text", {
      x: x + 9,
      y: y + 4,
      fill: "#CBD5E1",
      "font-size": 10,
      "font-family": "JetBrains Mono, monospace",
    });
    label.textContent = poi.name;
    svg.appendChild(label);
  }
}

function connectionLabel(
  captain: { mode: "live" | "preview"; transport: "direct" | "gateway"; connected: boolean },
  previewLabel: string,
): string {
  // A disconnected gateway captain has no preview mode to fall back to.
  if (captain.transport === "gateway") return captain.connected ? "GATEWAY" : "OFFLINE";
  return captain.mode === "live" && captain.connected ? "LIVE v2" : previewLabel;
}

function renderAll(): void {
  const snap = uiState.snapshot;
  if (!snap) return;

  const cap = snap.activeCaptain;
  const modeLabel = connectionLabel(cap, "PREVIEW SIM");
  const connMode = mcpConnected ? "MCP App" : "Standalone + WebMCP";
  byId("header-meta").textContent =
    `${modeLabel} · ${connMode} · Tick ${snap.serverHealth.tick} · v${snap.serverHealth.version}`;

  const quickSel = byId<HTMLSelectElement>("captain-quick-select");
  quickSel.replaceChildren();
  for (const c of snap.captains) {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = `${c.username} (${c.empire})`;
    opt.selected = c.id === snap.activeCaptainId;
    quickSel.appendChild(opt);
  }

  for (const selectId of ["link-empire", "cred-empire"]) {
    const sel = byId<HTMLSelectElement>(selectId);
    const prev = sel.value;
    sel.replaceChildren();
    for (const emp of snap.empires) {
      const opt = document.createElement("option");
      opt.value = emp.id;
      opt.textContent = `${emp.name} (${emp.homeSystem})`;
      sel.appendChild(opt);
    }
    sel.value = prev || snap.focusedEmpire;
  }

  const hullPct = pct(cap.ship.hull, cap.ship.maxHull);
  const shieldPct = pct(cap.ship.shield, cap.ship.maxShield);
  const fuelPct = pct(cap.ship.fuel, cap.ship.maxFuel);
  const cargoPct = pct(cap.ship.cargoUsed, cap.ship.cargoCapacity);

  byId("kpi-ship-name").textContent = `${cap.ship.name}`;
  byId<HTMLDivElement>("meter-hull").style.width = `${hullPct}%`;
  byId("kpi-hull-meta").textContent = `${cap.ship.hullClass} · ${cap.ship.hull}/${cap.ship.maxHull} (${hullPct}%)`;

  byId("kpi-shield-pct").textContent = `${shieldPct}%`;
  byId<HTMLDivElement>("meter-shield").style.width = `${shieldPct}%`;
  byId("kpi-shield-meta").textContent = `${cap.ship.shield}/${cap.ship.maxShield} SHD`;

  byId("kpi-fuel-pct").textContent = `${fuelPct}%`;
  byId<HTMLDivElement>("meter-fuel").style.width = `${fuelPct}%`;
  byId("kpi-fuel-meta").textContent = `${cap.ship.fuel}/${cap.ship.maxFuel} units`;

  byId("kpi-credits").textContent = `${cap.credits.toLocaleString("en-US")} cr`;
  byId<HTMLDivElement>("meter-cargo").style.width = `${cargoPct}%`;
  byId("kpi-cargo-meta").textContent = `${cap.ship.cargoUsed}/${cap.ship.cargoCapacity} vol`;

  byId("system-title").textContent = `${cap.system.name} (${cap.system.id})`;
  byId("system-subtitle").textContent = `${cap.locationLabel} · ${cap.system.securityLabel}`;
  byId("btn-dock-toggle").textContent = cap.ship.docked ? "Undock" : "Dock";

  renderRadar(snap);

  const poiList = byId<HTMLUListElement>("poi-list");
  poiList.replaceChildren();
  for (const poi of cap.system.pois) {
    const li = document.createElement("li");
    li.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-item-col";
    const t = document.createElement("span");
    t.className = "list-item-title";
    t.textContent = poi.name;
    const sub = document.createElement("span");
    sub.className = "list-item-sub mono";
    sub.textContent = `${poi.kind} · ${poi.distanceAu.toFixed(1)} AU · ${poi.security}`;
    left.append(t, sub);
    const focusBtn = document.createElement("button");
    focusBtn.type = "button";
    focusBtn.className = "btn-secondary";
    focusBtn.textContent = uiState.selectedPoiId === poi.id ? "Targeted" : "Target";
    focusBtn.addEventListener("click", () => {
      uiState.selectedPoiId = poi.id;
      renderAll();
    });
    li.append(left, focusBtn);
    poiList.appendChild(li);
  }

  const nList = byId<HTMLUListElement>("neighbor-list");
  nList.replaceChildren();
  for (const n of cap.system.neighbors) {
    const li = document.createElement("li");
    li.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-item-col";
    const t = document.createElement("span");
    t.className = "list-item-title";
    t.textContent = `Jump → ${n.name}`;
    const sub = document.createElement("span");
    sub.className = "list-item-sub mono";
    sub.textContent = n.fuelCost === undefined ? "Adjacent system" : `Fuel ${n.fuelCost} · Toll ${n.gateToll} cr`;
    left.append(t, sub);
    const jumpBtn = document.createElement("button");
    jumpBtn.type = "button";
    jumpBtn.className = "btn-secondary";
    jumpBtn.textContent = "Jump";
    jumpBtn.addEventListener("click", () => {
      void executeSpaceMoltCommand("spacemolt", "jump", { id: n.id }).catch((err: unknown) =>
        showBanner(err instanceof Error ? err.message : String(err), "error"),
      );
    });
    li.append(left, jumpBtn);
    nList.appendChild(li);
  }

  byId("stance-current").textContent = cap.ship.defaultStance;
  document.querySelectorAll<HTMLButtonElement>("#stance-group .seg-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.stance === cap.ship.defaultStance);
  });

  const cargoList = byId<HTMLUListElement>("cargo-list");
  cargoList.replaceChildren();
  if (cap.ship.cargo.length === 0) {
    const li = document.createElement("li");
    li.className = "list-item";
    li.textContent = "Cargo hold empty";
    cargoList.appendChild(li);
  } else {
    for (const item of cap.ship.cargo) {
      const li = document.createElement("li");
      li.className = "list-item";
      const name = document.createElement("span");
      name.textContent = item.item;
      const qty = document.createElement("span");
      qty.className = "mono";
      qty.textContent = `${item.quantity}x (${item.quantity * item.unitVolume} vol)`;
      li.append(name, qty);
      cargoList.appendChild(li);
    }
  }

  const logList = byId<HTMLUListElement>("log-list");
  logList.replaceChildren();
  for (const entry of cap.captainsLog.slice(0, 5)) {
    const li = document.createElement("li");
    li.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-item-col";
    const text = document.createElement("span");
    text.textContent = entry.text;
    const tick = document.createElement("span");
    tick.className = "list-item-sub mono";
    tick.textContent = entry.createdAt ?? `Tick ${entry.tick}`;
    left.append(text, tick);
    li.appendChild(left);
    logList.appendChild(li);
  }

  const notifList = byId<HTMLUListElement>("notif-list");
  notifList.replaceChildren();
  for (const n of cap.notifications.slice(0, 5)) {
    const li = document.createElement("li");
    li.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-item-col";
    const text = document.createElement("span");
    text.textContent = n.text;
    const sub = document.createElement("span");
    sub.className = "list-item-sub mono";
    sub.textContent = `${n.kind} · Tick ${n.tick}`;
    left.append(text, sub);
    li.appendChild(left);
    notifList.appendChild(li);
  }

  const captainsList = byId<HTMLDivElement>("captains-list");
  captainsList.replaceChildren();
  for (const c of snap.captains) {
    const card = document.createElement("div");
    card.className = `captain-card${c.id === snap.activeCaptainId ? " is-active" : ""}`;

    const top = document.createElement("div");
    top.className = "captain-top";
    const nameEl = document.createElement("strong");
    nameEl.textContent = c.username;
    const tag = document.createElement("span");
    tag.className = `tag-inline ${c.mode === "live" && c.connected ? "is-live" : "is-preview"}`;
    tag.textContent = connectionLabel(c, "PREVIEW");
    top.append(nameEl, tag);

    const meta = document.createElement("div");
    meta.className = "list-item-sub mono";
    meta.textContent = `${c.empire.toUpperCase()} · ${c.locationLabel} · ${c.credits.toLocaleString("en-US")} cr · Connections: ${c.activeConnectionsHint}/4`;

    const actions = document.createElement("div");
    actions.className = "btn-row";
    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = c.id === snap.activeCaptainId ? "btn-primary" : "btn-secondary";
    selectBtn.textContent = c.id === snap.activeCaptainId ? "Active" : "Switch To";
    selectBtn.addEventListener("click", () => {
      void selectCaptain(c.id).catch((err: unknown) =>
        showBanner(err instanceof Error ? err.message : String(err), "error"),
      );
    });
    actions.appendChild(selectBtn);

    if (c.mode === "live" && c.connected) {
      const discBtn = document.createElement("button");
      discBtn.type = "button";
      discBtn.className = "btn-secondary";
      discBtn.textContent = "Disconnect";
      discBtn.addEventListener("click", () => {
        void apiJson<{ snapshot: BridgeSnapshot }>("/api/admiral/logout", {
          method: "POST",
          body: JSON.stringify({ captainId: c.id }),
        })
          .then((res) => {
            uiState.snapshot = res.snapshot;
            renderAll();
            showBanner(`Disconnected ${c.username}.`, "ok");
          })
          .catch((err: unknown) => showBanner(err instanceof Error ? err.message : String(err), "error"));
      });
      actions.appendChild(discBtn);
    }

    card.append(top, meta, actions);
    captainsList.appendChild(card);
  }

  const devBox = byId<HTMLDivElement>("device-auth-box");
  if (cap.pendingDeviceAuth) {
    devBox.hidden = false;
    devBox.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = cap.pendingDeviceAuth.userCode
      ? `Verification Code: ${cap.pendingDeviceAuth.userCode}`
      : "Approve Session Link";
    const link = document.createElement("a");
    link.href = cap.pendingDeviceAuth.verificationUri;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = cap.pendingDeviceAuth.verificationUri;
    if (mcpConnected && mcpApp) {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        void mcpApp?.openLink({ url: cap.pendingDeviceAuth!.verificationUri });
      });
    }
    devBox.append(title, link);
  } else {
    devBox.hidden = true;
  }

  const fGrid = byId<HTMLDivElement>("factions-grid");
  fGrid.replaceChildren();
  for (const emp of snap.empires) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `faction-card${emp.id === snap.focusedEmpire ? " is-active" : ""}`;
    const top = document.createElement("div");
    top.className = "faction-top";
    const name = document.createElement("strong");
    name.textContent = emp.name;
    const sys = document.createElement("span");
    sys.className = "tag-inline";
    sys.textContent = emp.homeSystem;
    top.append(name, sys);

    const spec = document.createElement("span");
    spec.className = "list-item-sub";
    spec.textContent = emp.specialty;

    btn.append(top, spec);
    btn.addEventListener("click", () => {
      uiState.liveEmpireInfo = null;
      void selectEmpire(emp.id).catch((err: unknown) =>
        showBanner(err instanceof Error ? err.message : String(err), "error"),
      );
    });
    fGrid.appendChild(btn);
  }

  const focused = snap.empires.find((e) => e.id === snap.focusedEmpire) ?? snap.empires[0];
  const fDetail = byId<HTMLDivElement>("faction-detail");
  fDetail.replaceChildren();
  const fTitle = document.createElement("strong");
  fTitle.textContent = `${focused.name} · Home System: ${focused.homeSystem}`;
  const fDoc = document.createElement("p");
  fDoc.className = "help-text";
  fDoc.textContent = `${focused.doctrine} Recommended roles: ${focused.recommendedRoles.join(", ")}.`;
  fDetail.append(fTitle, fDoc);
  if (uiState.liveEmpireInfo) {
    const pre = document.createElement("pre");
    pre.className = "code-box mono";
    pre.textContent = JSON.stringify(uiState.liveEmpireInfo, null, 2);
    fDetail.appendChild(pre);
  }

  const epList = byId<HTMLUListElement>("endpoints-list");
  epList.replaceChildren();
  const endpoints: Array<[string, string]> = [
    ["Local MCP Connector", `${window.location.origin}/mcp`],
    ["Agent Skills Index", `${window.location.origin}/.well-known/agent-skills/index.json`],
    ["WebMCP Discovery", `${window.location.origin}/.well-known/ard.json`],
    ...Object.entries(snap.officialEndpoints).map(([k, v]): [string, string] => [k, v]),
  ];
  for (const [label, url] of endpoints) {
    const li = document.createElement("li");
    li.className = "list-item";
    const l = document.createElement("span");
    l.textContent = label;
    const r = document.createElement("span");
    r.className = "muted-text";
    r.textContent = url;
    li.append(l, r);
    epList.appendChild(li);
  }

  const sCat = byId<HTMLDivElement>("skills-catalog");
  sCat.replaceChildren();
  for (const skill of uiState.skills) {
    const card = document.createElement("div");
    card.className = "skill-card";

    const head = document.createElement("div");
    head.className = "captain-top";
    const sName = document.createElement("strong");
    sName.textContent = `${skill.name}`;
    const sUri = document.createElement("span");
    sUri.className = "tag-inline is-live";
    sUri.textContent = skill.uri;
    head.append(sName, sUri);

    const sDesc = document.createElement("p");
    sDesc.className = "help-text";
    sDesc.textContent = `${skill.description} (${skill.source})`;

    const filesWrap = document.createElement("div");
    filesWrap.className = "skill-files-list";
    for (const f of skill.files) {
      const fBtn = document.createElement("button");
      fBtn.type = "button";
      fBtn.className = "skill-file-btn mono";
      const left = document.createElement("span");
      left.textContent = f.path;
      const right = document.createElement("span");
      right.className = "muted-text";
      right.textContent = `${f.size} B · ${f.digest.slice(0, 12)}`;
      fBtn.append(left, right);
      fBtn.addEventListener("click", () => {
        void openSkillFile(skill.name, f.path).catch((err: unknown) =>
          showBanner(err instanceof Error ? err.message : String(err), "error"),
        );
      });
      filesWrap.appendChild(fBtn);
    }

    card.append(head, sDesc, filesWrap);
    sCat.appendChild(card);
  }
}

function registerWebMcpTools(): void {
  const nav = navigator as Navigator & { modelContext?: NavigatorModelContext };
  const ctx = nav.modelContext;
  if (!ctx || typeof ctx.registerTool !== "function") return;

  const controller = new AbortController();
  const safeRegister = (tool: WebMcpToolSpec) => {
    try {
      Promise.resolve(ctx.registerTool?.(tool, { signal: controller.signal })).catch(() => undefined);
    } catch {
      // Ignore if host browser rejects duplicate registration.
    }
  };

  safeRegister({
    name: "admiral_get_state",
    description: "Read current SpaceMolt Admiral bridge snapshot, active captain, ship telemetry, and server tick.",
    inputSchema: { type: "object", properties: {} },
    execute: async () => {
      await refreshState(false);
      return uiState.snapshot;
    },
  });

  safeRegister({
    name: "admiral_select_captain",
    description: "Switch the active captain slot shown in SpaceMolt Admiral.",
    inputSchema: {
      type: "object",
      properties: { captainId: { type: "string" } },
      required: ["captainId"],
    },
    execute: async (args) => {
      await selectCaptain(String(args.captainId || ""));
      return uiState.snapshot?.activeCaptain ?? null;
    },
  });

  safeRegister({
    name: "admiral_select_empire",
    description: "Focus one of the five SpaceMolt empires in the Factions view.",
    inputSchema: {
      type: "object",
      properties: {
        empire: { type: "string", enum: ["solarian", "nebula", "crimson", "voidborn", "outerrim"] },
      },
      required: ["empire"],
    },
    execute: async (args) => {
      await selectEmpire(String(args.empire || "solarian") as EmpireId);
      setTab("factions");
      return uiState.snapshot?.focusedEmpire ?? null;
    },
  });

  safeRegister({
    name: "admiral_run_command",
    description: "Run a SpaceMolt API v2 {tool}/{action} command from the Admiral console.",
    inputSchema: {
      type: "object",
      properties: {
        tool: { type: "string" },
        action: { type: "string" },
        args: { type: "object" },
      },
      required: ["tool", "action"],
    },
    execute: async (args) => {
      return executeSpaceMoltCommand(
        String(args.tool || "spacemolt"),
        String(args.action || "get_state"),
        (args.args as Record<string, unknown>) ?? {},
      );
    },
  });

  safeRegister({
    name: "admiral_read_skill",
    description: "Read a SEP-2640 skill Markdown file served by SpaceMolt Admiral.",
    inputSchema: {
      type: "object",
      properties: {
        skill: { type: "string", enum: ["spacemolt", "admiral"] },
        path: { type: "string" },
      },
    },
    execute: async (args) => {
      const skill = String(args.skill || "spacemolt");
      const filePath = String(args.path || "SKILL.md");
      await openSkillFile(skill, filePath);
      setTab("skills");
      return { skill, path: filePath };
    },
  });

  window.addEventListener(
    "pagehide",
    (e) => {
      if (!e.persisted) controller.abort();
    },
    { signal: controller.signal },
  );
}

// A full log drops its oldest note on the next save, so that takes a second press.
let confirmedEviction = "";
let savingNote = false;
let captainSwitches = 0;

async function saveLogNote(input: HTMLInputElement): Promise<void> {
  const content = input.value.trim();
  if (!content || savingNote) return;
  savingNote = true;
  try {
    const switches = captainSwitches;
    const draft = `${uiState.snapshot?.activeCaptainId}\n${content}`;
    const confirmed = confirmedEviction === draft;
    // Spent before sending: after a timeout the game may already hold the note.
    confirmedEviction = "";
    if (!confirmed && uiState.snapshot?.activeCaptain.mode === "live") {
      const list = await executeSpaceMoltCommand("spacemolt_social", "captains_log_list", {});
      // The add goes to whoever is active, and only this captain's log was checked.
      if (captainSwitches !== switches) throw new Error("Captain changed, so the note was not saved.");
      const page = (list.structuredContent ?? {}) as { total_count?: number; max_entries?: number };
      if (page.max_entries && (page.total_count ?? 0) >= page.max_entries) {
        confirmedEviction = draft;
        showBanner("The log is full: saving drops the oldest note. Press Save again to confirm.", "error");
        return;
      }
    }
    await executeSpaceMoltCommand("spacemolt_social", "captains_log_add", { content });
    if (input.value.trim() === content) input.value = "";
  } finally {
    savingNote = false;
  }
}

function wireEvents(): void {
  document.querySelectorAll<HTMLButtonElement>(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab as TabId | undefined;
      if (tab) setTab(tab);
    });
  });

  byId<HTMLSelectElement>("captain-quick-select").addEventListener("change", (e) => {
    const target = e.currentTarget as HTMLSelectElement;
    void selectCaptain(target.value).catch((err: unknown) =>
      showBanner(err instanceof Error ? err.message : String(err), "error"),
    );
  });

  byId("btn-refresh").addEventListener("click", () => {
    void refreshState(true).catch((err: unknown) =>
      showBanner(err instanceof Error ? err.message : String(err), "error"),
    );
  });

  byId("btn-open-auth").addEventListener("click", () => setTab("captains"));

  byId("btn-dock-toggle").addEventListener("click", () => {
    const docked = uiState.snapshot?.activeCaptain.ship.docked ?? true;
    void executeSpaceMoltCommand("spacemolt", docked ? "undock" : "dock", {}).catch((err: unknown) =>
      showBanner(err instanceof Error ? err.message : String(err), "error"),
    );
  });

  byId("btn-refuel").addEventListener("click", () => {
    void executeSpaceMoltCommand("spacemolt", "refuel", {}).catch((err: unknown) =>
      showBanner(err instanceof Error ? err.message : String(err), "error"),
    );
  });

  byId("btn-route-first").addEventListener("click", () => {
    const neighbor = uiState.snapshot?.activeCaptain.system.neighbors[0]?.id;
    if (!neighbor) {
      showBanner("No adjacent system known yet; run get_state first.", "error");
      return;
    }
    void executeSpaceMoltCommand("spacemolt", "find_route", { id: neighbor }).catch(
      (err: unknown) => showBanner(err instanceof Error ? err.message : String(err), "error"),
    );
  });

  document.querySelectorAll<HTMLButtonElement>("#stance-group .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stance = btn.dataset.stance || "auto";
      void executeSpaceMoltCommand("spacemolt_battle", "default_stance", { id: stance }).catch(
        (err: unknown) => showBanner(err instanceof Error ? err.message : String(err), "error"),
      );
    });
  });

  byId<HTMLFormElement>("log-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void saveLogNote(byId<HTMLInputElement>("log-input")).catch((err: unknown) =>
      showBanner(err instanceof Error ? err.message : String(err), "error"),
    );
  });

  byId("btn-start-link").addEventListener("click", () => {
    const username = byId<HTMLInputElement>("link-username").value.trim() || undefined;
    const empire = byId<HTMLSelectElement>("link-empire").value as EmpireId;
    void apiJson<{ snapshot: BridgeSnapshot; message: string }>("/api/admiral/login-link", {
      method: "POST",
      body: JSON.stringify({ username, empire }),
    })
      .then((res) => {
        uiState.snapshot = res.snapshot;
        renderAll();
        showBanner(res.message, "ok");
      })
      .catch((err: unknown) => showBanner(err instanceof Error ? err.message : String(err), "error"));
  });

  byId("btn-poll-link").addEventListener("click", () => {
    const captainId = uiState.snapshot?.activeCaptainId;
    void apiJson<{ snapshot: BridgeSnapshot; message: string }>("/api/admiral/login-link/poll", {
      method: "POST",
      body: JSON.stringify({ captainId }),
    })
      .then((res) => {
        uiState.snapshot = res.snapshot;
        renderAll();
        showBanner(res.message, "ok");
      })
      .catch((err: unknown) => showBanner(err instanceof Error ? err.message : String(err), "error"));
  });

  byId<HTMLFormElement>("cred-login-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const userInput = byId<HTMLInputElement>("cred-user");
    const passInput = byId<HTMLInputElement>("cred-pass");
    const empire = byId<HTMLSelectElement>("cred-empire").value as EmpireId;
    void apiJson<{ snapshot: BridgeSnapshot; message: string }>("/api/admiral/login", {
      method: "POST",
      body: JSON.stringify({
        username: userInput.value.trim(),
        password: passInput.value,
        empire,
      }),
    })
      .then((res) => {
        passInput.value = "";
        uiState.snapshot = res.snapshot;
        renderAll();
        showBanner(res.message, "ok");
        setTab("bridge");
      })
      .catch((err: unknown) => {
        passInput.value = "";
        showBanner(err instanceof Error ? err.message : String(err), "error");
      });
  });

  byId("btn-query-empire").addEventListener("click", () => {
    const empire = uiState.snapshot?.focusedEmpire ?? "solarian";
    void executeSpaceMoltCommand("spacemolt", "get_empire_info", { id: empire })
      .then((cr) => {
        uiState.liveEmpireInfo = (cr.structuredContent as Record<string, unknown>) ?? cr;
        renderAll();
      })
      .catch((err: unknown) => showBanner(err instanceof Error ? err.message : String(err), "error"));
  });

  document.querySelectorAll<HTMLButtonElement>("#command-presets button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tool = btn.dataset.tool || "spacemolt";
      const action = btn.dataset.action || "get_state";
      const rawArgs = btn.dataset.args || "{}";
      byId<HTMLSelectElement>("cmd-tool").value = tool;
      byId<HTMLInputElement>("cmd-action").value = action;
      byId<HTMLTextAreaElement>("cmd-args").value = rawArgs;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawArgs) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      void executeSpaceMoltCommand(tool, action, parsed).catch((err: unknown) =>
        showBanner(err instanceof Error ? err.message : String(err), "error"),
      );
    });
  });

  byId<HTMLFormElement>("cmd-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const tool = byId<HTMLSelectElement>("cmd-tool").value;
    const action = byId<HTMLInputElement>("cmd-action").value.trim();
    const rawArgs = byId<HTMLTextAreaElement>("cmd-args").value.trim() || "{}";
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawArgs) as Record<string, unknown>;
    } catch {
      showBanner("Invalid JSON arguments.", "error");
      return;
    }
    void executeSpaceMoltCommand(tool, action, parsed).catch((err: unknown) =>
      showBanner(err instanceof Error ? err.message : String(err), "error"),
    );
  });
}

function applyMcpHostContext(ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

async function init(): Promise<void> {
  wireEvents();
  registerWebMcpTools();

  if (isEmbeddedIframe) {
    try {
      const app = new App({ name: "SpaceMoltAdmiral", version: "0.1.0" });
      app.ontoolresult = (params) => {
        applyIncomingPayload(params.structuredContent as Record<string, unknown> | undefined);
      };
      app.ontoolinput = () => {
        clearBanner();
      };
      app.onhostcontextchanged = (ctx) => {
        applyMcpHostContext(ctx);
      };
      app.onteardown = async () => ({});

      const transport = new PostMessageTransport(window.parent, window.parent);
      await app.connect(transport);
      mcpApp = app;
      mcpConnected = true;
      applyMcpHostContext(app.getHostContext());
    } catch {
      mcpConnected = false;
    }
  }

  try {
    await refreshState(false);
    if (uiState.skills.length > 0 && byId("skill-reader-title").textContent === "Skill Resource Reader") {
      await openSkillFile("spacemolt", "SKILL.md").catch(() => undefined);
    }
  } catch (err) {
    showBanner(err instanceof Error ? err.message : "Failed to load Admiral telemetry.", "error");
  }
}

void init();
