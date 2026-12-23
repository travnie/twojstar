import assert from "node:assert/strict";
import { test } from "node:test";
import { audioIntegrityFields } from "../public/audio-integrity.mjs";

// Independent bitwise RFC 3533 reference, not the production lookup table.
function page(seq, serial = 1, flags = 0, payload = new Uint8Array([0x42])) {
  const segments = Math.floor(payload.length / 255) + 1;
  const b = new Uint8Array(27 + segments + payload.length);
  const v = new DataView(b.buffer);
  b.set(new TextEncoder().encode("OggS"));
  v.setUint8(5, flags);
  v.setUint32(14, serial, true);
  v.setUint32(18, seq, true);
  v.setUint8(26, segments);
  for (let i = 0; i < segments; i++) v.setUint8(27 + i, Math.min(255, payload.length - i * 255));
  b.set(payload, 27 + segments);
  let crc = 0;
  for (const byte of b) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc & 0x80000000 ? 0x04c11db7 : 0);
  }
  v.setUint32(22, crc >>> 0, true);
  return b;
}

function wave(dataSize = 4, extra = [], { align = 2, actualSize = dataSize } = {}) {
  const b = new Uint8Array(44 + actualSize + actualSize % 2 + extra.length);
  const v = new DataView(b.buffer);
  const write = (offset, text) => b.set(new TextEncoder().encode(text), offset);
  write(0, "RIFF");
  v.setUint32(4, 36 + dataSize + dataSize % 2, true);
  write(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true);
  v.setUint16(32, align, true);
  v.setUint16(34, 16, true);
  write(36, "data");
  v.setUint32(40, dataSize, true);
  b.set(extra, b.length - extra.length);
  return b;
}

const ogg = async (...parts) => Object.fromEntries(await audioIntegrityFields(new Blob(parts), "OggS"));
const wav = async bytes => Object.fromEntries(await audioIntegrityFields(new Blob([bytes]), "RIFF....WAVE"));

test("Ogg verifies CRC, independent interleaved streams and final flags", async () => {
  const result = await ogg(page(0, 1, 2), page(0, 2, 2), page(1, 1, 4), page(1, 2, 4));
  assert.match(result["Ogg scan"], /4 complete pages.*end reached/);
  assert.match(result["Ogg page CRC"], /^0 CRC mismatches/);
  assert.match(result["Ogg sequence"], /^0 sequence discontinuities/);
  assert.equal(result["Ogg end warning"], undefined);
});

test("Ogg detects corruption, missing pages and missing EOS; not mistaken for repair", async () => {
  const damaged = page(1);
  damaged[28] ^= 0x80;
  const corrupt = await ogg(page(0, 1, 2), damaged, page(2, 1, 4));
  assert.match(corrupt["Ogg page CRC"], /^1 CRC mismatch.*byte 29/);
  assert.match(corrupt["Ogg sequence"], /^0 sequence discontinuities/);
  const gap = await ogg(page(0, 1, 2), page(7));
  assert.match(gap["Ogg sequence"], /^1 sequence discontinuity/);
  assert.match(gap["Ogg end warning"], /without final EOS/);
});

test("Ogg reports truncation, junk at page boundary and bounded prefix", async () => {
  assert.match((await ogg(page(0), page(1).slice(0, -1)))["Ogg boundary warning"], /Truncated page payload/);
  assert.match((await ogg(page(0), new Uint8Array(28)))["Ogg boundary warning"], /Unexpected bytes/);
  const prefix = await ogg(...Array.from({ length: 257 }, (_, i) => page(i)));
  assert.match(prefix["Ogg scan"], /256 complete pages.*prefix/);
  assert.equal(prefix["Ogg end warning"], undefined);
});

test("Ogg byte cap never reports an incomplete sampled page as truncated", async () => {
  const payload = new Uint8Array(40_000);
  const bytes = Array.from({ length: 60 }, (_, i) => page(i, 1, 0, payload));
  const result = await ogg(...bytes);
  assert.match(result["Ogg scan"], /prefix \(limit\)/);
  assert.equal(result["Ogg boundary warning"], undefined);
  assert.equal(result["Ogg end warning"], undefined);
});

test("WAVE verifies headers, odd padding and PCM frame alignment", async () => {
  const valid = await wav(wave());
  assert.equal(valid["WAVE bounds"], "RIFF size matches file");
  assert.match(valid["WAVE scan"], /2 top-level chunks.*headers only/);
  assert.equal(valid["WAVE sample alignment"], "Declared data size is frame-aligned");
  assert.match((await wav(wave(3)))["WAVE sample alignment"], /^1 byte outside/);
  assert.match((await wav(wave(4, [], { align: 1 })))["WAVE boundary warning"], /block alignment/);
});

test("WAVE extensible PCM subformat checks frame alignment", async () => {
  const ordinary = wave(3);
  const extended = new Uint8Array(ordinary.length + 24);
  extended.set(ordinary.subarray(0, 36));
  extended.set(ordinary.subarray(36), 60);
  const view = new DataView(extended.buffer);
  view.setUint32(4, extended.length - 8, true);
  view.setUint32(16, 40, true);
  view.setUint16(20, 0xfffe, true);
  view.setUint16(36, 22, true);
  view.setUint16(38, 16, true);
  extended.set([1, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113], 44);
  assert.match((await wav(extended))["WAVE sample alignment"], /^1 byte outside/);
  extended[44] = 77;
  assert.equal((await wav(extended))["WAVE sample alignment"], undefined);
});

test("WAVE reports truncation and extra bytes without guessing their contents", async () => {
  const truncated = await wav(wave(4, [], { actualSize: 2 }));
  assert.match(truncated["WAVE bounds"], /2 bytes beyond EOF/);
  assert.match(truncated["WAVE boundary warning"], /extends beyond/);
  const extra = await wav(wave(4, [0, 1, 2]));
  assert.equal(extra["WAVE bounds"], "3 bytes outside declared RIFF");
  assert.equal(extra["WAVE boundary warning"], undefined);
});

test("other signatures are not diagnosed as Ogg or RIFF", async () => {
  assert.deepEqual(await audioIntegrityFields(new Blob(), "RF64....WAVE"), []);
});
