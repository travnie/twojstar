import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { zipSync, strToU8 } from "fflate";
import { readZipIndex } from "../public/zip-index.mjs";
import { extractZipEntry, createMemoryExtractSink, ZIP_EXTRACT_LIMITS } from "../public/zip-extract.mjs";
import { inspectLocalFile } from "../public/file-signatures.mjs";
import { isTextFile } from "../public/file-routing.mjs";

const context = { TextDecoder, Uint8Array, Intl, atob };
context.globalThis = context;
vm.runInNewContext(readFileSync(new URL("../public/text-inspector-core.js", import.meta.url), "utf8"), context);
const { scanText, summarizeFindings } = context.DocBenchTextInspector;
const { countDocumentStats } = await import("../public/token-counter-core.mjs");

const zipApi = await import("fflate");
const MAX_ARCHIVE_PREVIEW_BYTES = 8 * 1024 * 1024;

test("text entry inside a ZIP is extractable and scannable with the shared diagnostics", async () => {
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
});
