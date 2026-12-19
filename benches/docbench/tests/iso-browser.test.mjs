import assert from "node:assert/strict";
import { test } from "node:test";
import { readIsoIndex } from "../public/iso-browser.mjs";
import { isoDirectory, isoDirectoryRecord, isoFixture, isoText, rawFixture, RAW_SECTOR } from "./iso-fixture.mjs";

const SECTOR = 2048;

// Clean cooked image: no multi-extent, extended-attribute or duplicate records,
// so the strict gate and the library agree.
function cleanFixture(mutate = null) {
  return isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: "DOCS" }),
      isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" }),
    ],
    files: new Map([
      [21, isoDirectory(
        isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: [0] }),
        isoDirectoryRecord({ extent: 20, size: SECTOR, flags: 0x02, name: [1] }),
        isoDirectoryRecord({ extent: 23, size: 3, name: "INNER.TXT;1" }),
      )],
      [22, isoText("hello")],
      [23, isoText("abc")],
    ]),
    mutate,
  });
}

test("cooked image: library and strict engine agree on entries", async () => {
  const blob = new Blob([cleanFixture()]);
  const { entries, volumeId } = await readIsoIndex(blob);
  assert.equal(volumeId, "TESTVOL");
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  assert.deepEqual([...byName.keys()].sort(), ["DOCS", "DOCS/INNER.TXT", "README.TXT"]);
  assert.equal(byName.get("DOCS").directory, true);
  assert.equal(byName.get("DOCS").safe, true);
  assert.equal(byName.get("DOCS").originalSize, 0);
  const readme = byName.get("README.TXT");
  assert.equal(readme.start, 22 * SECTOR);
  assert.equal(readme.originalSize, 5);
  assert.equal(readme.safe, true);
  assert.equal(byName.get("DOCS/INNER.TXT").start, 23 * SECTOR);
  // Payloads slice at the mapped absolute offsets.
  assert.equal(await blob.slice(readme.start, readme.start + readme.originalSize).text(), "hello");
  const inner = byName.get("DOCS/INNER.TXT");
  assert.equal(await blob.slice(inner.start, inner.start + inner.originalSize).text(), "abc");
});

test("cooked image with conflicting both-endian field is rejected by the gate", async () => {
  const image = cleanFixture((bytes) => {
    bytes[16 * SECTOR + 84] ^= 0xff; // big-endian half of volume space size
  });
  await assert.rejects(readIsoIndex(new Blob([image])), /conflicting both-endian/u);
});

test("multi-extent file disagrees between parsers and fails closed", async () => {
  const image = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 23, size: 4, flags: 0x80, name: "PART.BIN;1" }),
    ],
    files: new Map([[23, isoText("part")]]),
  });
  await assert.rejects(readIsoIndex(new Blob([image])), /inconsistent structure between parsers/u);
});

test("extended-attribute record shifts the payload and fails closed", async () => {
  const image = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 22, size: 5, extAttrLength: 1, name: "ATTR.TXT;1" }),
    ],
    files: new Map([[23, isoText("hello")]]),
  });
  await assert.rejects(readIsoIndex(new Blob([image])), /inconsistent structure between parsers/u);
});

test("image without a primary volume descriptor is rejected", async () => {
  const image = cleanFixture((bytes) => {
    bytes[16 * SECTOR] = 5; // not a primary volume descriptor
  });
  await assert.rejects(readIsoIndex(new Blob([image])), /primary volume descriptor missing/u);
});

test("NFC-lowercase duplicate names are hidden, not rejected", async () => {
  const image = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 25, size: 2, name: "DUP.TXT;1" }),
      isoDirectoryRecord({ extent: 26, size: 2, name: "DUP.TXT;1" }),
    ],
    files: new Map([
      [25, isoText("d1")],
      [26, isoText("d2")],
    ]),
  });
  const { entries } = await readIsoIndex(new Blob([image]));
  const dups = entries.filter((entry) => entry.name === "DUP.TXT");
  assert.equal(dups.length, 2);
  assert.equal(dups.every((entry) => !entry.safe), true);
});

test("raw 2352 image lists entries at sector user-data offsets", async () => {
  const blob = new Blob([rawFixture(cleanFixture())]);
  const { entries, volumeId } = await readIsoIndex(blob);
  assert.equal(volumeId, "TESTVOL");
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  assert.deepEqual([...byName.keys()].sort(), ["DOCS", "DOCS/INNER.TXT", "README.TXT"]);
  const readme = byName.get("README.TXT");
  assert.equal(readme.start, 22 * RAW_SECTOR + 16);
  assert.equal(readme.originalSize, 5);
  assert.equal(readme.safe, true);
  assert.equal(await blob.slice(readme.start, readme.start + readme.originalSize).text(), "hello");
  const inner = byName.get("DOCS/INNER.TXT");
  assert.equal(inner.start, 23 * RAW_SECTOR + 16);
  assert.equal(await blob.slice(inner.start, inner.start + inner.originalSize).text(), "abc");
});

test("raw multi-sector payload is not one slice and stays hidden", async () => {
  const cooked = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 24, size: 3000, name: "BIG.BIN;1" }),
    ],
    files: new Map([
      [24, new Uint8Array(SECTOR).fill(0x41)],
      [25, new Uint8Array(SECTOR).fill(0x42)],
    ]),
  });
  const { entries } = await readIsoIndex(new Blob([rawFixture(cooked)]));
  const big = entries.find((entry) => entry.name === "BIG.BIN");
  assert.equal(big.safe, false);
  assert.equal(big.originalSize, 3000);
});

test("raw payloads beyond the image stay hidden instead of rejecting", async () => {
  const cooked = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" }),
      isoDirectoryRecord({ extent: 63, size: 4096, name: "TAIL.BIN;1" }),
      isoDirectoryRecord({ extent: 70, size: 5, name: "FAR.TXT;1" }),
    ],
    files: new Map([[22, isoText("hello")]]),
  });
  const blob = new Blob([rawFixture(cooked)]);
  const { entries } = await readIsoIndex(blob);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  // Multi-sector payload past the last sector: hidden, never sliced.
  assert.equal(byName.get("TAIL.BIN").safe, false);
  // Record pointing outside the image entirely: header unreadable, hidden.
  assert.equal(byName.get("FAR.TXT").safe, false);
  // Ordinary entries still list and slice.
  const readme = byName.get("README.TXT");
  assert.equal(readme.safe, true);
  assert.equal(await blob.slice(readme.start, readme.start + readme.originalSize).text(), "hello");
});

test("raw single-sector payload overrunning a partial last sector is rejected", async () => {
  const cooked = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 63, size: 2048, name: "TAIL.BIN;1" }),
    ],
    files: new Map([[63, new Uint8Array(2048).fill(0x54)]]),
  });
  const raw = rawFixture(cooked);
  // Truncate mid last sector: sync header readable, payload cut short.
  const blob = new Blob([raw.subarray(0, raw.length - 2000)]);
  await assert.rejects(readIsoIndex(blob), /file extent extends beyond the image/u);
});

test("cancellation aborts indexing", async () => {
  const blob = new Blob([cleanFixture()]);
  await assert.rejects(readIsoIndex(blob, () => false), (error) => error.name === "AbortError");
});

test("parse byte budget bounds library reads on raw images", async () => {
  // Root directory claims 2048 sectors; the budget stops the read before it
  // happens. Raw path: no strict gate, so the wrapper is the only bound.
  const cooked = isoFixture({
    sectors: 2100,
    mutate: (bytes) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset + 16 * SECTOR + 156, 34);
      view.setUint32(10, 2048 * SECTOR, true);
      view.setUint32(14, 2048 * SECTOR, false);
    },
  });
  await assert.rejects(readIsoIndex(new Blob([rawFixture(cooked)])), /parse byte budget exceeded/u);
});

test("cooked image with a record from another volume is rejected by the gate", async () => {
  const image = isoFixture({
    rootRecords: [isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" })],
    files: new Map([[22, isoText("hello")]]),
    mutate: (bytes) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset + 20 * SECTOR + 68 + 28, 4);
      view.setUint16(0, 2, true);
      view.setUint16(2, 2, false);
    },
  });
  await assert.rejects(readIsoIndex(new Blob([image])), /another volume/u);
});

test("raw image declaring a multi-volume set is rejected", async () => {
  const cooked = isoFixture({
    mutate: (bytes) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset + 16 * SECTOR + 120, 4);
      view.setUint16(0, 2, true);
      view.setUint16(2, 2, false);
    },
  });
  await assert.rejects(readIsoIndex(new Blob([rawFixture(cooked)])), /multi-volume raw images/u);
});

test("cooked image with an unsafe-named directory opens with the subtree hidden", async () => {
  // Both parsers must list the same entries: the strict engine recurses into
  // unsafe-named directories (children inherit safe=false) exactly like the
  // library parser, so the cross-check agrees instead of rejecting the image.
  const blob = new Blob([isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: "CON" }),
      isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" }),
    ],
    files: new Map([
      [21, isoDirectory(
        isoDirectoryRecord({ extent: 21, size: SECTOR, flags: 0x02, name: [0] }),
        isoDirectoryRecord({ extent: 20, size: SECTOR, flags: 0x02, name: [1] }),
        isoDirectoryRecord({ extent: 23, size: 3, name: "INNER.TXT;1" }),
      )],
      [22, isoText("hello")],
      [23, isoText("abc")],
    ]),
  })]);
  const { entries } = await readIsoIndex(blob);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  assert.equal(byName.get("CON").safe, false);
  assert.equal(byName.get("CON/INNER.TXT").safe, false);
  assert.equal(byName.get("README.TXT").safe, true);
});

test("extensionless names encoded with a trailing dot stay visible", async () => {
  // ISO writers emit "README.;1" for extensionless files; both parsers must
  // normalize the empty-extension separator to the same name.
  const image = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 22, size: 5, name: "README.;1" }),
    ],
    files: new Map([[22, isoText("hello")]]),
  });
  const { entries } = await readIsoIndex(new Blob([image]));
  const readme = entries.find((entry) => entry.name === "README");
  assert.ok(readme, "extensionless file listed under its normalized name");
  assert.equal(readme.safe, true);
  assert.equal(readme.start, 22 * SECTOR);
});

test("library failure on a cooked image falls back to the strict engine", async () => {
  // Trailing partial sector: the strict engine reads bytes, the library
  // counts whole sectors and refuses the directory at sector 64.
  const image = isoFixture({
    rootRecords: [
      isoDirectoryRecord({ extent: 64, size: 100, flags: 0x02, name: "TAILDIR" }),
    ],
    sectors: 64,
  });
  const tail = new Uint8Array(100);
  tail.set(isoDirectoryRecord({ extent: 22, size: 5, name: "TAIL.TXT;1" }), 0);
  const { entries, volumeId } = await readIsoIndex(new Blob([image, tail]));
  assert.equal(volumeId, "TESTVOL");
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  assert.deepEqual([...byName.keys()].sort(), ["TAILDIR", "TAILDIR/TAIL.TXT"]);
  assert.equal(byName.get("TAILDIR/TAIL.TXT").start, 22 * SECTOR);
  assert.equal(byName.get("TAILDIR/TAIL.TXT").safe, true);
});
