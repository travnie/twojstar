import assert from "node:assert/strict";
import { test } from "node:test";
import { zipSync, strToU8 } from "fflate";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { readZipIndex, ZIP_INDEX_LIMITS } from "../public/zip-index.mjs";

function archive(files, options = {}) {
  return new Blob([zipSync(files, options)]);
}

test("ZIP index lists stored paths and compressed sizes without inflating", async () => {
  const file = archive({
    "notes.txt": strToU8("hello"),
    "sub/inside.json": strToU8('{"ok":true}'),
  });
  const result = await readZipIndex(file);
  assert.equal(result.count, 2);
  assert.equal(result.entries[0].name, "notes.txt");
  assert.equal(result.entries[1].name, "sub/inside.json");
  assert.equal(result.entries[1].safe, true);
  assert.equal(result.entries[0].originalSize, 5);
  assert.ok(result.entries[0].compressedSize > 0);
  assert.equal(result.entries[0].method, 8);
  assert.equal(result.entries[0].localHeaderOffset, 0);
  assert.equal(result.entries[0].nameBytesLength, 9);
  assert.ok(Number.isInteger(result.entries[0].crc32));
  assert.equal(result.entries[0].symlink, false);
  assert.ok(result.directoryOffset < file.size);
  assert.ok(result.indexedBytes < file.size * 2);
});

test("ZIP index marks path traversal as unsafe", async () => {
  const result = await readZipIndex(archive({
    "../private.txt": strToU8("no"),
    "C:\\temp\\drive.txt": strToU8("no"),
    "regular/ok.txt": strToU8("yes"),
  }));
  assert.deepEqual(result.entries.map((entry) => entry.safe), [false, false, true]);
});

test("ZIP rejects missing end record and malformed offsets", async () => {
  await assert.rejects(readZipIndex(new Blob([strToU8("not an archive")])), /ZIP index unavailable/u);
  const bytes = zipSync({ "a.txt": strToU8("a") });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(bytes.byteLength - 22 + 16, 0xfffffffe, true);
  await assert.rejects(readZipIndex(new Blob([bytes])), /invalid central directory offset/u);
});

test("ZIP64 marker requires a matching locator", async () => {
  const bytes = zipSync({ "a.txt": strToU8("a") });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint16(bytes.byteLength - 22 + 8, 0xffff, true);
  view.setUint16(bytes.byteLength - 22 + 10, 0xffff, true);
  await assert.rejects(readZipIndex(new Blob([bytes])), /ZIP64 locator missing/u);
});

test("ZIP64 locator bytes do not override a complete classic index", async () => {
  const bytes = zipSync({ "a.txt": strToU8("a") });
  const signature = Uint8Array.of(0x50, 0x4b, 6, 7, ...new Uint8Array(16));
  const blob = new Blob([bytes.subarray(0, -22), signature, bytes.subarray(-22)]);
  const index = await readZipIndex(blob);
  assert.equal(index.zip64, false);
  assert.equal(index.entries[0].name, "a.txt");
});

test("ZIP rejects a recognized ZIP64 end record that disagrees with the classic footer", async () => {
  const writer = new ZipWriter(new BlobWriter(), { zip64: true, useWebWorkers: false });
  await writer.add("a.txt", new TextReader("a"));
  await writer.add("b.txt", new TextReader("b"));
  const archive = await writer.close();
  const { directoryOffset } = await readZipIndex(archive);
  const bytes = new Uint8Array(await archive.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const firstRecordLength = 46 + view.getUint16(directoryOffset + 28, true)
    + view.getUint16(directoryOffset + 30, true) + view.getUint16(directoryOffset + 32, true);
  const eocd = bytes.length - 22;
  view.setUint32(eocd + 4, 0, true);
  view.setUint16(eocd + 8, 1, true);
  view.setUint16(eocd + 10, 1, true);
  view.setUint32(eocd + 12, firstRecordLength, true);
  view.setUint32(eocd + 16, directoryOffset, true);
  await assert.rejects(readZipIndex(new Blob([bytes])), /ZIP64 end records disagree/u);
});

test("ZIP tail reads stay bounded", async () => {
  const bytes = zipSync({ "a.txt": strToU8("a") });
  const lengths = [];
  const large = {
    size: 2 ** 33,
    slice(start, end = this.size) {
      lengths.push(end - start);
      return new Blob([bytes]);
    },
  };
  await assert.rejects(readZipIndex(large), /ZIP index unavailable/u);
  assert.ok(lengths[0] <= ZIP_INDEX_LIMITS.maxTailBytes);
  assert.ok(lengths[1] <= ZIP_INDEX_LIMITS.maxDirectoryBytes);
});

test("ZIP index flags Unix symbolic-link metadata", async () => {
  const bytes = zipSync({ "link.txt": strToU8("not a symlink") });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = -1;
  for (let i = 0; i + 46 <= bytes.length; i += 1) {
    if (view.getUint32(i, true) === 0x02014b50) { offset = i; break; }
  }
  assert.ok(offset >= 0);
  view.setUint16(offset + 4, (3 << 8) | 20, true);
  view.setUint32(offset + 38, 0xa1ff0000, true);
  const indexed = await readZipIndex(new Blob([bytes]));
  assert.equal(indexed.entries[0].symlink, true);
  assert.equal(indexed.entries[0].unixMode & 0xf000, 0xa000);
});

test("ZIP decodes legacy CP437 filenames", async () => {
  const bytes = zipSync({ "cafe.txt": strToU8("hello") });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let central = -1;
  for (let index = 0; index + 46 <= bytes.length; index += 1) {
    if (view.getUint32(index, true) === 0x02014b50) {
      central = index;
      break;
    }
  }
  assert.ok(central >= 0);
  view.setUint16(central + 8, view.getUint16(central + 8, true) & ~0x800, true);
  bytes[central + 46 + 3] = 0x82;
  const result = await readZipIndex(new Blob([bytes]));
  assert.equal(result.entries[0].name, "café.txt");
});
