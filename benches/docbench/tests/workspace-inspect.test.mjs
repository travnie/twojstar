import assert from "node:assert/strict";
import test from "node:test";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { packZip, createMemoryZipSink } from "../public/zip-pack.mjs";
import { createArchiveWorkspace, sanitizeEmbeddedMetadata } from "../public/workspace-inspect.mjs";
import { paxRecord, tarFixture, tarRecord } from "./tar-fixture.mjs";
import { isoDirectory, isoDirectoryRecord, isoFixture, isoText } from "./iso-fixture.mjs";

const zipApi = { Zip, ZipDeflate, ZipPassThrough };

function fakeStore() {
  const entries = new Map();
  let serial = 0;
  return {
    entries,
    add(name, blob) {
      const id = `loc:${++serial}`;
      entries.set(id, { id, name, path: name, file: new File([blob], name) });
      return id;
    },
  };
}

async function makeZip(store) {
  const items = [
    { id: "a", path: "notes.txt", file: new Blob(["hello"]), size: 5 },
    { id: "b", path: "folder/data.bin", file: new Blob([new Uint8Array(100)]), size: 100 },
    { id: "c", path: "empty.txt", file: new Blob([]), size: 0 },
  ];
  const result = await packZip(items, { zipApi, sink: createMemoryZipSink() });
  return store.add("pack.zip", result.output);
}

test("archive workspace lists ZIP entries with bounded metadata", async () => {
  const store = fakeStore();
  const workspace = createArchiveWorkspace({ getEntry: (id) => store.entries.get(id) || null });
  const zipId = await makeZip(store);
  const result = await workspace.listArchive(zipId);
  assert.equal(result.ok, true);
  assert.equal(result.format, "zip");
  assert.equal(result.count, 3);
  assert.equal(result.truncated, false);
  const names = result.entries.map((entry) => entry.name).sort();
  assert.deepEqual(names, ["empty.txt", "folder/data.bin", "notes.txt"]);
  const notes = result.entries.find((entry) => entry.name === "notes.txt");
  assert.equal(notes.originalSize, 5);
  assert.equal(notes.directory, false);
  assert.equal(notes.safe, true);
  assert.equal(notes.encrypted, false);
  assert.equal(typeof notes.crc32, "number");
});

test("archive workspace lists TAR entries and truncates at maxEntries", async () => {
  const store = fakeStore();
  const workspace = createArchiveWorkspace({ getEntry: (id) => store.entries.get(id) || null });
  const archive = new Blob([tarFixture(tarRecord("a.txt", "x"), tarRecord("b/c.txt", "yy"))]);
  const id = store.add("pack.tar", archive);
  const result = await workspace.listArchive(id);
  assert.equal(result.ok, true);
  assert.equal(result.format, "tar");
  assert.equal(result.count, 2);
  assert.deepEqual(result.entries.map((entry) => entry.name).sort(), ["a.txt", "b/c.txt"]);

  const limited = await workspace.listArchive(id, { maxEntries: 1 });
  assert.equal(limited.ok, true);
  assert.equal(limited.count, 2);
  assert.equal(limited.truncated, true);
  assert.equal(limited.entries.length, 1);
  assert.equal((await workspace.listArchive(id, { maxEntries: 0 })).ok, false);
});

test("archive workspace lists ISO 9660 entries", async () => {
  const store = fakeStore();
  const workspace = createArchiveWorkspace({ getEntry: (id) => store.entries.get(id) || null });
  const image = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 21, size: 2048, flags: 0x02, name: "DOCS" }),
      isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" }),
    ],
    files: new Map([
      [21, isoDirectory(
        isoDirectoryRecord({ extent: 21, size: 2048, flags: 0x02, name: [0] }),
        isoDirectoryRecord({ extent: 20, size: 2048, flags: 0x02, name: [1] }),
        isoDirectoryRecord({ extent: 23, size: 3, name: "INNER.TXT;1" }),
      )],
      [22, isoText("hello")],
      [23, isoText("abc")],
    ]),
  });
  const id = store.add("disc.iso", new Blob([image]));
  const result = await workspace.listArchive(id);
  assert.equal(result.ok, true);
  assert.equal(result.format, "iso");
  assert.deepEqual(result.entries.map((entry) => entry.name).sort(), ["DOCS", "DOCS/INNER.TXT", "README.TXT"]);
  const readme = result.entries.find((entry) => entry.name === "README.TXT");
  assert.equal(readme.originalSize, 5);
  assert.equal(readme.safe, true);
});

test("archive workspace caps entry names and honors aborts", async () => {
  const store = fakeStore();
  const workspace = createArchiveWorkspace({ getEntry: (id) => store.entries.get(id) || null });
  const longPath = "docs/" + "résumé-".repeat(200) + "notes.txt"; // > 1024 chars
  const archive = new Blob([tarFixture(
    tarRecord("ExtendedHead", paxRecord("path", longPath), { type: "x" }),
    tarRecord("fallback.txt", "data"),
  )]);
  const id = store.add("long.tar", archive);
  const result = await workspace.listArchive(id);
  assert.equal(result.ok, true);
  assert.equal(result.entries[0].name.length, 1024);
  assert.equal(result.entries[0].nameTruncated, true);

  const controller = new AbortController();
  controller.abort();
  const canceled = await workspace.listArchive(id, { signal: controller.signal });
  assert.equal(canceled.ok, false);
  assert.equal(canceled.canceled, true);
});

test("archive workspace rejects non-archives and stale IDs", async () => {
  const store = fakeStore();
  const workspace = createArchiveWorkspace({ getEntry: (id) => store.entries.get(id) || null });
  assert.equal((await workspace.listArchive("nope")).ok, false);
  const id = store.add("a.txt", new Blob(["plain text"]));
  const notArchive = await workspace.listArchive(id);
  assert.equal(notArchive.ok, false);
  assert.match(notArchive.error, /Not a supported archive/);
});

test("sanitizeEmbeddedMetadata withholds GPS unless opted in and never returns cover bytes", () => {
  const result = {
    fields: [
      ["Make", "Docbench"],
      ["GPS coordinates", "52.23, 21.01"],
      ["Model", "X-100"],
    ],
    location: true,
    cover: new Blob([new Uint8Array(8)]),
    truncated: false,
  };
  const withoutGps = sanitizeEmbeddedMetadata(result, { includeGps: false });
  assert.equal(withoutGps.ok, true);
  assert.deepEqual(withoutGps.fields.map(([label]) => label), ["Make", "Model"]);
  assert.equal(withoutGps.withheldSensitive, 1);
  assert.equal(withoutGps.location, undefined);
  assert.equal(withoutGps.hasCover, true);
  assert.equal("cover" in withoutGps, false);

  const withGps = sanitizeEmbeddedMetadata(result, { includeGps: true });
  assert.equal(withGps.fields.length, 3);
  assert.equal(withGps.location, true);
  assert.equal(withGps.withheldSensitive, 0);

  const long = sanitizeEmbeddedMetadata({ fields: [["L", "v".repeat(5000)], ...Array.from({ length: 100 }, (_, i) => [`f${i}`, "x"])] });
  assert.equal(long.fields[0][1].length, 256);
  assert.equal(long.fields.length, 64);
  assert.equal(long.truncated, true);
  assert.equal(sanitizeEmbeddedMetadata(null).ok, false);
});
