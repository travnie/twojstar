import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function checkSyntax(path) {
  execFileSync(process.execPath, ["--check", path], { stdio: "inherit" });
}

for (const [directory, suffix] of [["src", ".js"], ["public", ".js"], ["scripts", ".mjs"]]) {
  for (const name of readdirSync(join(root, directory)).filter((entry) => entry.endsWith(suffix))) {
    checkSyntax(join(root, directory, name));
  }
}

execFileSync(process.execPath, [join(root, "scripts", "privacy-check.mjs")], {
  cwd: root,
  stdio: "inherit",
});

const windows = process.platform === "win32";
execFileSync(windows ? "npx.cmd" : "npx", ["wrangler", "deploy", "--dry-run"], {
  cwd: root,
  stdio: "inherit",
  shell: windows,
});

const source = readFileSync(join(root, "src", "index.ts"), "utf8");
const wrangler = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
const notFound = readFileSync(join(root, "public", "404.html"), "utf8");
const llms = readFileSync(join(root, "public", "llms.txt"), "utf8");
const llmsFull = readFileSync(join(root, "public", "llms-full.txt"), "utf8");
const indexMarkdown = readFileSync(join(root, "public", "index.md"), "utf8");
const index = readFileSync(join(root, "public", "index.html"), "utf8");
const portable = readFileSync(join(root, "public", "portable.html"), "utf8");
const webmcpLifecycle = readFileSync(join(root, "public", "webmcp-lifecycle.js"), "utf8");
const webmcp = readFileSync(join(root, "public", "webmcp.js"), "utf8");

if (!source.includes('const SITE_URL = "https://codebench.bartek.lol/";')) {
  throw new Error("Codebench canonical origin is incorrect");
}
if (!source.includes('if (url.pathname === "/index.html")') || source.includes("WORKERS_HOST")) {
  throw new Error("Codebench workers.dev must serve directly without redirecting to the canonical host");
}
if (!source.includes('rel="alternate" type="text/markdown" href="/index.md"')) throw new Error("Markdown alternate is missing");
if (!source.includes('rel="alternate" type="text/plain" href="/llms.txt"')) throw new Error("llms.txt alternate discovery link is missing");
if (!source.includes('rel="describedby" href="/llms.txt"')) throw new Error("llms.txt describedby link is missing");
if (!source.includes('rel="alternate"; type="text/markdown"') || !source.includes('type="text/plain"') || !source.includes('rel="describedby"')) throw new Error("HTTP Link discovery header is missing");
if (!source.includes('Content-Signal: ai-train=yes, search=yes, ai-input=yes')) throw new Error("robots Content-Signal policy is missing");
if (wrangler.assets?.not_found_handling !== "404-page") throw new Error("404 asset handling is missing");
if (!notFound.includes('name="robots" content="noindex,follow"')) throw new Error("404 page can be indexed");
if (!llms.includes("- [Application](https://codebench.bartek.lol/index.md)")) throw new Error("llms.txt durable Markdown application link is missing");
if (!llms.includes("- [Full LLM guide](https://codebench.bartek.lol/llms-full.txt)")) throw new Error("llms.txt durable full guide link is missing");
if (!indexMarkdown.includes("- [Application](https://codebench.bartek.lol/)")) throw new Error("index.md durable application link is missing");
if (!llmsFull.includes("Source: https://codebench.bartek.lol/")) throw new Error("llms-full.txt durable origin is missing");
const publicUrl = "https://codebench.bartek.lol/";
const promotion = `Code Bench is promoted and served at ${publicUrl}.`;
if (!llms.includes(promotion) || !indexMarkdown.includes(promotion) || !llmsFull.includes(`Promotional URL: ${publicUrl}`)) {
  throw new Error("Codebench promotional URL is missing from its public guides");
}
if (!indexMarkdown.startsWith("# Code Bench")) throw new Error("index.md is missing its H1");
if (!llmsFull.startsWith("# Code Bench full documentation")) throw new Error("llms-full.txt is missing its H1");
const headHtml = index.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1];
const metaTags = [...(headHtml?.matchAll(/<!--[\s\S]*?-->|<meta\b[^>]*>/gi) ?? [])]
  .map(([token]) => token).filter((token) => /^<meta\b/i.test(token));
function isBingVerificationTag(tag) {
  const attrs = Object.fromEntries([...tag.matchAll(/\s+(name|content)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
    .map(([, key, double, single, bare]) => [key.toLowerCase(), double ?? single ?? bare]));
  return attrs.name?.toLowerCase() === "msvalidate.01" && attrs.content === "23A368B2C5F4DF3471A67EA6CB057149";
}
if (!metaTags.some(isBingVerificationTag)) throw new Error("Active Bing verification meta tag is missing from HTML head");
if (isBingVerificationTag('<meta data-name="msvalidate.01" content="23A368B2C5F4DF3471A67EA6CB057149">')) {
  throw new Error("Bing verification check must reject prefixed data-name attributes");
}
if (!index.includes('<script src="webmcp-lifecycle.js"></script>')) throw new Error("WebMCP lifecycle script is missing");
if (!index.includes('<script src="webmcp.js"></script>')) throw new Error("WebMCP page script is missing");
if (!webmcpLifecycle.includes("createRegistrationLifecycle")) throw new Error("Shared WebMCP lifecycle helper is missing");
if (!index.includes("generation!==qrRenderGeneration") || !index.includes("lastQrContent=data")) throw new Error("QR payload cache is not gated by successful current-generation rendering");
if (!webmcp.includes("QR render failed")) throw new Error("WebMCP QR guarded-render error handling is missing");
if (!index.includes("ensureQrRendered:async") || !index.includes("await qrRenderPromise")) throw new Error("QR async render readiness bridge is missing");
if ((webmcp.match(/await waitForQrRendered\(\)/g) || []).length < 2) throw new Error("WebMCP QR setter/export do not await bounded render readiness");
if (!webmcp.includes("QR rendering timed out.")) throw new Error("WebMCP QR render wait is not bounded");
if (!webmcp.includes("await restoreQr(previous)")) throw new Error("WebMCP QR rollback is not awaited");
if (!webmcp.includes("truncatedFields")) throw new Error("WebMCP QR field payloads are not bounded");
const barcodeInputSyncs = webmcp.match(/byId\("bData"\)\.dispatchEvent\(new Event\("input"/g) || [];
if (barcodeInputSyncs.length < 2) throw new Error("WebMCP barcode writes do not preserve exact data across format synchronization");
if (!webmcp.includes("ui.hasQr()")) throw new Error("WebMCP QR export readiness guard is missing");
if (!index.includes("function invalidateQrRenderState()") || !index.includes("invalidateQrRenderState,")) throw new Error("QR render cache invalidation bridge is missing");
const privacyGuard = readFileSync(join(root, "public", "privacy-guard.js"), "utf8");
if (!privacyGuard.includes("invalidateQrRenderState")) throw new Error("Privacy teardown does not invalidate QR payload cache");
if (!index.includes("dataset.codebenchToolWrite")) throw new Error("Barcode tool format changes do not suppress intermediate rendering");
if (!webmcp.includes("formatSelect.dataset.codebenchToolWrite")) throw new Error("WebMCP barcode format sync does not mark tool-driven changes");
if (!index.includes("function pickTemplate(t,shouldRender=true)")) throw new Error("QR template switching cannot suppress intermediate renders");
if (!webmcp.includes("ui.pickTemplate(template, false)")) throw new Error("WebMCP QR setter still performs an intermediate template render");
if (!webmcp.includes("missingBarcodeControls")) throw new Error("WebMCP barcode control guard is missing");
if (!webmcp.includes("missingQrControls")) throw new Error("WebMCP QR control guard is missing");
for (const [helper, wrapperName, callee] of [
  ["logo-compat.js", "logoQrOptions", "originalQrOptions"],
  ["module-shapes.js", "decorativeModuleQrOptions", "originalQrOptions"],
  ["qr-palette.js", "paletteQrOptions", "previousOptions"],
]) {
  const helperSource = readFileSync(join(root, "public", helper), "utf8");
  const signature = `window.qrOptions = function ${wrapperName}(...args)`;
  const wrapperStart = helperSource.indexOf(signature);
  const wrapperBody = wrapperStart >= 0 ? helperSource.slice(wrapperStart, wrapperStart + 220) : "";
  if (!wrapperBody.includes(`${callee}(...args)`)) {
    throw new Error(`QR option wrapper does not forward payload arguments: ${helper}`);
  }
}
for (const toolName of ["read_code_state", "set_qr_code", "set_barcode", "export_code"]) {
  if (!portable.includes(`name: "${toolName}"`)) throw new Error(`Portable build is missing WebMCP tool: ${toolName}`);
}

console.log("Codebench checks passed.");
