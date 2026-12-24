import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { AdmiralEngine } from "../src/spacemolt-client.js";

type Call = { route: string; body: Record<string, unknown> };

/** A direct captain logged in against a faked official API; nothing leaves the process. */
async function loggedIn(t: TestContext) {
  const calls: Call[] = [];
  const state = { credits: 100, defaultStance: undefined as string | undefined, note: "" };
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const route = String(input).replace(/^.*\/api\/v2\//, "");
    calls.push({ route, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    if (route === "session") return Response.json({ session: { id: "fake-session" } });
    if (route.endsWith("captains_log_list")) {
      const entry = { index: 0, entry: state.note, created_at: "2026-01-01T00:00:00Z" };
      return Response.json({ structuredContent: { index: 0, total_count: 1, max_entries: 20, entry } });
    }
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
  await engine.executeCommand("spacemolt", "get_cargo", { ship_id: "a" });
  await engine.executeCommand("spacemolt", "get_cargo", { ship_id: "b" });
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

test("a list_ prefix does not make a change a read, and grouped reads are reads", async (t) => {
  const { engine, sent } = await loggedIn(t);
  await engine.executeCommand("spacemolt_battle", "status", {});
  assert.deepEqual(sent(), ["spacemolt_battle/status"]);
  await engine.executeCommand("spacemolt_ship", "list_ship_for_sale", {});
  assert.deepEqual(sent().slice(1), ["spacemolt_ship/list_ship_for_sale", "spacemolt/get_state"]);
});

test("a read that was in flight during a change is not kept", async (t) => {
  const { engine, state, advance } = await loggedIn(t);
  advance(10_000);
  const fake = globalThis.fetch;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const stale = first && String(input).endsWith("get_state");
    if (stale) first = false;
    const response = await fake(input, init);
    if (stale) await held;
    return response;
  });
  const slow = engine.executeCommand("spacemolt", "get_state", {});
  state.credits = 7;
  await engine.executeCommand("spacemolt", "refuel", {});
  release();
  await slow;
  assert.equal(engine.getActiveCaptain().credits, 7);
  const after = await engine.executeCommand("spacemolt", "get_state", {});
  assert.equal((after.structuredContent as { player: { credits: number } }).player.credits, 7);
});

test("a saved note shows as the game has it, without a state read", async (t) => {
  const { engine, sent, state } = await loggedIn(t);
  state.note = "Hold at Sol.";
  await engine.executeCommand("spacemolt_social", "captains_log_add", { content: "Hold at Sol." });
  assert.deepEqual(sent(), ["spacemolt_social/captains_log_add", "spacemolt_social/captains_log_list"]);
  assert.deepEqual(engine.getActiveCaptain().captainsLog.map((e) => e.text), ["Hold at Sol."]);
});

test("a read still in flight at disconnect is not applied", async (t) => {
  const { engine, state, advance } = await loggedIn(t);
  advance(10_000);
  state.credits = 7;
  const slow = engine.executeCommand("spacemolt", "get_state", {});
  const captain = engine.getActiveCaptain();
  engine.disconnectLiveCaptain(captain.id);
  await slow;
  assert.equal(captain.credits, 100);
  assert.equal(captain.lastReadCache.size, 0);
});

test("a direct captain gets its lanes and stance from get_state", async (t) => {
  const { engine } = await loggedIn(t);
  const captain = engine.getActiveCaptain();
  assert.deepEqual(captain.system.neighbors.map((n) => n.id), ["sirius", "alpha_centauri"]);
  assert.equal(captain.ship.defaultStance, "auto");
});

test("preview refuses an unknown route and leads back where it came from", async () => {
  const engine = new AdmiralEngine();
  await assert.rejects(engine.executeCommand("spacemolt", "find_route", { id: "nowhere" }), /No direct gate/);
  engine.selectCaptain("cap-nebula-2");
  const origin = engine.getActiveCaptain().system.id;
  const next = engine.getActiveCaptain().system.neighbors[0].id;
  await engine.executeCommand("spacemolt", "jump", { id: next });
  assert.deepEqual(engine.getActiveCaptain().system.neighbors.map((n) => n.id), [origin]);
});

test("preview refuses argument names the game does not take", async () => {
  const engine = new AdmiralEngine();
  await assert.rejects(engine.executeCommand("spacemolt", "jump", { target_system: "vega" }), /"id"/);
  await assert.rejects(engine.executeCommand("spacemolt_battle", "default_stance", { stance: "evade" }), /"id"/);
});
