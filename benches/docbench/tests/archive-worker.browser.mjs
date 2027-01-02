import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { BlobWriter, ZipWriter, TextReader } from "@zip.js/zip.js";
import { readZipIndex } from "../public/zip-index.mjs";
import worker from "../src/index.ts";
import { sevenzFixture, sevenzEdgeFixtures, rarFixtures } from "./archive-fixture.mjs";
import { stereoFlacMd5Fixture } from "./audio-signal-fixture.mjs";
import { mp3TaggedFixture } from "./framed-audio-fixture.mjs";
import { aacMp4Fixtures } from "./aac-mp4-fixture.mjs";

const zipPassword = crypto.randomUUID();
const zipWriter = new ZipWriter(new BlobWriter(), { password: zipPassword, zip64: true, useWebWorkers: false });
await zipWriter.add("sample.txt", new TextReader("Authenticated ZIP64 fixture."));
await zipWriter.add("stored.txt", new TextReader("Stored fixture."), { level: 0, dataDescriptor: false });
const encryptedZip = await zipWriter.close();
const { entries: [zipEntry] } = await readZipIndex(encryptedZip);
const damagedZip = new Uint8Array(await encryptedZip.arrayBuffer());
const local = new DataView(damagedZip.buffer);
const payloadStart = 30 + local.getUint16(26, true) + local.getUint16(28, true);
damagedZip[payloadStart + zipEntry.compressedSize - 1] ^= 1;

const portable = await readFile(new URL("../public/portable.html", import.meta.url), "utf8");
const harness = `<!doctype html><html data-result="pending"><body>
<img src="/test-pending" alt="" hidden>
<script src="/vendor/fflate.min.js"></script>
<script type="module">
import { readZipIndex } from "/zip-index.mjs";
import { createMemoryExtractSink, extractZipEntry } from "/zip-extract.mjs";
import { runWasmArchiveJob } from "/archive-engine.mjs";
import { inspectAudioSignalFile, inspectEmbeddedMetadata } from "/file-metadata.mjs";
import { repairMp3IndexCounts } from "/framed-audio-integrity.mjs";
const blob = value => new Blob([Uint8Array.from(atob(value), c => c.charCodeAt(0))]);
const check = (condition, message) => { if (!condition) throw Error(message); };
const rejected = async action => {
  try { await action(); } catch { return; }
  throw Error("Invalid archive was accepted");
};
try {
  const zip = blob("${sevenzFixture}");
  const { entries } = await runWasmArchiveJob(zip, "list");
  const hello = entries.find(entry => entry.name === "folder/hello.txt");
  check(hello, "Missing 7z member");
  check(new TextDecoder().decode(await runWasmArchiveJob(zip, "extract", { entry: hello })) === "hello Docbench\\n", "Hosted 7z extraction failed");
  const mixed = blob("${sevenzEdgeFixtures.mixed}");
  const index = (await runWasmArchiveJob(mixed, "list")).entries;
  const output = await runWasmArchiveJob(mixed, "extractAll", { entries: index });
  check(output[index.find(entry => entry.name === "empty-dir").index] === null, "Directory missing");
  check(output[index.find(entry => entry.name === "empty.txt").index].length === 0, "Empty file missing");
  const rar = blob("${rarFixtures[2].base64}");
  const unlockText = ${JSON.stringify(rarFixtures[2].unlockText)};
  await rejected(() => runWasmArchiveJob(rar, "list", { password: unlockText + "-wrong" }));
  const members = (await runWasmArchiveJob(rar, "list", { password: unlockText })).entries;
  const decoded = await runWasmArchiveJob(rar, "extractAll", { entries: members, password: unlockText });
  check(decoded.length === 2 && decoded.every(data => data.length === 2048), "Hosted encrypted RAR batch failed");
  const corrupt = blob("${sevenzEdgeFixtures.corrupt}");
  const bad = (await runWasmArchiveJob(corrupt, "list")).entries;
  await rejected(() => runWasmArchiveJob(corrupt, "extractAll", { entries: bad }));
  const encrypted = blob("${Buffer.from(await encryptedZip.arrayBuffer()).toString("base64")}");
  const encryptedDamaged = blob("${Buffer.from(damagedZip).toString("base64")}");
  const encryptedIndex = await readZipIndex(encrypted);
  const [sample, stored] = encryptedIndex.entries;
  const decode = (file, entry, password, sink = createMemoryExtractSink()) => extractZipEntry(file, entry, {
    directoryOffset: encryptedIndex.directoryOffset, password, sink, zipApi: globalThis.fflate,
  });
  const password = ${JSON.stringify(zipPassword)};
  check(sample.zip64 && sample.aes && stored.aes?.method === 0, "Missing ZIP64 or AES metadata");
  const outcome = await decode(encrypted, sample, password);
  check(outcome.verified && await outcome.output.text() === "Authenticated ZIP64 fixture.", "ZIP AES content mismatch");
  check(await (await decode(encrypted, stored, password)).output.text() === "Stored fixture.", "AES stored entry failed");
  await rejected(() => decode(encrypted, sample, password + "-wrong"));
  let emitted = false;
  const sink = { write() { emitted = true; }, close() { emitted = true; }, abort() {} };
  await rejected(() => decode(encryptedDamaged, sample, password, sink));
  check(!emitted, "Unauthenticated ZIP data reached the output sink");
  const flac = blob("${stereoFlacMd5Fixture.data}");
  const signal = await inspectAudioSignalFile(flac, undefined, { mode: "full" });
  check(signal.flacMd5?.status === "match" && signal.flacMd5.actual === "${stereoFlacMd5Fixture.md5}"
    && signal.decodedFrames === ${stereoFlacMd5Fixture.frames}, "Hosted FLAC checksum mismatch: " + JSON.stringify(signal));
  const mp3Tags = Object.fromEntries((await inspectEmbeddedMetadata(blob("${mp3TaggedFixture.data}"), "media")).fields);
  check(mp3Tags["MP3 trailing tags"]?.includes("APEv2") && mp3Tags["MP3 trailing tags"]?.includes("frame boundary matched"),
    "Hosted MP3 trailing tag bounds missing: " + JSON.stringify(mp3Tags));
  check(mp3Tags["MP3 main-data bounds"] === "8 of 9 frames checked · 1 index, 0 CRC-failed frames skipped · 0 unavailable-prefix references · 0 inconsistent declarations",
    "Hosted MP3 declaration bounds missing: " + JSON.stringify(mp3Tags));
  const mp3Original = new Uint8Array(await blob("${mp3TaggedFixture.data}").arrayBuffer());
  const mp3Stale = mp3Original.slice();
  new DataView(mp3Stale.buffer).setUint32(92, 123);
  const repaired = await repairMp3IndexCounts(new Blob([mp3Stale]));
  check(repaired.status === "repaired", "Hosted MP3 index repair failed: " + JSON.stringify(repaired));
  const repairedBytes = new Uint8Array(await repaired.blob.arrayBuffer());
  check(repairedBytes.length === mp3Original.length && repairedBytes.every((value, i) => value === mp3Original[i]),
    "Hosted MP3 index repair changed unrelated bytes");
  for (const { name, data } of ${JSON.stringify(aacMp4Fixtures)}) {
    const metadata = await inspectEmbeddedMetadata(blob(data), "media");
    const values = Object.fromEntries(metadata.fields);
    check(name.endsWith(".aac") ? values["ADTS frame scan"]?.includes("7 header-sized frames")
      : name === "frag.mp4" ? values["MP4 fragment scan"]?.includes("1 nonempty run ranges within mdat")
      : values["MP4 track 1 tables"]?.includes("nonempty chunk ranges within mdat"),
      "Hosted AAC/MP4 structural scan missing: " + JSON.stringify(values));
  }
  const frame = document.createElement("iframe");
  frame.hidden = true;
  const loaded = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }));
  frame.src = "/test-portable";
  document.body.append(frame);
  await loaded;
  const win = frame.contentWindow;
  const root = frame.contentDocument.querySelector("#files-preview");
  const until = async (find) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const value = find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error("Portable ZIP AES preview timed out");
  };
  check(win.DocBenchFiles.importFile(new win.File([encrypted], "fixture.zip")).ok, "Portable ZIP import failed");
  const open = await until(() => root.querySelector('button[aria-label="Preview entry: sample.txt"]'));
  root.querySelector('input[type="password"]').value = password;
  open.click();
  await until(() => root.querySelector(".files-zip-entry-preview-body")?.textContent.includes("Authenticated ZIP64 fixture."));
  document.documentElement.dataset.result = "passed";
} catch (error) {
  document.documentElement.dataset.result = "failed";
  document.body.append(String(error));
} finally {
  void fetch("/test-finished", { method: "POST" });
}
</script></body></html>`;

const assets = new Map([
  ["/", ["text/html; charset=utf-8", harness]],
  ...await Promise.all([
    "/archive-engine.mjs", "/archive-7zip-core.mjs", "/archive-worker.mjs",
    "/zip-index.mjs", "/zip-extract.mjs", "/zip-aes-worker.js", "/vendor/zip-aes.js", "/vendor/fflate.min.js",
    "/vendor/sevenzip/sevenzip-wasm.mjs", "/vendor/sevenzip/sevenzip-wasm.wasm",
    "/file-metadata.mjs", "/file-metadata-worker.mjs", "/audio-signal.mjs", "/flac-md5.mjs",
    "/framed-audio-integrity.mjs", "/mp4-integrity.mjs", "/audio-integrity.mjs", "/video-diagnostics.mjs",
    "/vendor/metadata-mediabunny.mjs", "/vendor/metadata-music.mjs", "/vendor/spark-md5.min.js",
  ].map(async path => [path, [path.endsWith(".wasm") ? "application/wasm" : "application/javascript",
    await readFile(new URL("../public" + path, import.meta.url))]])),
]);
let pending;
let finished = false;
const server = createServer(async (req, res) => {
  // Frame the self-contained page as a local-file equivalent in this harness.
  if (req.url === "/test-portable") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(portable);
    return;
  }
  if (req.url === "/test-pending") {
    if (finished) res.writeHead(204).end();
    else pending = res;
    return;
  }
  if (req.url === "/test-finished") {
    finished = true;
    pending?.writeHead(204).end();
    res.writeHead(204).end();
    return;
  }
  try {
    const response = await worker.fetch(new Request("http://127.0.0.1" + req.url), {
      ASSETS: { fetch: async request => {
        const asset = assets.get(new URL(request.url).pathname);
        return asset ? new Response(asset[1], { headers: { "content-type": asset[0] } }) : new Response(null, { status: 404 });
      } },
    });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  const { port } = server.address();
  const { stdout } = await promisify(execFile)("google-chrome", [
    "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--timeout=20000", "--dump-dom", "http://127.0.0.1:" + port + "/",
  ], { timeout: 90000, maxBuffer: 2 * 1024 * 1024 });
  assert.match(stdout, /<html data-result="passed">/, stdout.slice(-2000));
} finally {
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}
