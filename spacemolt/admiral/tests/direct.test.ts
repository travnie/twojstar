import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { AdmiralEngine } from "../src/spacemolt-client.js";

type Call = { route: string; body: Record<string, unknown> };

/** A direct captain logged in against a faked official API; nothing leaves the process. */
async function loggedIn(t: TestContext) {
  const calls: Call[] = [];
  const state = { credits: 100, defaultStance: undefined as string | undefined };
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const route = String(input).replace(/^.*\/api\/v2\//, "");
    calls.push({ route, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    if (route === "session") return Response.json({ session: { id: "fake-session" } });
    return Response.json({
      result: route,
      structuredContent: {
        player: { username: "Test Pilot", credits: state.credits },
        ship: { name: "Test Hull", default_stance: state.defaultStance },
        location: { system_id: "sol", system_name: "Sol", connections: ["sirius", "alpha_centauri"] },
      },
    });
  });
  const engine = new AdmiralEngine();
  await engine.loginWithCredentials("Test Pilot", "not-a-password");
  const sent = () => calls.map((call) => call.route);
  const advance = (ms: number) => { now += ms; };
  calls.length = 0;
  return { engine, calls, sent, state, advance };
}

test("a direct captain's repeated read is cached for one tick only", async (t) => {
  const { engine, sent, advance } = await loggedIn(t);
  assert.equal((await engine.executeCommand("spacemolt", "get_state", {})).cached, true);
  assert.deepEqual(sent(), []);
  advance(10_000);
  assert.equal((await engine.executeCommand("spacemolt", "get_state", {})).cached, false);
  assert.deepEqual(sent(), ["spacemolt/get_state"]);
});

test("reads with different arguments do not share a cache entry", async (t) => {
  const { engine, sent } = await loggedIn(t);
  await engine.executeCommand("spacemolt", "view_storage", { station_id: "a" });
  await engine.executeCommand("spacemolt", "view_storage", { station_id: "b" });
  assert.equal(sent().length, 2);
});

test("a command that changes the ship reads the state back", async (t) => {
  const { engine, sent, state } = await loggedIn(t);
  state.credits = 40;
  state.defaultStance = "brace";
  await engine.executeCommand("spacemolt", "refuel", {});
  assert.deepEqual(sent(), ["spacemolt/refuel", "spacemolt/get_state"]);
  const { activeCaptain } = await engine.getBridgeSnapshot();
  assert.equal(activeCaptain.credits, 40);
  assert.equal(activeCaptain.ship.defaultStance, "brace");
});

test("a direct captain gets its lanes and stance from get_state", async (t) => {
  const { engine } = await loggedIn(t);
  const captain = engine.getActiveCaptain();
  assert.deepEqual(captain.system.neighbors.map((n) => n.id), ["sirius", "alpha_centauri"]);
  assert.equal(captain.ship.defaultStance, "auto");
});

test("preview refuses argument names the game does not take", async () => {
  const engine = new AdmiralEngine();
  await assert.rejects(engine.executeCommand("spacemolt", "jump", { target_system: "vega" }), /"id"/);
  await assert.rejects(engine.executeCommand("spacemolt_battle", "default_stance", { stance: "evade" }), /"id"/);
});
