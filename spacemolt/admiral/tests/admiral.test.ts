import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ADMIRAL_UI_URI } from "../src/mcp-server.js";
import { createAdmiralHttpServer, decideBindAddress } from "../src/server.js";
import { inspectSkillsCatalog, readSkillFileText } from "../src/skills-catalog.js";
import { AdmiralEngine } from "../src/spacemolt-client.js";

const ADMIRAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// A developer's exported settings must not change what the tests see.
delete process.env.ADMIRAL_TOKEN;
delete process.env.ADMIRAL_ALLOWED_ORIGINS;

test("Multi-host plugin manifests and icon assets match Anthropic, OpenAI/Codex, and Gemini/Antigravity schemas", async () => {
  const readJson = async (rel: string) =>
    JSON.parse(await readFile(path.join(ADMIRAL_ROOT, rel), "utf8")) as Record<string, unknown>;

  const [portable, claude, codex, agy, gemini, mcpPortable, mcpLegacy, mcpAgy, branding] = await Promise.all([
    readJson("plugin.json"),
    readJson(".claude-plugin/plugin.json"),
    readJson(".codex-plugin/plugin.json"),
    readJson(".antigravity-plugin/plugin.json"),
    readJson("gemini-extension.json"),
    readJson("mcp.json"),
    readJson(".mcp.json"),
    readJson("mcp_config.json"),
    readJson("branding.json"),
  ]);

  assert.equal(portable.name, "spacemolt-admiral");
  assert.equal(claude.name, "spacemolt-admiral");
  assert.equal(codex.name, "spacemolt-admiral");
  assert.equal(agy.name, "spacemolt-admiral");
  assert.equal(gemini.name, "admiral");

  assert.equal(mcpPortable.$schema, "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
  assert.ok("admiral" in (mcpLegacy.mcpServers as Record<string, unknown>));
  assert.ok("admiral" in (mcpAgy.mcpServers as Record<string, unknown>));
  assert.ok("admiral" in (gemini.mcpServers as Record<string, unknown>));
  assert.ok("admiral" in (branding.skills as Record<string, unknown>));

  const png = await readFile(path.join(ADMIRAL_ROOT, "assets/icon.png"));
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), 512);
  assert.equal(png.readUInt32BE(20), 512);
});

test("SEP-2640 skills catalog loads canonical spacemolt plugin and admiral skills", async () => {
  const skills = await inspectSkillsCatalog();
  const names = skills.map((s) => s.name).sort();
  assert.deepEqual(names, ["admiral", "spacemolt"]);

  const spacemoltSkill = skills.find((s) => s.name === "spacemolt");
  assert.ok(spacemoltSkill);
  assert.equal(spacemoltSkill.uri, "skill://spacemolt/SKILL.md");
  assert.ok(
    spacemoltSkill.files.some((f) => f.path === "SKILL.md" && /^(sha256:)?[a-f0-9]{64}$/i.test(f.digest)),
  );
  assert.ok(spacemoltSkill.files.some((f) => f.path === "references/connection.md"));

  const text = await readSkillFileText("spacemolt", "SKILL.md");
  assert.ok(text && text.includes("SpaceMolt"));
  const traversal = await readSkillFileText("spacemolt", "../package.json");
  assert.equal(traversal, null);
});

test("AdmiralEngine manages captains, empires, preview commands, and validation", async () => {
  const engine = new AdmiralEngine();
  assert.equal(engine.getActiveCaptain().id, "cap-solarian-1");

  const switched = engine.selectCaptain("cap-nebula-2");
  assert.equal(switched.empire, "nebula");

  const empire = engine.selectEmpire("voidborn");
  assert.equal(empire.homeSystem, "Nyx");

  engine.selectCaptain("cap-solarian-1");
  const undocked = await engine.executeCommand("spacemolt", "undock", {});
  assert.equal(undocked.mode, "preview");
  assert.equal(engine.getActiveCaptain().ship.docked, false);

  const route = await engine.executeCommand("spacemolt", "find_route", { target_system: "vega" });
  assert.equal((route.structuredContent as { to: string }).to, "vega");

  const jumped = await engine.executeCommand("spacemolt", "jump", { target_system: "vega" });
  assert.equal((jumped.structuredContent as { system: string }).system, "vega");

  const refueled = await engine.executeCommand("spacemolt", "refuel", {});
  assert.equal((refueled.structuredContent as { fuel: number }).fuel, 100);

  const stance = await engine.executeCommand("spacemolt_battle", "default_stance", { stance: "evasive" });
  assert.equal((stance.structuredContent as { default_stance: string }).default_stance, "evasive");

  const noted = await engine.executeCommand("spacemolt", "add_note", { text: "Verify Vega exchange spread" });
  assert.equal((noted.structuredContent as { logCount: number }).logCount, 2);

  await assert.rejects(
    () => engine.executeCommand("invalid_tool", "hack", {}),
    /Unsupported SpaceMolt v2 command/,
  );
  await assert.rejects(
    () => engine.executeCommand("spacemolt", "../etc/passwd", {}),
    /Unsupported SpaceMolt v2 command/,
  );
});

test("HTTP server validates Origin, rejects foreign origins before handlers run, and reflects allowed ones", async () => {
  const engine = new AdmiralEngine();
  const server = createAdmiralHttpServer(engine);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    // No Origin header (CLI / server-side clients): processed, no ACAO reflected.
    const noOrigin = await fetch(`${base}/.well-known/ard.json`);
    assert.equal(noOrigin.status, 200);
    assert.equal(noOrigin.headers.get("access-control-allow-origin"), null);

    // Same-origin: Origin host matches the Host header.
    const sameOrigin = await fetch(`${base}/.well-known/ard.json`, { headers: { origin: base } });
    assert.equal(sameOrigin.status, 200);
    assert.equal(sameOrigin.headers.get("access-control-allow-origin"), base);
    assert.equal(sameOrigin.headers.get("vary"), "Origin");

    // Loopback origin hostname is allowed even though Host differs.
    const loopbackOrigin = `http://localhost:${port}`;
    const loopback = await fetch(`${base}/.well-known/ard.json`, { headers: { origin: loopbackOrigin } });
    assert.equal(loopback.status, 200);
    assert.equal(loopback.headers.get("access-control-allow-origin"), loopbackOrigin);

    // Foreign origin on GET: 403 with no CORS headers.
    const foreignGet = await fetch(`${base}/.well-known/ard.json`, { headers: { origin: "http://evil.example" } });
    assert.equal(foreignGet.status, 403);
    assert.equal(foreignGet.headers.get("access-control-allow-origin"), null);
    assert.equal(foreignGet.headers.get("access-control-allow-methods"), null);

    // Foreign origin on POST: 403 before the handler runs (engine state unchanged).
    const foreignPost = await fetch(`${base}/api/admiral/captains/select`, {
      method: "POST",
      headers: { origin: "http://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ captainId: "cap-nebula-2" }),
    });
    assert.equal(foreignPost.status, 403);
    assert.equal(foreignPost.headers.get("access-control-allow-origin"), null);
    assert.equal(engine.getActiveCaptain().id, "cap-solarian-1");

    // Origin: null is rejected unless allowlisted.
    const nullOrigin = await fetch(`${base}/.well-known/ard.json`, { headers: { origin: "null" } });
    assert.equal(nullOrigin.status, 403);
    assert.equal(nullOrigin.headers.get("access-control-allow-origin"), null);

    // Preflight from a foreign origin: 403, no CORS headers.
    const foreignPreflight = await fetch(`${base}/api/admiral/command`, {
      method: "OPTIONS",
      headers: { origin: "http://evil.example", "access-control-request-method": "POST" },
    });
    assert.equal(foreignPreflight.status, 403);
    assert.equal(foreignPreflight.headers.get("access-control-allow-origin"), null);
    assert.equal(foreignPreflight.headers.get("access-control-allow-methods"), null);

    // Preflight from an allowed origin: reflected origin plus allow-methods.
    const allowedPreflight = await fetch(`${base}/mcp`, {
      method: "OPTIONS",
      headers: { origin: base, "access-control-request-method": "POST" },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers.get("access-control-allow-origin"), base);
    assert.ok(allowedPreflight.headers.get("access-control-allow-methods")?.includes("POST"));

    // MCP transport path: reflected origin survives the transport's own header writes.
    const mcpRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        origin: base,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "admiral-origin-test", version: "1.0.0" },
        },
      }),
    });
    assert.equal(mcpRes.status, 200);
    assert.equal(mcpRes.headers.get("access-control-allow-origin"), base);
    assert.equal(mcpRes.headers.get("vary"), "Origin");

    // Allowlisted origin via ADMIRAL_ALLOWED_ORIGINS (exact match, comma-separated).
    process.env.ADMIRAL_ALLOWED_ORIGINS = "https://allowed.example, http://other.example";
    try {
      const allowlisted = await fetch(`${base}/.well-known/ard.json`, {
        headers: { origin: "https://allowed.example" },
      });
      assert.equal(allowlisted.status, 200);
      assert.equal(allowlisted.headers.get("access-control-allow-origin"), "https://allowed.example");
      assert.equal(allowlisted.headers.get("vary"), "Origin");

      const stillForeign = await fetch(`${base}/.well-known/ard.json`, {
        headers: { origin: "http://evil.example" },
      });
      assert.equal(stillForeign.status, 403);
    } finally {
      delete process.env.ADMIRAL_ALLOWED_ORIGINS;
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("HTTP + MCP Streamable HTTP server exposes UI resource, icons, SEP-2640 skills, and Admiral tools", async () => {
  const engine = new AdmiralEngine();
  const server = createAdmiralHttpServer(engine);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    // Discovery, icons & HTTP API routes
    const iconRes = await fetch(`${base}/assets/icon.png`);
    assert.equal(iconRes.status, 200);
    assert.equal(iconRes.headers.get("content-type"), "image/png");

    const ardRes = await fetch(`${base}/.well-known/ard.json`);
    assert.equal(ardRes.status, 200);
    const ardJson = (await ardRes.json()) as { mcp: { uiResourceUri: string }; webmcp: { enabled: boolean } };
    assert.equal(ardJson.mcp.uiResourceUri, ADMIRAL_UI_URI);
    assert.equal(ardJson.webmcp.enabled, true);

    const skillsIdxRes = await fetch(`${base}/.well-known/agent-skills/index.json`);
    assert.equal(skillsIdxRes.status, 200);
    const skillsIdx = (await skillsIdxRes.json()) as { skills: Array<{ name: string }> };
    assert.equal(skillsIdx.skills.length, 2);

    const fileRes = await fetch(`${base}/api/admiral/skills/file?skill=admiral&path=SKILL.md`);
    assert.equal(fileRes.status, 200);

    // MCP initialize + tools/list + resources/read + skills/list + tools/call
    const rpc = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as { result?: Record<string, unknown>; error?: unknown };
    };

    const init = await rpc(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {
        extensions: {
          "io.modelcontextprotocol/skills": {},
          "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] },
        },
      },
      clientInfo: { name: "admiral-test", version: "1.0.0" },
    });
    assert.ok(init.result);
    const caps = init.result.capabilities as { extensions?: Record<string, unknown> };
    assert.ok(caps.extensions && "io.modelcontextprotocol/skills" in caps.extensions);

    const tools = await rpc(2, "tools/list", {});
    const toolList = (tools.result?.tools as Array<{ name: string; _meta?: Record<string, unknown> }>) ?? [];
    const toolNames = toolList.map((t) => t.name);
    assert.ok(toolNames.includes("admiral_bridge"));
    assert.ok(toolNames.includes("admiral_captains"));
    assert.ok(toolNames.includes("admiral_factions"));
    assert.ok(toolNames.includes("admiral_command"));
    assert.ok(toolNames.includes("admiral_skills_catalog"));

    const byName = new Map(toolList.map((t) => [t.name, t]));
    assert.ok(byName.get("admiral_bridge")?._meta?.ui);
    for (const headlessTool of ["admiral_captains", "admiral_factions", "admiral_command", "admiral_skills_catalog"]) {
      const meta = byName.get(headlessTool)?._meta ?? {};
      assert.equal("ui" in meta, false, `${headlessTool} should not emit a chat widget`);
      assert.equal("openai/outputTemplate" in meta, false, `${headlessTool} should not set openai/outputTemplate`);
    }

    const resource = await rpc(3, "resources/read", { uri: ADMIRAL_UI_URI });
    const contents = (resource.result?.contents as Array<{ mimeType: string; text: string }>) ?? [];
    assert.equal(contents.length, 1);
    assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(contents[0].text.includes("SpaceMolt Admiral"));

    const skillsList = await rpc(4, "skills/list", {});
    const rpcSkills = (skillsList.result?.skills as Array<{ uri: string }>) ?? [];
    assert.ok(rpcSkills.some((s) => s.uri === "skill://spacemolt/SKILL.md"));
    assert.ok(rpcSkills.some((s) => s.uri === "skill://admiral/SKILL.md"));

    const callFactions = await rpc(5, "tools/call", {
      name: "admiral_factions",
      arguments: { empire: "crimson" },
    });
    const sc = callFactions.result?.structuredContent as { selectedEmpire: { id: string } };
    assert.equal(sc.selectedEmpire.id, "crimson");

    const callCmd = await rpc(6, "tools/call", {
      name: "admiral_command",
      arguments: { tool: "spacemolt", action: "find_route", args: { target_system: "vega" } },
    });
    const cmdSc = callCmd.result?.structuredContent as Record<string, unknown>;
    assert.equal("snapshot" in cmdSc, false);
    assert.equal("skills" in cmdSc, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("decideBindAddress picks the bind host and fails closed without a token", () => {
  // Default: loopback, no refusal.
  assert.deepEqual(decideBindAddress({}), { host: "127.0.0.1", error: null });

  // Explicit loopback HOST is fine without a token.
  assert.deepEqual(decideBindAddress({ HOST: "127.0.0.1" }), { host: "127.0.0.1", error: null });
  assert.deepEqual(decideBindAddress({ HOST: "::1" }), { host: "::1", error: null });
  assert.deepEqual(decideBindAddress({ HOST: "localhost" }), { host: "localhost", error: null });

  // Cloud Run (K_SERVICE) binds 0.0.0.0 and requires the token.
  const cloudRunNoToken = decideBindAddress({ K_SERVICE: "admiral" });
  assert.equal(cloudRunNoToken.host, "0.0.0.0");
  assert.ok(cloudRunNoToken.error);
  assert.deepEqual(decideBindAddress({ K_SERVICE: "admiral", ADMIRAL_TOKEN: "secret" }), {
    host: "0.0.0.0",
    error: null,
  });

  // Explicit non-loopback HOST without a token is refused; HOST wins over K_SERVICE.
  const explicitNoToken = decideBindAddress({ HOST: "0.0.0.0" });
  assert.equal(explicitNoToken.host, "0.0.0.0");
  assert.ok(explicitNoToken.error);
  assert.deepEqual(decideBindAddress({ HOST: "0.0.0.0", ADMIRAL_TOKEN: "secret" }), {
    host: "0.0.0.0",
    error: null,
  });
  assert.equal(decideBindAddress({ HOST: "192.168.0.5", K_SERVICE: "admiral" }).host, "192.168.0.5");
  assert.ok(decideBindAddress({ HOST: "192.168.0.5", K_SERVICE: "admiral" }).error);
});

test("HTTP server enforces ADMIRAL_TOKEN (Bearer/Basic) and rejects foreign Host without a token", async () => {
  const savedToken = process.env.ADMIRAL_TOKEN;
  const engine = new AdmiralEngine();
  const server = createAdmiralHttpServer(engine);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  // node:http so the Host header can be set explicitly (fetch forbids it).
  const rawGet = (headers: Record<string, string>) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: (server.address() as AddressInfo).port,
          path: "/.well-known/ard.json",
          method: "GET",
          headers,
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
        },
      );
      req.on("error", reject);
      req.end();
    });

  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const TOKEN = randomUUID();

    process.env.ADMIRAL_TOKEN = TOKEN;

    // Missing credentials: 401 with WWW-Authenticate.
    const missing = await fetch(`${base}/.well-known/ard.json`);
    assert.equal(missing.status, 401);
    assert.equal(missing.headers.get("www-authenticate"), 'Basic realm="Admiral", charset="UTF-8"');

    // Wrong Bearer token: 401.
    const wrongBearer = await fetch(`${base}/.well-known/ard.json`, {
      headers: { authorization: "Bearer wrong-token" },
    });
    assert.equal(wrongBearer.status, 401);

    // Correct Bearer token: 200.
    const goodBearer = await fetch(`${base}/.well-known/ard.json`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(goodBearer.status, 200);

    // Correct Basic auth (token as password, any user name): 200.
    const goodBasic = await fetch(`${base}/.well-known/ard.json`, {
      headers: { authorization: `Basic ${Buffer.from(`browser:${TOKEN}`).toString("base64")}` },
    });
    assert.equal(goodBasic.status, 200);

    // Wrong Basic password: 401.
    const wrongBasic = await fetch(`${base}/.well-known/ard.json`, {
      headers: { authorization: `Basic ${Buffer.from("browser:wrong-token").toString("base64")}` },
    });
    assert.equal(wrongBasic.status, 401);

    // 401 happens before the handler runs: engine state unchanged.
    const unauthorizedPost = await fetch(`${base}/api/admiral/captains/select`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ captainId: "cap-nebula-2" }),
    });
    assert.equal(unauthorizedPost.status, 401);
    assert.equal(engine.getActiveCaptain().id, "cap-solarian-1");

    // The token is never accepted in the URL.
    const urlToken = await fetch(`${base}/.well-known/ard.json?token=${TOKEN}`);
    assert.equal(urlToken.status, 401);

    // Preflight (OPTIONS) works without credentials and allows Authorization.
    const preflight = await fetch(`${base}/api/admiral/command`, {
      method: "OPTIONS",
      headers: { origin: base, "access-control-request-method": "POST" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), base);
    assert.ok(preflight.headers.get("access-control-allow-headers")?.includes("Authorization"));

    // A 401 for an allowed cross-origin request keeps its CORS headers.
    const crossOrigin401 = await fetch(`${base}/.well-known/ard.json`, {
      headers: { origin: base },
    });
    assert.equal(crossOrigin401.status, 401);
    assert.equal(crossOrigin401.headers.get("access-control-allow-origin"), base);

    // With the token set, a non-loopback Host is served when auth passes (Cloud Run).
    const cloudRunHost = await rawGet({ host: "admiral.example.run.app", authorization: `Bearer ${TOKEN}` });
    assert.equal(cloudRunHost.status, 200);
    assert.equal(cloudRunHost.headers.vary, "Origin");

    // On a public Host a loopback Origin is foreign.
    const localPage = await rawGet({
      host: "admiral.example.run.app",
      origin: "http://localhost:5173",
      authorization: `Bearer ${TOKEN}`,
    });
    assert.equal(localPage.status, 403);

    // Without a token, a foreign Host is rejected (DNS rebinding); loopback passes.
    delete process.env.ADMIRAL_TOKEN;

    const foreignHost = await rawGet({ host: "evil.example" });
    assert.equal(foreignHost.status, 403);

    const loopbackHost = await rawGet({ host: `127.0.0.1:${port}` });
    assert.equal(loopbackHost.status, 200);

    const localhostHost = await rawGet({ host: `localhost:${port}` });
    assert.equal(localhostHost.status, 200);

    const ipv6Host = await rawGet({ host: `[::1]:${port}` });
    assert.equal(ipv6Host.status, 200);

    // No token and no credentials needed on a loopback Host.
    const noAuthLoopback = await fetch(`${base}/.well-known/ard.json`);
    assert.equal(noAuthLoopback.status, 200);
  } finally {
    if (savedToken === undefined) delete process.env.ADMIRAL_TOKEN;
    else process.env.ADMIRAL_TOKEN = savedToken;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
