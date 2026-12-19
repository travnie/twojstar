import assert from "node:assert/strict";
import { test } from "node:test";
import { readIsoIndex, ISO_INDEX_LIMITS } from "../public/iso-index.mjs";
import { createZipTree } from "../public/zip-tree.mjs";
import { isoDirectory, isoDirectoryRecord, isoFixture, isoText } from "./iso-fixture.mjs";

const SECTOR = 2048;

function basicFixture(mutate = null) {
  return isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: "DOCS" }),
      isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" }),
      isoDirectoryRecord({ extent: 23, size: 4, flags: 0x80, name: "PART.BIN;1" }),
      isoDirectoryRecord({ extent: 25, size: 2, name: "DUP.TXT;1" }),
      isoDirectoryRecord({ extent: 26, size: 2, name: "DUP.TXT;1" }),
    ],
    files: new Map([
      [21, isoDirectory(
        isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: [0] }),
        isoDirectoryRecord({ extent: 20, size: SECTOR, flags: 0x02, name: [1] }),
        isoDirectoryRecord({ extent: 24, size: 3, name: "INNER.TXT;1" }),
      )],
      [22, isoText("hello")],
      [24, isoText("abc")],
      [25, isoText("d1")],
      [26, isoText("d2")],
    ]),
    mutate,
  });
}

test("ISO index lists directories and files with stripped version suffixes", async () => {
  const blob = new Blob([basicFixture()]);
  const { entries, volumeId } = await readIsoIndex(blob);
  assert.equal(volumeId, "TESTVOL");
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  assert.deepEqual([...byName.keys()].sort(), ["DOCS", "DOCS/INNER.TXT", "DUP.TXT", "PART.BIN", "README.TXT"]);
  assert.equal(byName.get("DOCS").directory, true);
  assert.equal(byName.get("DOCS").safe, true);
  const readme = byName.get("README.TXT");
  assert.equal(readme.originalSize, 5);
  assert.equal(readme.start, 22 * SECTOR);
  assert.equal(readme.safe, true);
  assert.equal(byName.get("DOCS/INNER.TXT").start, 24 * SECTOR);
  // Multi-extent payloads cannot be addressed by one slice.
  assert.equal(byName.get("PART.BIN").safe, false);
  // NFC-lowercase duplicates are both hidden.
  assert.equal(byName.get("DUP.TXT").safe, false);
  assert.equal(entries.filter((entry) => entry.name === "DUP.TXT").every((entry) => !entry.safe), true);
});

test("ISO entries slice the exact payload bytes", async () => {
  const blob = new Blob([basicFixture()]);
  const { entries } = await readIsoIndex(blob);
  const readme = entries.find((entry) => entry.name === "README.TXT");
  const payload = await blob.slice(readme.start, readme.start + readme.originalSize).text();
  assert.equal(payload, "hello");
  const inner = entries.find((entry) => entry.name === "DOCS/INNER.TXT");
  assert.equal(await blob.slice(inner.start, inner.start + inner.originalSize).text(), "abc");
});

test("extended attribute blocks shift the file section start", async () => {
  const image = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 22, size: 5, extAttrLength: 1, name: "ATTR.TXT;1" }),
    ],
    files: new Map([
      [22, isoText("ATTRBLOCK")],
      [23, isoText("hello")],
    ]),
  });
  const { entries } = await readIsoIndex(new Blob([image]));
  const entry = entries.find((item) => item.name === "ATTR.TXT");
  assert.equal(entry.start, 23 * SECTOR);
  const blob = new Blob([image]);
  assert.equal(await blob.slice(entry.start, entry.start + entry.originalSize).text(), "hello");
});

test("ISO index feeds the shared archive tree", async () => {
  const { entries } = await readIsoIndex(new Blob([basicFixture()]));
  const tree = createZipTree(entries);
  const root = tree.list("");
  assert.deepEqual(root.folders.map((folder) => folder.name), ["DOCS"]);
  assert.deepEqual(root.files.map((file) => file.name), ["README.TXT"]);
  assert.equal(tree.skipped, 3); // PART.BIN + both DUP.TXT copies
  const docs = tree.list("DOCS");
  assert.deepEqual(docs.files.map((file) => file.name), ["INNER.TXT"]);
});

test("ISO indexing reads only bounded slices", async () => {
  const blob = new Blob([basicFixture()]);
  const reads = [];
  const originalSlice = blob.slice.bind(blob);
  blob.slice = (start, end) => {
    reads.push([start, end]);
    return originalSlice(start, end);
  };
  await readIsoIndex(blob);
  assert.deepEqual(reads[0], [16 * SECTOR, 16 * SECTOR + ISO_INDEX_LIMITS.descriptorSectors * SECTOR]);
  for (const [start, end] of reads) {
    assert.ok(start >= 0 && end <= blob.size && end - start <= SECTOR * ISO_INDEX_LIMITS.descriptorSectors);
  }
  assert.ok(reads.some(([start]) => start === 20 * SECTOR), "root directory read");
  assert.ok(reads.some(([start]) => start === 21 * SECTOR), "nested directory read");
});

test("ISO index rejects damaged descriptors", async () => {
  await assert.rejects(() => readIsoIndex(new Blob([new Uint8Array(100)])), /too small/);
  await assert.rejects(
    () => readIsoIndex(new Blob([isoFixture({ mutate: (image) => image.fill(0, 16 * SECTOR, 17 * SECTOR) })])),
    /primary volume descriptor missing/,
  );
  await assert.rejects(
    () => readIsoIndex(new Blob([isoFixture({
      mutate: (image) => new DataView(image.buffer).setUint32(16 * SECTOR + 156 + 6, 999, false),
    })])),
    /conflicting both-endian extent/,
  );
  await assert.rejects(
    () => readIsoIndex(new Blob([isoFixture({
      mutate: (image) => new DataView(image.buffer).setUint16(16 * SECTOR + 128, 512, true),
    })])),
    /conflicting both-endian block size|unsupported logical block size/,
  );
  await assert.rejects(
    () => readIsoIndex(new Blob([isoFixture({
      mutate: (image) => {
        const view = new DataView(image.buffer);
        view.setUint32(16 * SECTOR + 80, 1000, true);
        view.setUint32(16 * SECTOR + 84, 1000, false);
      },
    })])),
    /volume space extends beyond the image/,
  );
});

test("ISO index enforces directory and extent limits", async () => {
  await assert.rejects(
    () => readIsoIndex(new Blob([isoFixture({
      rootRecords: [isoDirectoryRecord({ extent: 21, size: 3 * 1024 * 1024, flags: 0x02, name: "BIG" })],
    })])),
    /directory data limit exceeded|directory extends beyond the image/,
  );
  await assert.rejects(
    () => readIsoIndex(new Blob([isoFixture({
      rootRecords: [isoDirectoryRecord({ extent: 100, size: 10, name: "FAR.BIN;1" })],
    })])),
    /file extent extends beyond the image/,
  );
});

test("ISO indexing honors cancellation", async () => {
  await assert.rejects(
    () => readIsoIndex(new Blob([basicFixture()]), () => false),
    (error) => error?.name === "AbortError",
  );
});

test("ISO index rejects records that belong to another volume", async () => {
  // Multi-volume sets address extents by volume sequence number; a record
  // targeting another disc must not slice bytes from this image.
  const image = isoFixture({
    rootRecords: [isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" })],
    files: new Map([[22, isoText("hello")]]),
    mutate: (bytes) => {
      // First root record follows the . and .. records (34 bytes each).
      const view = new DataView(bytes.buffer, bytes.byteOffset + 20 * 2048 + 68 + 28, 4);
      view.setUint16(0, 2, true);
      view.setUint16(2, 2, false);
    },
  });
  await assert.rejects(() => readIsoIndex(new Blob([image])), /another volume/u);
});

test("ISO index normalizes the empty-extension separator in filenames", async () => {
  // Extensionless files are encoded as "README.;1"; the trailing dot must not
  // hide them behind the path-safety trailing-period rule.
  const blob = new Blob([isoFixture({
    rootRecords: [isoDirectoryRecord({ extent: 22, size: 5, name: "README.;1" })],
    files: new Map([[22, isoText("hello")]]),
  })]);
  const { entries } = await readIsoIndex(blob);
  const readme = entries.find((entry) => entry.name === "README");
  assert.ok(readme, "extensionless file listed under its normalized name");
  assert.equal(readme.safe, true);
  assert.equal(await blob.slice(readme.start, readme.start + readme.originalSize).text(), "hello");
});

test("ISO index lists children of unsafe-named directories as hidden", async () => {
  // The strict engine recurses into every directory so its entry set matches
  // the library parser; children inherit safe=false through their full path.
  const blob = new Blob([isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: "CON" }),
    ],
    files: new Map([
      [21, isoDirectory(
        isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: [0] }),
        isoDirectoryRecord({ extent: 20, size: SECTOR, flags: 0x02, name: [1] }),
        isoDirectoryRecord({ extent: 22, size: 5, name: "INNER.TXT;1" }),
      )],
      [22, isoText("hello")],
    ]),
  })]);
  const { entries } = await readIsoIndex(blob);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  assert.equal(byName.get("CON").safe, false);
  assert.equal(byName.get("CON/INNER.TXT").safe, false);
  assert.equal(byName.get("CON/INNER.TXT").originalSize, 5);
});
