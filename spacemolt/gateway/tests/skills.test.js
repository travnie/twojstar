import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import worker from "../worker.ts";

const env = {BRIDGE_TOKEN:"test-token"};
const version = "2026-07-28";
async function rpc(method, params = {}, {modern = true, token = "test-token", headers = {}} = {}) {
  const body = {jsonrpc:"2.0", id:1, method, params:{...params}};
  if (modern) body.params._meta = {
    "io.modelcontextprotocol/protocolVersion":version,
    "io.modelcontextprotocol/clientCapabilities":{extensions:{"io.modelcontextprotocol/skills":{}}},
  };
  const request = new Request("https://example.test/mcp", {
    method:"POST", headers:{
      authorization:`Bearer ${token}`, "content-type":"application/json",
      ...(modern ? {"mcp-protocol-version":version, "mcp-method":method} : {}),
      ...(modern && method === "resources/read" ? {"mcp-name":params.uri} : {}),
      ...(modern && method === "tools/call" ? {"mcp-name":params.name} : {}),
      ...headers
    }, body:JSON.stringify(body)
  });
  const response = await worker.fetch(request, env);
  return {status:response.status, body:await response.json()};
}
test("native discovery and legacy initialize advertise skills without game calls", async () => {
  const modern = (await rpc("server/discover")).body.result;
  assert.deepEqual(modern.supportedVersions,[version]);
  assert.equal(modern.resultType,"complete");
  assert.deepEqual(modern.capabilities.extensions["io.modelcontextprotocol/skills"],{});
  const legacy = (await rpc("initialize",{protocolVersion:"2025-06-18"},{modern:false})).body.result;
  assert.equal(legacy.protocolVersion,"2025-06-18");
  assert.deepEqual(legacy.capabilities.extensions["io.modelcontextprotocol/skills"],{});
});
test("each manifest matches every served byte and direct lookup", async () => {
  const listed = (await rpc("skills/list")).body.result;
  assert.equal(listed.cacheScope,"private");
  assert.deepEqual(listed.skills.map(x => x.frontmatter.name),["gremlin","spacemolt"]);
  const resources = (await rpc("resources/list")).body.result.resources;
  assert.deepEqual(resources.map(x => x.uri).sort(), listed.skills.flatMap(x => x.resources).map(x => x.uri).sort());
  for (const skill of listed.skills) {
    assert.deepEqual((await rpc("skills/get",{uri:skill.uri})).body.result.skill,skill);
    for (const entry of skill.resources) {
      const content = (await rpc("resources/read",{uri:entry.uri})).body.result.contents[0];
      const bytes = content.text !== undefined ? Buffer.from(content.text,"utf8") : Buffer.from(content.blob,"base64");
      assert.equal(bytes.length,entry.size);
      assert.equal(`sha256:${createHash("sha256").update(bytes).digest("hex")}`,entry.digest);
      assert.equal(content.uri,entry.uri);
    }
  }
});
test("fallback reads the identical skill using a regular legacy tool call", async () => {
  const list = (await rpc("tools/list",{}, {modern:false})).body.result.tools;
  assert.ok(list.some(tool => tool.name === "spacemolt_command"));
  assert.equal(list.find(tool => tool.name === "gremlin_skill").annotations.readOnlyHint,true);
  const uri = "skill://gremlin/SKILL.md";
  const direct = (await rpc("resources/read",{uri})).body.result.contents[0];
  const fallback = (await rpc("tools/call",{name:"gremlin_skill",arguments:{uri}},{modern:false})).body.result;
  assert.deepEqual(fallback.structuredContent,direct);
});
test("auth and URI boundaries fail closed", async () => {
  for (const method of ["server/discover","skills/list","skills/get","resources/read","tools/call"]) {
    assert.equal((await rpc(method,{uri:"skill://gremlin/SKILL.md",name:"gremlin_skill"},{token:"wrong"})).status,401);
  }
  for (const uri of ["skill://gremlin/../spacemolt/SKILL.md","file:///etc/passwd","skill://gremlin/%2e%2e/SKILL.md","skill://gremlin/missing.md"]) {
    assert.equal((await rpc("resources/read",{uri})).body.error.code,-32602);
  }
  assert.equal((await rpc("skills/get",{uri:"skill://unknown/SKILL.md"})).body.error.code,-32602);
  assert.equal((await rpc("skills/list",{cursor:"bad"})).body.error.code,-32602);
  assert.equal((await rpc("resources/read",{uri:"skill://gremlin/SKILL.md"},{headers:{"mcp-name":"other"}})).body.error.code,-32020);
});

test("fallback rejects malformed arguments", async () => {
  for (const args of [null, [], false, 0, "", {foo:"bar"}, {uri:7}, {uri:"skill://gremlin/SKILL.md",extra:true}]) {
    const result = (await rpc("tools/call",{name:"gremlin_skill",arguments:args},{modern:false})).body.result;
    assert.equal(result.isError,true);
    assert.equal(result.structuredContent.error,"invalid_skill_arguments");
  }
  const result = (await rpc("tools/call",{name:"gremlin_skill"},{modern:false})).body.result;
  assert.equal(result.isError,false);
  assert.equal(result.structuredContent.skills.length,2);
});

test("legacy skill lists reject malformed parameters", async () => {
  for (const params of [null, [], 42, "bad"]) {
    const req = new Request("https://example.test/mcp", {method:"POST",headers:{authorization:"Bearer test-token","content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"skills/list",params})});
    const response = await worker.fetch(req,env);
    assert.equal((await response.json()).error.code,-32602);
  }
});
test("modern or unknown protocol batches fail closed", async () => {
  for (const protocol of [version,"2099-01-01"]) {
    const req = new Request("https://example.test/mcp",{method:"POST",headers:{authorization:"Bearer test-token","content-type":"application/json","mcp-protocol-version":protocol},body:JSON.stringify([{jsonrpc:"2.0",id:1,method:"ping"}])});
    assert.equal((await worker.fetch(req,env)).status,400);
  }
});

test("legacy skills and resources omit modern result fields", async () => {
  const options = {modern:false};
  const uri = "skill://gremlin/SKILL.md";
  const list = (await rpc("skills/list",{}, options)).body.result;
  assert.deepEqual(Object.keys(list), ["skills"]);
  const skill = list.skills.find(entry => entry.uri === uri);
  assert.ok(skill);
  assert.deepEqual((await rpc("skills/get",{uri},options)).body.result,{skill});
  const resource = (await rpc("resources/read",{uri},options)).body.result;
  assert.deepEqual(Object.keys(resource), ["contents"]);
  assert.equal(resource.contents[0].uri,uri);
  assert.deepEqual(Object.keys((await rpc("resources/list",{},options)).body.result), ["resources"]);
  assert.deepEqual((await rpc("resources/templates/list",{},options)).body.result,{resourceTemplates:[]});
});

test("public metadata uses the packaged icon and keeps game access private", async () => {
  const get = (path,method="GET") => worker.fetch(new Request("https://example.test" + path,{method}),env);
  const catalog = await (await get("/.well-known/ai-catalog.json")).json();
  const path = new URL(catalog.entries[0].url).pathname;
  const card = await (await get(path)).json();
  assert.deepEqual(card,await (await get("/.well-known/mcp/server-card.json")).json());
  assert.equal(card.remotes[0].headers[0].isSecret,true);
  assert.ok(card.description.length <= 100);
  assert.equal((await get(path,"HEAD")).body,null);
  assert.match(await (await get(new URL(card.icons[0].src).pathname)).text(),/<svg/);
  const api = await (await get("/openapi.json")).json();
  assert.ok(api.paths["/v1/command"].post.responses[409]);
  assert.ok(api.paths["/v1/command"].post.responses[403]);
  assert.equal(api.paths["/mcp"].post.responses[409],undefined);
  assert.ok(!JSON.stringify([api,card]).includes(env.BRIDGE_TOKEN));
  for (const route of ["/mcp","/v1/command","/v1/state","/v1/ensure-docked"]) {
    assert.deepEqual(api.paths[route].post.security,[{bearerAuth:[]}]);
    assert.equal((await get(route,"POST")).status,401);
  }
  assert.equal((await get("/skills")).status,401);
});
