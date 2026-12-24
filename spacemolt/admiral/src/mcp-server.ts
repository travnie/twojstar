import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod/v4";
import { getSkillCatalog, inspectSkillsCatalog, readSkillFileText } from "./skills-catalog.js";
import { AdmiralEngine, EMPIRE_CATALOG, type EmpireId } from "./spacemolt-client.js";

export const ADMIRAL_UI_URI = "ui://spacemolt/admiral-v1.html";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_HTML_PATH = path.resolve(__dirname, "..", "dist", "index.html");

let cachedUiHtml: string | null = null;

export function clearUiHtmlCache(): void {
  cachedUiHtml = null;
}

export async function loadBuiltUiHtml(): Promise<string> {
  if (cachedUiHtml && process.env.NODE_ENV === "production") {
    return cachedUiHtml;
  }
  try {
    const html = await readFile(DIST_HTML_PATH, "utf8");
    cachedUiHtml = html;
    return html;
  } catch {
    return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>SpaceMolt Admiral</title></head>
<body style="background:#07090E;color:#E2E8F0;font-family:sans-serif;padding:24px;">
  <h1>SpaceMolt Admiral UI bundle not built yet</h1>
  <p>Run <code>npm run build:ui --workspace=spacemolt/admiral</code> to generate <code>dist/index.html</code>.</p>
</body>
</html>`;
  }
}

const EMPIRE_IDS = ["solarian", "nebula", "crimson", "voidborn", "outerrim"] as const;

function compactChatText(text: string, maxLen = 600): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function compactChatData(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return value.length > 500 ? `${value.slice(0, 499)}…` : value;
  }
  if (depth >= 4) {
    if (Array.isArray(value)) return `[${value.length} items]`;
    return "[nested object]";
  }
  if (Array.isArray(value)) {
    const limit = 12;
    const head = value.slice(0, limit).map((item) => compactChatData(item, depth + 1));
    if (value.length > limit) {
      head.push({ _truncatedItems: value.length - limit, total: value.length });
    }
    return head;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    for (const [k, v] of entries.slice(0, 24)) {
      out[k] = compactChatData(v, depth + 1);
    }
    if (entries.length > 24) {
      out._truncatedKeys = entries.length - 24;
    }
    return out;
  }
  return String(value);
}

export async function createAdmiralMcpServer(engine: AdmiralEngine): Promise<McpServer> {
  const server = new McpServer({
    name: "spacemolt-admiral",
    version: "0.1.0",
  });

  // Attach SEP-2640 skills before connecting transport.
  const skillCatalog = await getSkillCatalog();
  skillCatalog.attach(server);

  registerAppResource(
    server,
    "SpaceMolt Admiral Bridge",
    ADMIRAL_UI_URI,
    {
      description:
        "Interactive SpaceMolt Admiral command bridge UI (captains, factions, telemetry, radar, API v2 commands, and SEP-2640 MCP skills).",
      _meta: {
        ui: {
          prefersBorder: true,
          csp: {
            connectDomains: ["https://game.spacemolt.com", "https://spacemolt.com"],
            resourceDomains: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"],
          },
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: ADMIRAL_UI_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: await loadBuiltUiHtml(),
          _meta: {
            ui: {
              prefersBorder: true,
              csp: {
                connectDomains: ["https://game.spacemolt.com", "https://spacemolt.com"],
                resourceDomains: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"],
              },
            },
            "openai/widgetDescription":
              "Interactive SpaceMolt Admiral bridge with multi-captain switcher, five-empire selector, ship telemetry, system radar, API v2 console, and SEP-2640 MCP skills.",
          },
        },
      ],
    }),
  );

  // Only admiral_bridge renders an inline MCP App widget in chat so turn-by-turn
  // gameplay tools never spam duplicate widget cards into the conversation.
  registerAppTool(
    server,
    "admiral_bridge",
    {
      title: "SpaceMolt Admiral Bridge",
      description:
        "Open or refresh the single interactive SpaceMolt Admiral command bridge widget. Call once when visual telemetry is needed; use quiet headless tools (admiral_command, admiral_captains, admiral_factions, admiral_skills_catalog) for follow-up actions so chat does not accumulate duplicate widgets.",
      inputSchema: z.object({
        tab: z.enum(["bridge", "captains", "factions", "operations", "skills"]).optional(),
        refreshHealth: z.boolean().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        ui: { resourceUri: ADMIRAL_UI_URI },
        "openai/outputTemplate": ADMIRAL_UI_URI,
        "openai/toolInvocation/invoking": "Syncing Admiral command bridge…",
        "openai/toolInvocation/invoked": "Admiral command bridge synced",
      },
    },
    async (args) => {
      const [snapshot, skills] = await Promise.all([
        engine.getBridgeSnapshot(Boolean(args.refreshHealth)),
        inspectSkillsCatalog(),
      ]);
      const cap = snapshot.activeCaptain;
      return {
        content: [
          {
            type: "text",
            text: `Admiral Bridge [${snapshot.mode.toUpperCase()}] · Tick ${snapshot.serverHealth.tick} · Captain ${cap.username} (${cap.empire}) @ ${cap.locationLabel} · Fuel ${cap.ship.fuel}/${cap.ship.maxFuel} · Credits ${cap.credits.toLocaleString("en-US")} cr`,
          },
        ],
        structuredContent: {
          viewTab: args.tab ?? "bridge",
          snapshot,
          skills,
        },
      };
    },
  );

  server.registerTool(
    "admiral_captains",
    {
      title: "Admiral Captain Roster & Auth",
      description:
        "Headless captain management (no widget emitted): list slots, switch active captain, start or poll official login_link device auth, or disconnect a live session.",
      inputSchema: z.object({
        action: z.enum(["list", "select", "start_login_link", "poll_login_link", "disconnect"]),
        captainId: z.string().optional(),
        username: z.string().optional(),
        empire: z.enum(EMPIRE_IDS).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      let summary = "";
      let authAction: Record<string, unknown> | null = null;

      if (args.action === "select") {
        if (!args.captainId) {
          throw new Error("captainId is required when action is 'select'.");
        }
        const selected = await engine.activateCaptain(args.captainId);
        summary = `Switched active captain to ${selected.username} (${selected.empire}, ${selected.mode}).`;
      } else if (args.action === "start_login_link") {
        const started = await engine.startDeviceLogin(args.username, args.empire as EmpireId | undefined);
        authAction = started;
        summary = `Started login_link for ${started.captainId}. Verification URL: ${started.verificationUri}${started.userCode ? ` (code: ${started.userCode})` : ""}`;
      } else if (args.action === "poll_login_link") {
        const polled = await engine.pollDeviceLogin(args.captainId);
        authAction = polled;
        summary = polled.message;
      } else if (args.action === "disconnect") {
        const targetId = args.captainId ?? engine.getActiveCaptain().id;
        engine.disconnectLiveCaptain(targetId);
        summary = `Disconnected live session for captain ${targetId}.`;
      } else {
        const active = engine.getActiveCaptain();
        summary = `Active captain: ${active.username} (${active.empire}, ${active.mode}).`;
      }

      const snapshot = await engine.getBridgeSnapshot(false);

      return {
        content: [{ type: "text", text: compactChatText(summary) }],
        structuredContent: {
          activeCaptainId: snapshot.activeCaptainId,
          focusedEmpire: snapshot.focusedEmpire,
          authAction,
          captains: snapshot.captains,
        },
      };
    },
  );

  server.registerTool(
    "admiral_factions",
    {
      title: "Admiral Empire & Faction Console",
      description:
        "Headless empire lookup (no widget emitted): inspect and focus one of the five SpaceMolt empires (solarian, nebula, crimson, voidborn, outerrim) and optionally query live spacemolt/get_empire_info.",
      inputSchema: z.object({
        empire: z.enum(EMPIRE_IDS).optional(),
        fetchLiveInfo: z.boolean().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      const selectedEmpire = args.empire
        ? engine.selectEmpire(args.empire)
        : EMPIRE_CATALOG.find((e) => e.id === engine.getActiveCaptain().empire) ?? EMPIRE_CATALOG[0];

      let liveEmpireInfo: Record<string, unknown> | null = null;
      if (args.fetchLiveInfo) {
        const res = await engine.executeCommand("spacemolt", "get_empire_info", {
          empire: selectedEmpire.id,
        });
        liveEmpireInfo = compactChatData(res.structuredContent) as Record<string, unknown>;
      }

      return {
        content: [
          {
            type: "text",
            text: `${selectedEmpire.name} (${selectedEmpire.homeSystem}) — ${selectedEmpire.specialty}. ${selectedEmpire.doctrine}`,
          },
        ],
        structuredContent: {
          selectedEmpire,
          liveEmpireInfo,
        },
      };
    },
  );

  server.registerTool(
    "admiral_command",
    {
      title: "SpaceMolt v2 Command Runner",
      description:
        "Quietly execute a SpaceMolt API v2 {tool}/{action} command without rendering a chat widget or flooding verbose game dumps. Returns concise summary and bounded structured deltas.",
      inputSchema: z.object({
        tool: z.string().min(1),
        action: z.string().min(1),
        args: z.record(z.string(), z.unknown()).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      const commandResult = await engine.executeCommand(args.tool, args.action, args.args ?? {});
      const cap = engine.getActiveCaptain();
      return {
        content: [{ type: "text", text: compactChatText(commandResult.resultText) }],
        structuredContent: {
          mode: commandResult.mode,
          cached: commandResult.cached,
          tool: commandResult.tool,
          action: commandResult.action,
          captain: {
            id: cap.id,
            username: cap.username,
            empire: cap.empire,
            locationLabel: cap.locationLabel,
            docked: cap.ship.docked,
            hull: cap.ship.hull,
            fuel: cap.ship.fuel,
            credits: cap.credits,
          },
          result: compactChatData(commandResult.structuredContent),
        },
      };
    },
  );

  server.registerTool(
    "admiral_skills_catalog",
    {
      title: "SEP-2640 MCP Skills Inspector",
      description:
        "Headless SEP-2640 skills reader (no widget emitted): inspect canonical spacemolt and admiral skills served over MCP and read a requested skill file.",
      inputSchema: z.object({
        skill: z.string().optional(),
        path: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const skills = await inspectSkillsCatalog();
      const targetSkill = args.skill || "spacemolt";
      const targetPath = args.path || "SKILL.md";
      const fileContent = await readSkillFileText(targetSkill, targetPath);

      return {
        content: [
          {
            type: "text",
            text: fileContent
              ? `Loaded skill://${targetSkill}/${targetPath} (${fileContent.length} chars).`
              : `Listed ${skills.length} SEP-2640 MCP skills.`,
          },
        ],
        structuredContent: {
          skills: skills.map((s) => ({
            uri: s.uri,
            name: s.name,
            description: s.description,
            fileCount: s.files.length,
          })),
          selectedSkillFile: fileContent
            ? { skill: targetSkill, path: targetPath, content: fileContent }
            : null,
        },
      };
    },
  );

  // App-only interactive tools (called directly from the MCP App iframe via app.callServerTool)
  registerAppTool(
    server,
    "admiral_app_refresh",
    {
      title: "Refresh Admiral Snapshot",
      description: "Internal widget action: refresh bridge snapshot and skills list.",
      inputSchema: z.object({
        refreshHealth: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      _meta: {
        ui: {
          resourceUri: ADMIRAL_UI_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const [snapshot, skills] = await Promise.all([
        engine.getBridgeSnapshot(Boolean(args.refreshHealth)),
        inspectSkillsCatalog(),
      ]);
      return {
        content: [{ type: "text", text: "Snapshot refreshed." }],
        structuredContent: { snapshot, skills },
      };
    },
  );

  registerAppTool(
    server,
    "admiral_app_select_captain",
    {
      title: "Widget Select Captain",
      description: "Internal widget action: switch active captain.",
      inputSchema: z.object({ captainId: z.string().min(1) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: {
        ui: {
          resourceUri: ADMIRAL_UI_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const selected = await engine.activateCaptain(args.captainId);
      const snapshot = await engine.getBridgeSnapshot(false);
      return {
        content: [{ type: "text", text: `Selected ${selected.username}` }],
        structuredContent: { snapshot },
      };
    },
  );

  registerAppTool(
    server,
    "admiral_app_select_empire",
    {
      title: "Widget Select Empire",
      description: "Internal widget action: focus an empire.",
      inputSchema: z.object({ empire: z.enum(EMPIRE_IDS) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: {
        ui: {
          resourceUri: ADMIRAL_UI_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const empire = engine.selectEmpire(args.empire);
      const snapshot = await engine.getBridgeSnapshot(false);
      return {
        content: [{ type: "text", text: `Focused ${empire.name}` }],
        structuredContent: { snapshot },
      };
    },
  );

  registerAppTool(
    server,
    "admiral_app_exec",
    {
      title: "Widget Execute SpaceMolt Command",
      description: "Internal widget action: run a SpaceMolt API v2 {tool}/{action}.",
      inputSchema: z.object({
        tool: z.string().min(1),
        action: z.string().min(1),
        args: z.record(z.string(), z.unknown()).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      _meta: {
        ui: {
          resourceUri: ADMIRAL_UI_URI,
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const commandResult = await engine.executeCommand(args.tool, args.action, args.args ?? {});
      const snapshot = await engine.getBridgeSnapshot(false);
      return {
        content: [{ type: "text", text: commandResult.resultText }],
        structuredContent: { commandResult, snapshot },
      };
    },
  );

  return server;
}
