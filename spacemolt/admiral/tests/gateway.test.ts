import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { readGatewayConfig } from "../src/gateway-client.js";
import { createAdmiralHttpServer } from "../src/server.js";
import { AdmiralEngine } from "../src/spacemolt-client.js";

delete process.env.ADMIRAL_TOKEN;
delete process.env.ADMIRAL_ALLOWED_ORIGINS;

const TOKEN = "test-bridge-token";
const SESSION = "fake-game-session-id";

const STATE = {
  session: { id: SESSION },
  result: "state ok",
  structuredContent: {
    player: { username: "Gremlin-5", empire: "nebula", credits: 4200 },
    ship: { name: "Mule", class_id: "hauler", hull: 90, max_hull: 100, fuel: 7, max_fuel: 20 },
    cargo: [{ item_id: "iron_ore", item_name: "Iron Ore", quantity: 3, size: 2 }],
    location: {
      system_id: "sirius",
      system_name: "Sirius",
      poi_id: "sirius_hub",
      poi_name: "Sirius Hub",
      docked_at: "sirius_hub",
      security_status: "Policed",
    },
  },
};

interface Seen {
  url: string;
  authorization: string;
  body: Record<string, unknown>;
}

type Answer = [status: number, body: unknown];

async function listen(t: TestContext, server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function fakeGateway(t: TestContext) {
  const seen: Seen[] = [];
  const answers: Answer[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    seen.push({ url: req.url ?? "", authorization: req.headers.authorization ?? "", body: JSON.parse(raw) });
    const [status, body] = answers.shift() ?? [200, STATE];
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  const url = await listen(t, server);
  const config = readGatewayConfig({ ADMIRAL_GATEWAY_URL: url, ADMIRAL_GATEWAY_TOKEN: TOKEN });
  assert.ok(config);
  return { seen, answers, url, server, engine: new AdmiralEngine({ gateway: config }) };
}

test("gateway configuration needs both values and a safe URL", () => {
  const read = (url?: string, token?: string) =>
    readGatewayConfig({ ADMIRAL_GATEWAY_URL: url, ADMIRAL_GATEWAY_TOKEN: token });

  assert.equal(read(), null);
  assert.throws(() => read("https://gw.example"), /both/);
  assert.throws(() => read(undefined, TOKEN), /both/);
  assert.throws(() => read("nonsense", TOKEN), /not a valid URL/);
  assert.throws(() => read("http://gw.example", TOKEN), /https/);
  assert.throws(() => read("https://user:pw@gw.example", TOKEN), /credentials/);
  assert.throws(() => read("https://gw.example/?t=1", TOKEN), /query/);
  assert.equal(read("https://gw.example", TOKEN)?.endpoint, "https://gw.example/v1/command");
  assert.equal(read("https://gw.example/bridge", TOKEN)?.endpoint, "https://gw.example/bridge/v1/command");
  assert.equal(read("http://localhost:8787", TOKEN)?.endpoint, "http://localhost:8787/v1/command");
});

test("gateway captain is opt-in and never the default", async () => {
  const plain = await new AdmiralEngine().getBridgeSnapshot();
  assert.ok(plain.captains.every((c) => c.transport === "direct"));

  const gateway = { endpoint: "https://gw.example/v1/command", token: TOKEN };
  const snapshot = await new AdmiralEngine({ gateway }).getBridgeSnapshot();
  assert.equal(snapshot.captains.filter((c) => c.transport === "gateway").length, 1);
  assert.equal(snapshot.activeCaptain.transport, "direct");
  assert.ok(!JSON.stringify(snapshot).includes(TOKEN));
});

test("selecting the gateway captain loads real state without leaking secrets", async (t) => {
  const { engine, seen } = await fakeGateway(t);
  await engine.activateCaptain("cap-gateway");

  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/v1/command");
  assert.equal(seen[0].authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(seen[0].body, { tool: "spacemolt", action: "get_state", payload: {} });

  const { activeCaptain } = await engine.getBridgeSnapshot();
  assert.equal(activeCaptain.connected, true);
  assert.equal(activeCaptain.credits, 4200);
  assert.equal(activeCaptain.systemId, "sirius");
  assert.equal(activeCaptain.locationLabel, "Sirius · Sirius Hub");
  assert.equal(activeCaptain.ship.docked, true);
  assert.deepEqual(activeCaptain.ship.cargo, [{ item: "Iron Ore", quantity: 3, unitVolume: 2 }]);

  const cached = await engine.executeCommand("spacemolt", "get_state", {});
  assert.equal(cached.cached, true);
  assert.equal(seen.length, 1);

  const everything = JSON.stringify([cached, await engine.getBridgeSnapshot()]);
  assert.ok(!everything.includes(TOKEN));
  assert.ok(!everything.includes(SESSION));
});

test("commands are forwarded without an override and invalidate cached reads", async (t) => {
  const { engine, seen, answers } = await fakeGateway(t);
  await engine.activateCaptain("cap-gateway");

  answers.push([200, { session: { id: SESSION }, result: "bought", gateway_warning: { code: "buy_filled_over_cap" } }]);
  const bought = await engine.executeCommand("spacemolt", "buy", { id: "fuel_cell", quantity: 1 });
  assert.deepEqual(seen[1].body, { tool: "spacemolt", action: "buy", payload: { id: "fuel_cell", quantity: 1 } });
  assert.match(bought.resultText, /buy_filled_over_cap/);
  assert.ok(!JSON.stringify(bought).includes(SESSION));

  assert.equal(seen[2].body.action, "get_state");
  const state = await engine.executeCommand("spacemolt", "get_state", {});
  assert.equal(state.cached, true);
  assert.equal(seen.length, 3);
});

test("the session id is stripped at any depth", async (t) => {
  const { engine, answers } = await fakeGateway(t);
  await engine.activateCaptain("cap-gateway");

  const answer = {
    id: SESSION,
    data: { session_id: SESSION },
    result: { session_id: SESSION, items: [{ session: { id: SESSION }, id: "keep-me" }] },
  };
  answers.push([200, answer]);
  const reply = await engine.executeCommand("spacemolt", "get_system", {});
  const text = JSON.stringify(reply);
  assert.ok(!text.includes(SESSION));
  assert.match(text, /keep-me/);
});

test("gateway refusals surface as errors and never fall back to preview data", async (t) => {
  const { engine, answers } = await fakeGateway(t);
  await engine.activateCaptain("cap-gateway");

  const cases: Array<[number, unknown, RegExp]> = [
    [401, { error: "unauthorized" }, /401 unauthorized.*ADMIRAL_GATEWAY_TOKEN/],
    [403, { error: "action_hard_denied" }, /403 action_hard_denied/],
    [409, { error: "irreversible_action_requires_explicit_override" }, /409.*never sends allow_irreversible/],
    [422, { error: "game_rejected", code: "not_docked" }, /422 game_rejected: not_docked/],
    [502, { error: `leaky ${TOKEN}` }, /502 HTTP 502/],
  ];
  for (const [status, body, expected] of cases) {
    answers.push([status, body]);
    await assert.rejects(engine.executeCommand("spacemolt", "jettison", {}), (error: Error) => {
      assert.match(error.message, expected);
      assert.ok(!error.message.includes(TOKEN));
      return true;
    });
  }
});

test("a mutation reads the state back, and transit is reported", async (t) => {
  const { engine, answers } = await fakeGateway(t);
  await engine.activateCaptain("cap-gateway");

  const { location } = STATE.structuredContent;
  const inTransit = {
    structuredContent: { ...STATE.structuredContent, location: { ...location, docked_at: "", in_transit: true } },
  };
  answers.push([200, { result: "undocked" }], [200, inTransit]);
  await engine.executeCommand("spacemolt", "undock", {});
  const { ship } = (await engine.getBridgeSnapshot()).activeCaptain;
  assert.equal(ship.docked, false);
  assert.equal(ship.inTransit, true);

  answers.push([200, { result: "mined" }], [502, { error: "gateway_error" }]);
  const mined = await engine.executeCommand("spacemolt", "mine", {});
  assert.match(mined.resultText, /mined .*not refreshed/);
});

test("a failed switch keeps the previous captain selected", async (t) => {
  const { engine, answers } = await fakeGateway(t);
  const before = (await engine.getBridgeSnapshot()).activeCaptainId;
  answers.push([401, { error: "unauthorized" }]);
  await assert.rejects(engine.activateCaptain("cap-gateway"), /401/);
  assert.equal((await engine.getBridgeSnapshot()).activeCaptainId, before);
});

test("auth commands, disconnects and failed connects send nothing as preview", async (t) => {
  const { engine, seen, answers, server } = await fakeGateway(t);
  await engine.activateCaptain("cap-gateway");

  await assert.rejects(engine.executeCommand("spacemolt_auth", "logout", {}), /gateway owns/);
  engine.disconnectLiveCaptain("cap-gateway");
  await assert.rejects(engine.executeCommand("spacemolt", "mine", {}), /disconnected/);
  assert.equal(seen.length, 1);

  answers.push([503, { error: "bridge_not_configured" }]);
  await assert.rejects(engine.activateCaptain("cap-gateway"), /503 bridge_not_configured/);
  await assert.rejects(engine.executeCommand("spacemolt", "mine", {}), /disconnected/);

  await engine.activateCaptain("cap-gateway");
  server.closeAllConnections();
  server.close();
  await assert.rejects(engine.executeCommand("spacemolt", "travel", { id: "x" }), /outcome is unknown/);
});

test("re-selecting within a tick keeps the gateway captain connected", async (t) => {
  const { engine, seen, answers } = await fakeGateway(t);
  const limited: Answer = [422, { error: "game_rejected", code: "read_repeat_limited" }];

  answers.push(limited);
  await assert.rejects(engine.activateCaptain("cap-gateway"), /read_repeat_limited.*Retry/);
  assert.equal((await engine.getBridgeSnapshot()).activeCaptain.transport, "direct");

  await engine.activateCaptain("cap-gateway");
  await engine.activateCaptain("cap-gateway");
  assert.equal(seen.length, 2);

  // Reconnecting asks the gateway again; a limit keeps the state loaded earlier.
  engine.disconnectLiveCaptain("cap-gateway");
  answers.push(limited);
  await engine.activateCaptain("cap-gateway");
  const { activeCaptain } = await engine.getBridgeSnapshot();
  assert.equal(seen.length, 3);
  assert.equal(activeCaptain.connected, true);
  assert.equal(activeCaptain.locationLabel, "Sirius · Sirius Hub");
});

test("HTTP select and command routes drive the gateway captain", async (t) => {
  const { engine } = await fakeGateway(t);
  const admiral = await listen(t, createAdmiralHttpServer(engine));
  const post = async (route: string, body: unknown) => {
    const res = await fetch(`${admiral}${route}`, { // nosemgrep
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, text: await res.text() };
  };

  const selected = await post("/api/admiral/captains/select", { captainId: "cap-gateway" });
  assert.equal(selected.status, 200);
  assert.match(selected.text, /Sirius Hub/);

  const command = await post("/api/admiral/command", { tool: "spacemolt", action: "get_cargo" });
  assert.equal(command.status, 200);
  for (const text of [selected.text, command.text]) {
    assert.ok(!text.includes(TOKEN));
    assert.ok(!text.includes(SESSION));
  }
});
