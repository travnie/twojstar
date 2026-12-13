"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { zipSync, strToU8 } = require("fflate");

async function main() {
  const context = { TextDecoder, Uint8Array, Intl, atob };
  context.globalThis = context;
  // codeql[js/code-injection] -- loads the repo's own inspector core, same pattern as text-inspector.test.js
  vm.runInNewContext(readFileSync(require.resolve("../public/text-inspector-core.js"), "utf8"), context);
  const { scanText, summarizeFindings } = context.DocBenchTextInspector;
  const { countDocumentStats } = await import("../public/token-counter-core.mjs");
  const { isTextFile } = await import("../public/file-routing.mjs");
  const { readZipIndex } = await import("../public/zip-index.mjs");
  const { extractZipEntry, createMemoryExtractSink, ZIP_EXTRACT_LIMITS } = await import("../public/zip-extract.mjs");
  const { inspectLocalFile } = await import("../public/file-signatures.mjs");
  const zipApi = await import("fflate");
  const MAX_ARCHIVE_PREVIEW_BYTES = 8 * 1024 * 1024;

  const payload = "hello world\n\u202Eoverride hidden\nsecond line";
  const archive = new Blob([zipSync({ "docs/notes.txt": strToU8(payload) })]);
  const index = await readZipIndex(archive);
  const entry = index.entries.find((item) => item.name === "docs/notes.txt");
  assert.ok(entry);
  const { output } = await extractZipEntry(archive, entry, {
    zipApi,
    directoryOffset: index.directoryOffset,
    sink: createMemoryExtractSink({ maxBytes: MAX_ARCHIVE_PREVIEW_BYTES }),
    limits: { ...ZIP_EXTRACT_LIMITS, maxEntryBytes: MAX_ARCHIVE_PREVIEW_BYTES },
  });
  const extracted = new File([output], "notes.txt");
  const info = await inspectLocalFile(extracted);
  assert.ok(isTextFile(info));
  const source = await extracted.slice(0, 128 * 1024).text();
  assert.equal(source, payload);

  const findings = scanText(source);
  const summary = summarizeFindings(findings);
  assert.ok(summary.high >= 1);
  assert.ok(findings.some((finding) => finding.label === "Right-to-left override"));

  const stats = countDocumentStats(source);
  assert.ok(stats.words >= 4);
  assert.ok(stats.characters > 0);
  assert.equal(stats.bytes, new TextEncoder().encode(source).length);

  console.log("Doc Bench archive text diagnostics tests passed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
