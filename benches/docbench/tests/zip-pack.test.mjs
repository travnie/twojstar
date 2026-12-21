import assert from "node:assert/strict";
import test from "node:test";
import { Zip, ZipDeflate, ZipPassThrough, unzipSync } from "fflate";
import { readZipIndex } from "../public/zip-index.mjs";
import { createZipTree } from "../public/zip-tree.mjs";
import { planZipExtraction } from "../public/zip-extract.mjs";
import { ZIP_PACK_LIMITS, ZIP_PACK_PROFILES, zipCompressionFor,
  planZipEntries, createMemoryZipSink, packZip, packZipAes } from "../public/zip-pack.mjs";

const zipApi = { Zip, ZipDeflate, ZipPassThrough };
const source = (path, content, id = path) => {
  const file = new Blob([content]);
  return { id, path, file, size: file.size };
};

test("ZIP packs selected local files with folder paths and collision-safe names", async () => {
  const entries = [
    source("notes.txt", "first", "a"),
    source("notes.txt", "second", "b"),
    source("folder/zażółć.txt", "unicode"),
    source("folder/.env", "KEY=yes"),
    source("empty.txt", ""),
  ];
  const names = planZipEntries(entries).items.map((entry) => entry.path);
  assert.deepEqual(names, ["notes.txt", "notes (2).txt", "folder/zażółć.txt", "folder/.env", "empty.txt"]);

  const updates = [];
  const result = await packZip(entries, {
    zipApi, sink: createMemoryZipSink(), onProgress: (progress) => updates.push(progress),
  });
  assert.equal(result.files, entries.length);
  assert.equal(result.output.type, "application/zip");
  assert.ok(result.output.size > 0);
  const unpacked = unzipSync(new Uint8Array(await result.output.arrayBuffer()));
  for (const [name, expected] of [["notes.txt", "first"], ["notes (2).txt", "second"],
    ["folder/zażółć.txt", "unicode"], ["folder/.env", "KEY=yes"], ["empty.txt", ""]]) {
    assert.equal(new TextDecoder().decode(unpacked[name]), expected, name);
  }
  const index = await readZipIndex(result.output);
  assert.equal(index.count, 5);
  assert.ok(index.entries.every((entry) => entry.safe && !entry.encrypted));
  assert.equal(updates.at(-1).filesDone, 5);
});

test("ZIP round trips canonically equivalent Unicode filenames without hiding entries", async () => {
  const composed = "caf\u00e9.txt";
  const decomposed = "cafe\u0301.txt";
  const files = [source(composed, "first", "a"), source(decomposed, "second", "b")];
  const result = await packZip(files, { zipApi, sink: createMemoryZipSink() });
  const index = await readZipIndex(result.output);
  const names = [composed, "cafe\u0301 (2).txt"];
  assert.deepEqual(index.entries.map(entry => entry.name), names);
  assert.equal(createZipTree(index.entries).skipped, 0);
  assert.equal(planZipExtraction(index.entries).entries.length, 2);
  const decoded = unzipSync(new Uint8Array(await result.output.arrayBuffer()));
  assert.equal(new TextDecoder().decode(decoded[names[0]]), "first");
  assert.equal(new TextDecoder().decode(decoded[names[1]]), "second");
});

test("ZIP rejects folder aliases, invisible names and paths too deep for its reader", () => {
  const nfc = "caf\u00e9";
  const nfd = "cafe\u0301";
  for (const files of [
    [source(nfc + "/a.txt", "a"), source(nfd + "/b.txt", "b")],
    [source(nfc, "a"), source(nfd + "/b.txt", "b")],
    [source(nfc + "/a.txt", "a"), source(nfd, "b")],
  ]) assert.throws(() => planZipEntries(files), /Conflicting ZIP/);
  for (const name of ["bad\u202ename.txt", "bad\u200bname.txt", "a/".repeat(20) + "b.txt"]) {
    assert.throws(() => planZipEntries([source(name, "data")]), /Unsafe ZIP path/);
  }
});

test("ZIP compression profiles produce valid stored/DEFLATE output", async () => {
  const entries = [
    source("photo.jpg", new Uint8Array([1, 2, 3, 4])),
    source("note.txt", "A long line of text that should compress. ".repeat(200)),
  ];
  const choices = ["smart", "store", "fast", "balanced", "maximum"];
  assert.deepEqual(Object.keys(ZIP_PACK_PROFILES), choices);
  for (const profile of choices) {
    const output = await packZip(entries, {
      zipApi, sink: createMemoryZipSink(), profile,
    });
    const indexed = await readZipIndex(output.output);
    assert.equal(indexed.count, 2);
    assert.equal(indexed.entries[0].method, profile === "smart" || profile === "store" ? 0 : 8);
    assert.equal(indexed.entries[1].method, profile === "store" ? 0 : 8);
    const unpacked = unzipSync(new Uint8Array(await output.output.arrayBuffer()));
    assert.deepEqual(unpacked["photo.jpg"], new Uint8Array([1, 2, 3, 4]));
    assert.equal(new TextDecoder().decode(unpacked["note.txt"]),
      "A long line of text that should compress. ".repeat(200));
  }
  assert.equal(zipCompressionFor("image.webp", "smart").method, 0);
  for (const name of ["a.docx", "a.xlsx", "a.pptx", "book.epub", "app.apk"]) {
    assert.equal(zipCompressionFor(name, "smart").method, 0, name);
  }
  const legacyZipApi = { Zip, ZipDeflate };
  const legacyResult = await packZip([source("note.txt", "hello")], {
    zipApi: legacyZipApi, sink: createMemoryZipSink(), profile: "balanced",
  });
  assert.equal((await readZipIndex(legacyResult.output)).entries[0].method, 8);
  assert.equal(zipCompressionFor("docs/data.json", "smart").level, 6);
  assert.throws(() => zipCompressionFor("x.txt", "__proto__"), /Unknown ZIP compression profile/);
  await assert.rejects(packZip(entries, {
    zipApi, sink: createMemoryZipSink(), profile: "not-real",
  }), /Unknown ZIP compression profile/);
});

test("ZIP streams multiple slices, respects sink backpressure", async () => {
  const bytes = new Uint8Array(300 * 1024);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 251;
  const items = [source("large.dat", bytes)];
  const chunks = [];
  let activeWrites = 0;
  let sourceReads = 0;
  const actualSlice = items[0].file.slice.bind(items[0].file);
  items[0].file.slice = (start, end) => {
    sourceReads += 1;
    const blob = actualSlice(start, end);
    return {
      async arrayBuffer() {
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(activeWrites, 0, "source read overlapped pending ZIP write");
        return blob.arrayBuffer();
      },
    };
  };
  const sink = {
    async write(chunk) {
      activeWrites += 1;
      assert.equal(activeWrites, 1);
      await new Promise((resolve) => setTimeout(resolve, 8));
      chunks.push(chunk.slice());
      activeWrites -= 1;
    },
    async close() { return new Blob(chunks); },
    async abort() { chunks.length = 0; },
  };
  const result = await packZip(items, { zipApi, sink });
  const decoded = unzipSync(new Uint8Array(await result.output.arrayBuffer()));
  assert.deepEqual(decoded["large.dat"], bytes);
  assert.ok(sourceReads >= 3);
});

test("ZIP rejects traversal, device paths, collisions with folders and oversized sources", () => {
  for (const path of ["../secret.txt", "/etc/passwd", "C:/disk.txt", "a//b.txt",
    "dir/./file.txt", "dir/../file.txt", "a\\b.txt", "CON.txt", "trailing./file"]) {
    assert.throws(() => planZipEntries([source(path, "x")]), /Unsafe ZIP path/);
  }
  assert.throws(() => planZipEntries([
    source("folder/file.txt", "x"), source("FOLDER/another.txt", "y"),
  ]), /Conflicting ZIP folder/);
  assert.throws(() => planZipEntries([source("big.bin", "12")], { maxSourceBytes: 1 }), /size limit/);
  assert.throws(() => planZipEntries([]), /Select between/);
  assert.equal(ZIP_PACK_LIMITS.maxEntries, 100);
  assert.equal(ZIP_PACK_LIMITS.maxMemorySourceBytes, 56 * 1024 * 1024);
  assert.equal(ZIP_PACK_LIMITS.yieldEveryChunks, 16);
  assert.throws(() => planZipEntries([
    source("folder/file.txt", "x"), source("folder", "y"),
  ]), /Conflicting ZIP file and folder path/);
  assert.throws(() => planZipEntries([
    source("folder", "x"), source("folder/file.txt", "y"),
  ]), /Conflicting ZIP folder path/);
});

test("ZIP preserves source modified dates within classic DOS bounds", async () => {
  const lastModified = new Date(2023, 4, 6, 12, 34, 56).getTime();
  const dated = source("dated.txt", "date");
  dated.file.lastModified = lastModified;
  const result = await packZip([dated], { zipApi, sink: createMemoryZipSink() });
  const bytes = new Uint8Array(await result.output.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let central = -1;
  for (let i = 0; i + 46 <= bytes.length; i += 1) {
    if (view.getUint32(i, true) === 0x02014b50) { central = i; break; }
  }
  assert.ok(central >= 0);
  const dosTime = view.getUint16(central + 12, true);
  const dosDate = view.getUint16(central + 14, true);
  assert.equal(1980 + (dosDate >>> 9), 2023);
  assert.equal((dosDate >>> 5) & 15, 5);
  assert.equal(dosDate & 31, 6);
  assert.equal(dosTime >>> 11, 12);
  assert.equal((dosTime >>> 5) & 63, 34);
  assert.equal((dosTime & 31) * 2, 56);

  const older = source("before.txt", "old");
  older.file.lastModified = new Date(1970, 0, 1).getTime();
  const newer = source("after.txt", "future");
  newer.file.lastModified = new Date(2200, 0, 1).getTime();
  const bounded = await packZip([older, newer], { zipApi, sink: createMemoryZipSink() });
  const boundedBytes = new Uint8Array(await bounded.output.arrayBuffer());
  const boundedView = new DataView(boundedBytes.buffer);
  const years = [];
  for (let i = 0; i + 46 <= boundedBytes.length; i += 1) {
    if (boundedView.getUint32(i, true) === 0x02014b50) {
      years.push(1980 + (boundedView.getUint16(i + 14, true) >>> 9));
    }
  }
  assert.deepEqual(years, [1980, 2099]);
});

test("ZIP signals the irreversible output commit phase", async () => {
  const controller = new AbortController();
  let publishing = false;
  const result = await packZip([source("note.txt", "contents")], {
    zipApi, sink: createMemoryZipSink(), signal: controller.signal,
    onProgress: ({ phase }) => {
      if (phase === "committing") {
        publishing = true;
        controller.abort();
      }
    },
  });
  assert.equal(publishing, true);
  assert.ok(result.output.size > 0);
});

test("ZIP cancel aborts sink without publishing incomplete output", async () => {
  const cancel = new AbortController();
  let aborted = false;
  const sink = createMemoryZipSink();
  const originalAbort = sink.abort.bind(sink);
  sink.abort = async () => { aborted = true; await originalAbort(); };
  await assert.rejects(packZip([source("long.bin", new Uint8Array(400 * 1024))], {
    zipApi, sink, signal: cancel.signal,
    onProgress: () => cancel.abort(),
  }), { name: "AbortError" });
  assert.equal(aborted, true);
});

test("ZIP sink enforces a bounded fallback output", async () => {
  await assert.rejects(packZip([source("notes.txt", "contents")], {
    zipApi, sink: createMemoryZipSink({ maxBytes: 8 }),
  }), /memory export limit/);
});

test("ZIP preserves explicit empty directories and zero-byte files", async () => {
  const entries = [
    { ...source("empty-dir", ""), directory: true },
    source("empty.txt", ""),
    source("folder/file.txt", "data"),
    { ...source("folder", ""), directory: true },
  ];
  const result = await packZip(entries, { zipApi, sink: createMemoryZipSink() });
  const index = await readZipIndex(result.output);
  assert.equal(index.count, 4);
  assert.equal(index.entries.find(entry => entry.name === "empty-dir/").directory, true);
  assert.equal(index.entries.find(entry => entry.name === "empty.txt").directory, false);
  assert.equal(index.entries.find(entry => entry.name === "folder/").directory, true);
  assert.throws(() => planZipEntries([entries[0], entries[0]]), /duplicate ZIP directory/i);
});

test("AES output shares ZIP path planning and acknowledges persisted chunks", async () => {
  const sink = createMemoryZipSink();
  let stopped = 0;
  let released = 0;
  let sent;
  const worker = {
    postMessage(message) {
      if (message.kind === "pack") {
        sent = message;
        queueMicrotask(() => this.onmessage({ data: {
          kind: "chunk", seq: 1, bytes: Uint8Array.of(1, 2, 3),
        } }));
      } else {
        assert.deepEqual(message, { kind: "ack", seq: 1 });
        queueMicrotask(() => this.onmessage({ data: { kind: "done" } }));
      }
    },
    terminate() { stopped++; },
  };
  const result = await packZipAes([source("a.txt", "a"), source("A.txt", "b")], {
    password: "fixture-password",
    sink,
    workerFactory: () => ({ worker, release: () => released++ }),
  });
  assert.equal(sent.password, "fixture-password");
  assert.deepEqual(sent.items.map(item => item.path), ["a.txt", "A (2).txt"]);
  assert.deepEqual(sent.items.map(item => item.level), [6, 6]);
  assert.equal(result.output.size, 3);
  assert.equal(stopped, 1);
  assert.equal(released, 1);
});

test("AES output aborts the sink on invalid paths, output limit or cancellation", async () => {
  for (const reason of ["path", "size", "cancel"]) {
    const controller = new AbortController();
    let aborted = false;
    let closed = false;
    let stopped = false;
    const worker = {
      postMessage() {
        queueMicrotask(() => {
          if (reason === "cancel") controller.abort();
          else this.onmessage({ data: { kind: "chunk", seq: 1, bytes: Uint8Array.of(1, 2) } });
        });
      },
      terminate() { stopped = true; },
    };
    await assert.rejects(packZipAes([source(reason === "path" ? "../a.txt" : "a.txt", "a")], {
      password: "fixture-password", signal: controller.signal, maxOutputBytes: 1,
      sink: { write: async () => {}, close: async () => { closed = true; },
        abort: async () => { aborted = true; } },
      workerFactory: () => ({ worker }),
    }), reason === "path" ? /Unsafe ZIP path/ : reason === "size" ? /output size limit/ : { name: "AbortError" });
    assert.ok(aborted && !closed);
    assert.equal(stopped, reason !== "path");
  }
});
