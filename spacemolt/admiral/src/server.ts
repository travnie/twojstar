import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readGatewayConfig, type GatewayConfig } from "./gateway-client.js";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { ADMIRAL_UI_URI, createAdmiralMcpServer, loadBuiltUiHtml } from "./mcp-server.js";
import { inspectSkillsCatalog, readSkillFileText } from "./skills-catalog.js";
import { AdmiralEngine, type EmpireId } from "./spacemolt-client.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(__dirname, "..", "assets");
const SERVED_ASSETS = new Map<string, string>([
  ["/assets/icon.png", "image/png"],
  ["/assets/icon.svg", "image/svg+xml; charset=utf-8"],
  ["/assets/skill-badge.png", "image/png"],
]);

const MAX_BODY_BYTES = 256 * 1024;
const VALID_EMPIRES = new Set<EmpireId>(["solarian", "nebula", "crimson", "voidborn", "outerrim"]);

class HttpBodyError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new HttpBodyError(413, "Request payload exceeds 256 KB limit.");
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new HttpBodyError(413, "Request payload exceeds 256 KB limit.");
    }
    chunks.push(buf);
  }

  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpBodyError(400, "JSON body must be an object.");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpBodyError) throw error;
    throw new HttpBodyError(400, "Malformed JSON payload.");
  }
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LOOPBACK_BIND_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

export interface BindDecision {
  host: string;
  error: string | null;
}

export interface BindEnv {
  HOST?: string;
  K_SERVICE?: string;
  ADMIRAL_TOKEN?: string;
}

/**
 * Pure bind-address decision for the entrypoint: HOST wins, then 0.0.0.0 on
 * Cloud Run (K_SERVICE set), else loopback. Fails closed: a non-loopback bind
 * without ADMIRAL_TOKEN is refused before the server listens.
 */
export function decideBindAddress(env: BindEnv = process.env): BindDecision {
  const explicit = env.HOST?.trim();
  const host = explicit ? explicit : env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";
  if (!LOOPBACK_BIND_HOSTS.has(host.toLowerCase()) && !env.ADMIRAL_TOKEN) {
    return {
      host,
      error: `Refusing to listen on non-loopback address ${host} without ADMIRAL_TOKEN set. Set ADMIRAL_TOKEN or bind to a loopback HOST (127.0.0.1, ::1, localhost).`,
    };
  }
  return { host, error: null };
}

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time comparison over the SHA-256 digests of both values. */
function constantTimeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256Digest(a), sha256Digest(b));
}

/**
 * Extracts the presented token from the Authorization header: Bearer scheme,
 * or HTTP Basic with the token as the password (any user name). Returns null
 * when the header is missing or malformed. The token is never read from the
 * URL and never logged.
 */
function presentedToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string") return null;
  const match = /^([A-Za-z]+)[ \t]+(\S.*)$/.exec(header.trim());
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const credentials = match[2].trim();
  if (scheme === "bearer") return credentials;
  if (scheme === "basic") {
    let decoded: string;
    try {
      decoded = Buffer.from(credentials, "base64").toString("utf8");
    } catch {
      return null;
    }
    const separator = decoded.indexOf(":");
    if (separator === -1) return null;
    return decoded.slice(separator + 1);
  }
  return null;
}

function isAuthorized(req: IncomingMessage, token: string): boolean {
  const presented = presentedToken(req);
  return presented !== null && constantTimeEqual(presented, token);
}

function allowedOriginsFromEnv(): Set<string> {
  return new Set(
    (process.env.ADMIRAL_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
}

function splitHostPort(hostHeader: string): { hostname: string; port: string } {
  if (hostHeader.startsWith("[")) {
    const end = hostHeader.indexOf("]");
    if (end !== -1) {
      return {
        hostname: hostHeader.slice(0, end + 1).toLowerCase(),
        port: hostHeader[end + 1] === ":" ? hostHeader.slice(end + 2) : "",
      };
    }
  }
  const idx = hostHeader.lastIndexOf(":");
  if (idx !== -1) {
    return { hostname: hostHeader.slice(0, idx).toLowerCase(), port: hostHeader.slice(idx + 1) };
  }
  return { hostname: hostHeader.toLowerCase(), port: "" };
}

/**
 * Returns the Origin header value when it is allowed, null when the request
 * carries no Origin header, and false when the origin must be rejected.
 * X-Forwarded-Host is deliberately ignored.
 */
function resolveRequestOrigin(req: IncomingMessage): string | null | false {
  const origin = req.headers.origin;
  if (origin === undefined) return null;
  const trimmed = origin.trim();
  if (allowedOriginsFromEnv().has(trimmed)) return trimmed;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }

  const { hostname, port } = splitHostPort(req.headers.host || "127.0.0.1:3000");
  if (url.hostname.toLowerCase() === hostname) {
    // A port-less Host header means the client used the scheme default port.
    const originPort = url.port || (url.protocol === "https:" ? "443" : "80");
    if (port ? port === originPort : url.port === "") return trimmed;
  }
  // Only on a loopback Host: a hosted instance must not trust pages from the visitor's machine.
  if (LOOPBACK_HOSTNAMES.has(hostname) && LOOPBACK_HOSTNAMES.has(url.hostname.toLowerCase())) return trimmed;
  return false;
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, Mcp-Session-Id, Last-Event-ID, Mcp-Protocol-Version");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  setCorsHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, error: unknown): void {
  const status = error instanceof HttpBodyError ? error.status : 400;
  const message = error instanceof Error ? error.message : String(error);
  sendJson(res, status, { error: message });
}

export function createAdmiralHttpServer(engine = new AdmiralEngine()): http.Server {
  return http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || "127.0.0.1:3000";
      const url = new URL(req.url || "/", `http://${host}`);
      const method = (req.method || "GET").toUpperCase();

      // Every response depends on Origin, including ones without it (cacheable assets).
      res.setHeader("Vary", "Origin");

      const requestOrigin = resolveRequestOrigin(req);
      if (requestOrigin === false) {
        // Reject before reading the body or running any handler, for every method.
        req.resume();
        res.statusCode = 403;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end("Forbidden: origin not allowed");
        return;
      }
      // Auth gate, before the body is read or any handler runs. With
      // ADMIRAL_TOKEN set, every request except OPTIONS preflight must present
      // it; without a token, only loopback Host headers are served (DNS
      // rebinding protection). The token is read per request so tests can
      // toggle it through the environment.
      const token = process.env.ADMIRAL_TOKEN;
      if (token) {
        if (method !== "OPTIONS" && !isAuthorized(req, token)) {
          req.resume();
          // An allowed cross-origin request keeps its CORS headers on the 401.
          if (requestOrigin !== null) {
            res.setHeader("Access-Control-Allow-Origin", requestOrigin);
          }
          setCorsHeaders(res);
          res.statusCode = 401;
          res.setHeader("WWW-Authenticate", 'Basic realm="Admiral", charset="UTF-8"');
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end("Unauthorized: a valid Admiral token is required");
          return;
        }
      } else {
        const { hostname } = splitHostPort(req.headers.host || "");
        if (!LOOPBACK_HOSTNAMES.has(hostname)) {
          req.resume();
          res.statusCode = 403;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end("Forbidden: host not allowed");
          return;
        }
      }

      if (requestOrigin !== null) {
        // Set before routing so every response path (JSON, SSE via the MCP
        // transport, static files) inherits the reflected origin.
        res.setHeader("Access-Control-Allow-Origin", requestOrigin);
      }

      if (method === "OPTIONS") {
        setCorsHeaders(res);
        res.statusCode = 204;
        res.end();
        return;
      }

      if (url.pathname === "/mcp") {
        setCorsHeaders(res);
        const parsedBody = method === "POST" ? await readJsonBody(req) : undefined;
        const mcpServer = await createAdmiralMcpServer(engine);
        const transport = new NodeStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });

        let cleanedUp = false;
        const cleanup = () => {
          if (cleanedUp) return;
          cleanedUp = true;
          void transport.close().catch(() => undefined);
          void mcpServer.close().catch(() => undefined);
        };
        res.on("close", cleanup);

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
        return;
      }

      if ((url.pathname === "/" || url.pathname === "/index.html") && method === "GET") {
        const html = await loadBuiltUiHtml();
        setCorsHeaders(res);
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Link", '</.well-known/ard.json>; rel="describedby"');
        res.end(html);
        return;
      }

      const assetContentType = method === "GET" ? SERVED_ASSETS.get(url.pathname) : undefined;
      if (assetContentType) {
        const fileName = path.basename(url.pathname);
        const bytes = await readFile(path.join(ASSETS_DIR, fileName));
        setCorsHeaders(res);
        res.statusCode = 200;
        res.setHeader("Content-Type", assetContentType);
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.end(bytes);
        return;
      }

      if (url.pathname === "/.well-known/ard.json" && method === "GET") {
        sendJson(res, 200, {
          name: "SpaceMolt Admiral",
          version: "0.1.0",
          description: "MCP App, SEP-2640 Skills over MCP Server, and WebMCP Command Bridge for SpaceMolt v2.",
          icons: [
            { src: "/assets/icon.svg", mimeType: "image/svg+xml", sizes: ["512x512"] },
            { src: "/assets/icon.png", mimeType: "image/png", sizes: ["512x512"] },
          ],
          mcp: {
            endpoint: "/mcp",
            transport: "streamable-http",
            uiResourceUri: ADMIRAL_UI_URI,
            extensions: ["io.modelcontextprotocol/ui", "io.modelcontextprotocol/skills"],
          },
          webmcp: {
            enabled: true,
            tools: [
              "admiral_get_state",
              "admiral_select_captain",
              "admiral_select_empire",
              "admiral_run_command",
              "admiral_read_skill",
            ],
          },
        });
        return;
      }

      if (url.pathname === "/.well-known/agent-skills/index.json" && method === "GET") {
        const skills = await inspectSkillsCatalog();
        sendJson(res, 200, {
          $schema: "https://agentskills.io/schemas/index-v0.2.0.json",
          skills: skills.map((s) => ({
            name: s.name,
            type: "skill-md",
            description: s.description,
            uri: s.uri,
            url: `/api/admiral/skills/file?skill=${encodeURIComponent(s.name)}&path=SKILL.md`,
            files: s.files,
          })),
        });
        return;
      }

      if (url.pathname === "/api/admiral/health" && method === "GET") {
        const health = await engine.fetchHealth(url.searchParams.get("refresh") === "1");
        sendJson(res, 200, { ok: true, serverHealth: health });
        return;
      }

      if (url.pathname === "/api/admiral/state" && method === "GET") {
        const refresh = url.searchParams.get("refresh") === "1";
        const [snapshot, skills] = await Promise.all([
          engine.getBridgeSnapshot(refresh),
          inspectSkillsCatalog(),
        ]);
        sendJson(res, 200, { snapshot, skills });
        return;
      }

      if (url.pathname === "/api/admiral/captains/select" && method === "POST") {
        const body = await readJsonBody(req);
        const captainId = typeof body.captainId === "string" ? body.captainId : "";
        if (!captainId) throw new HttpBodyError(400, "captainId is required.");
        await engine.activateCaptain(captainId);
        const snapshot = await engine.getBridgeSnapshot(false);
        sendJson(res, 200, { snapshot });
        return;
      }

      if (url.pathname === "/api/admiral/factions/select" && method === "POST") {
        const body = await readJsonBody(req);
        const empire = typeof body.empire === "string" ? (body.empire.toLowerCase() as EmpireId) : null;
        if (!empire || !VALID_EMPIRES.has(empire)) {
          throw new HttpBodyError(400, "Valid empire id is required.");
        }
        const selectedEmpire = engine.selectEmpire(empire);
        const snapshot = await engine.getBridgeSnapshot(false);
        sendJson(res, 200, { selectedEmpire, snapshot });
        return;
      }

      if (url.pathname === "/api/admiral/login-link" && method === "POST") {
        const body = await readJsonBody(req);
        const username = typeof body.username === "string" ? body.username : undefined;
        const empireRaw = typeof body.empire === "string" ? (body.empire.toLowerCase() as EmpireId) : undefined;
        const empire = empireRaw && VALID_EMPIRES.has(empireRaw) ? empireRaw : undefined;
        const result = await engine.startDeviceLogin(username, empire);
        const snapshot = await engine.getBridgeSnapshot(false);
        sendJson(res, 200, { ...result, snapshot });
        return;
      }

      if (url.pathname === "/api/admiral/login-link/poll" && method === "POST") {
        const body = await readJsonBody(req);
        const captainId = typeof body.captainId === "string" ? body.captainId : undefined;
        const result = await engine.pollDeviceLogin(captainId);
        const snapshot = await engine.getBridgeSnapshot(false);
        sendJson(res, 200, { ...result, snapshot });
        return;
      }

      if (url.pathname === "/api/admiral/login" && method === "POST") {
        const body = await readJsonBody(req);
        const username = typeof body.username === "string" ? body.username : "";
        const password = typeof body.password === "string" ? body.password : "";
        const empireRaw = typeof body.empire === "string" ? (body.empire.toLowerCase() as EmpireId) : undefined;
        const empire = empireRaw && VALID_EMPIRES.has(empireRaw) ? empireRaw : undefined;
        const result = await engine.loginWithCredentials(username, password, empire);
        const snapshot = await engine.getBridgeSnapshot(false);
        sendJson(res, 200, { ...result, snapshot });
        return;
      }

      if (url.pathname === "/api/admiral/logout" && method === "POST") {
        const body = await readJsonBody(req);
        const captainId = typeof body.captainId === "string" ? body.captainId : engine.getActiveCaptain().id;
        engine.disconnectLiveCaptain(captainId);
        const snapshot = await engine.getBridgeSnapshot(false);
        sendJson(res, 200, { ok: true, snapshot });
        return;
      }

      if (url.pathname === "/api/admiral/command" && method === "POST") {
        const body = await readJsonBody(req);
        const tool = typeof body.tool === "string" ? body.tool.trim() : "";
        const action = typeof body.action === "string" ? body.action.trim() : "";
        const args =
          body.args && typeof body.args === "object" && !Array.isArray(body.args)
            ? (body.args as Record<string, unknown>)
            : {};
        if (!tool || !action) {
          throw new HttpBodyError(400, "Both 'tool' and 'action' are required.");
        }
        const commandResult = await engine.executeCommand(tool, action, args);
        const snapshot = await engine.getBridgeSnapshot(false);
        sendJson(res, 200, { commandResult, snapshot });
        return;
      }

      if (url.pathname === "/api/admiral/skills" && method === "GET") {
        const skills = await inspectSkillsCatalog();
        sendJson(res, 200, { skills });
        return;
      }

      if (url.pathname === "/api/admiral/skills/file" && method === "GET") {
        const skill = url.searchParams.get("skill") || "spacemolt";
        const filePath = url.searchParams.get("path") || "SKILL.md";
        const content = await readSkillFileText(skill, filePath);
        if (content === null) {
          sendJson(res, 404, { error: `Skill file not found: ${skill}/${filePath}` });
          return;
        }
        sendJson(res, 200, { skill, path: filePath, content });
        return;
      }

      sendJson(res, 404, { error: `Not found: ${url.pathname}` });
    } catch (error) {
      if (!res.headersSent) {
        sendError(res, error);
      } else {
        res.end();
      }
    }
  });
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const port = Number(process.env.PORT || 3000);
  const decision = decideBindAddress(process.env);
  if (decision.error) {
    console.error(decision.error);
    process.exit(1);
  }
  const host = decision.host;
  let gateway: GatewayConfig | null = null;
  try {
    gateway = readGatewayConfig(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const engine = new AdmiralEngine({ gateway });
  const server = createAdmiralHttpServer(engine);
  server.listen(port, host, () => {
    console.log(`SpaceMolt Admiral listening on http://${host}:${port} (MCP: /mcp, WebUI: /)`);
  });
}
