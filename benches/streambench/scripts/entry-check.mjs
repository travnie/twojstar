import assert from "node:assert/strict";
import { test } from "node:test";
import entry from "../src/entry.ts";

const origins = [
  "https://streambench.bartek.lol",
  "https://streambench.travny.workers.dev",
  "https://streambench.trfny.com",
  "http://localhost:8787",
];

for (const origin of origins) {
  for (const method of ["GET", "HEAD"]) {
    test(`${method} ${origin}/ serves local assets without a host redirect`, async () => {
      const url = `${origin}/?source=local`;
      const requests = [];
      const env = {
        ASSETS: {
          fetch(request) {
            requests.push([request.url, request.method]);
            return new Response(method === "HEAD" ? null : "<html>Streambench</html>", {
              headers: { "content-type": "text/html" },
            });
          },
        },
      };
      const response = await entry.fetch(new Request(url, { method }), env, {});
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("location"), null);
      assert.deepEqual(requests, [[url, method]]);
      assert.match(response.headers.get("link"), /<\/index\.md>; rel="alternate"/);
      assert.equal(await response.text(), method === "HEAD" ? "" : "<html>Streambench</html>");
    });
  }

  test(`${origin}/index.html keeps its origin and query`, async () => {
    const response = await entry.fetch(new Request(`${origin}/index.html?source=local`), {}, {});
    assert.equal(response.status, 301);
    assert.equal(response.headers.get("location"), `${origin}/?source=local`);
  });
}

const apiBase = "https://streambench.travny.workers.dev";
const portableOrigins = ["null", "https://streambench.appassets.androidplatform.net"];
const metadataUrl = `${apiBase}/api/radio-metadata?url=${encodeURIComponent("https://radio.example/live")}`;
const bundledAssets = { ASSETS: { fetch: () => new Response("#EXTM3U\nhttps://bundled.example/live\n") } };

for (const origin of portableOrigins) {
  test(`portable origin ${origin} gets its preflight and CORS header back`, async () => {
    const preflight = await entry.fetch(
      new Request(`${apiBase}/api/providers`, {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "range" },
      }),
      {},
      {},
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
    assert.match(preflight.headers.get("access-control-allow-methods"), /\bGET\b/);
    assert.match(preflight.headers.get("access-control-allow-headers"), /\bRange\b/i);

    const providers = await entry.fetch(new Request(`${apiBase}/api/providers`, { headers: { origin } }), {}, {});
    assert.equal(providers.status, 200);
    assert.equal(providers.headers.get("access-control-allow-origin"), origin);
    assert.equal(providers.headers.get("access-control-expose-headers"), "x-streambench-source-count");
  });

  test(`portable origin ${origin} passes the same-origin gate`, async () => {
    const response = await entry.fetch(
      new Request(metadataUrl, { headers: { origin, "sec-fetch-site": "cross-site" } }),
      bundledAssets,
      {},
    );
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.deepEqual(await response.json(), { error: "source_not_bundled" });
  });
}

for (const origin of [
  "https://codebench.appassets.androidplatform.net",
  "https://streambench.appassets.androidplatform.net.evil.example",
]) {
  test(`${origin} stays outside the portable gate`, async () => {
    const response = await entry.fetch(
      new Request(metadataUrl, { headers: { origin, "sec-fetch-site": "cross-site" } }),
      bundledAssets,
      {},
    );
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.deepEqual(await response.json(), { error: "same_origin_required" });
  });
}
