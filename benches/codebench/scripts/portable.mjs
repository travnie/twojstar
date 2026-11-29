import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const output = join(publicDir, "portable.html");

const helperScripts = [
  "hardening.js",
  "privacy-guard.js",
  "logo-compat.js",
  "module-shapes.js",
  "style-picker.js",
  "corner-palette.js",
  "frame-presets.js",
  "svg-compat.js",
  "qr-raster.js",
  "qr-palette.js",
  "qr-output-plus.js",
  "qr-self-test.js",
  "barcode-formats.js",
  "format-reference.js",
  "barcode-assist.js",
  "barcode-options.js",
  "scanner-compat.js",
  "scanner-details.js",
];

const pageScripts = ["i18n-runtime.js", "i18n.js", "webmcp-lifecycle.js", "webmcp.js"];

const vendorScripts = [
  "vendor/qr-code-styling.js",
  "vendor/bwip-js-min.js",
  "vendor/zxing-wasm-reader.js",
];

const mime = (path) => path.endsWith(".woff2")
  ? "font/woff2"
  : path.endsWith(".wasm")
    ? "application/wasm"
    : "application/octet-stream";

const dataUri = async (relativePath) => {
  const bytes = await readFile(join(publicDir, relativePath));
  return `data:${mime(relativePath)};base64,${bytes.toString("base64")}`;
};

const inlineScript = (source) => source.replaceAll("</script", "<\\/script");

let html = await readFile(join(publicDir, "index.html"), "utf8");
const embedded = [];
// Always a function replacer: a string one expands $$, $&, $` and $' found in file content.
const inline = (pattern, block) => {
  embedded.push(block);
  html = html.replace(pattern, () => block);
};

html = html
  .replace(/<link\b[^>]*rel=["'](?:icon|mask-icon|apple-touch-icon|preconnect)["'][^>]*>\s*/gi, "")
  .replace(/<link\b[^>]*href=["']https:\/\/fonts\.googleapis\.com\/[^"']+["'][^>]*>\s*/gi, "");

let fonts = await readFile(join(publicDir, "fonts.css"), "utf8");
const fontRefs = [...fonts.matchAll(/url\(["']?\/fonts\/([^"')]+)["']?\)/g)];
for (const match of fontRefs) {
  fonts = fonts.replace(match[0], `url("${await dataUri(`fonts/${match[1]}`)}")`);
}
inline("</head>", `<style data-portable-fonts>\n${fonts}\n</style>\n</head>`);

for (const relativePath of pageScripts) {
  const source = inlineScript(await readFile(join(publicDir, relativePath), "utf8"));
  const tag = `<script src="${relativePath}"></script>`;
  if (!html.includes(tag)) throw new Error(`missing script tag: ${relativePath}`);
  inline(tag, `<script data-portable-source="${relativePath}">\n${source}\n</script>`);
}

for (const relativePath of vendorScripts) {
  const source = inlineScript(await readFile(join(publicDir, relativePath), "utf8"));
  const pattern = new RegExp(`<script\\s+src=["']/?${relativePath.replaceAll("/", "\\/")}["']\\s*><\\/script>`, "i");
  if (!pattern.test(html)) throw new Error(`missing script tag: ${relativePath}`);
  inline(pattern, `<script data-portable-source="${relativePath}">\n${source}\n</script>`);
}

const wasm = await dataUri("vendor/zxing_reader.wasm");
if (!html.includes('"vendor/zxing_reader.wasm"')) throw new Error("ZXing WASM locator not found");
html = html.replaceAll('"vendor/zxing_reader.wasm"', () => JSON.stringify(wasm));

const helpers = [];
for (const name of helperScripts) {
  helpers.push(`<script data-portable-source="${name}">\n${inlineScript(await readFile(join(publicDir, name), "utf8"))}\n</script>`);
}
// The real closing tag is the last one: inlined vendor code may contain "</body>" in a string.
const bodyEnd = html.lastIndexOf("</body>");
if (bodyEnd < 0) throw new Error("closing body tag not found");
embedded.push(...helpers);
html = `${html.slice(0, bodyEnd)}${helpers.join("\n")}\n${html.slice(bodyEnd)}`;

for (const forbidden of [
  /<script\b[^>]*\bsrc=/i,
  /<link\b[^>]*\brel=["']stylesheet["']/i,
  /fonts\.googleapis\.com/i,
  /vendor\/zxing_reader\.wasm/i,
]) {
  if (forbidden.test(html)) throw new Error(`portable output keeps external asset: ${forbidden}`);
}

// Every inlined file must survive byte for byte, and every script must still be a whole script
// element as a browser reads it (it ends at the first closing tag), not text inside another one.
// The only later edit is the WASM locator.
const scripts = new Set(
  [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script(?=[\s/>])[^>]*>/gi)].map(([element]) => element),
);
for (const block of embedded) {
  const expected = block.replaceAll('"vendor/zxing_reader.wasm"', () => JSON.stringify(wasm));
  const intact = expected.startsWith("<script") ? scripts.has(expected) : html.includes(expected);
  if (!intact) throw new Error(`portable output altered inlined content: ${block.slice(0, 90)}`);
}
// A classic script that does not parse takes the whole tool down; catch it at build time.
for (const element of scripts) {
  if (!element.startsWith("<script data-portable-source=")) continue;
  new Script(element.slice(element.indexOf(">") + 1, element.lastIndexOf("</script")));
}

await writeFile(output, `<!-- Generated by scripts/portable.mjs. Do not edit. -->\n${html}`);
console.log("Built public/portable.html");
