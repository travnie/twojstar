import assert from "node:assert/strict";
import { test } from "node:test";
import { audioIntegrityFields } from "../public/audio-integrity.mjs";
import { inspectMp4Integrity } from "../public/mp4-integrity.mjs";
import { aacMp4Fixtures } from "./aac-mp4-fixture.mjs";
import { videoFixtures } from "./video-fixture.mjs";

const fixture = name => Buffer.from(aacMp4Fixtures.find(item => item.name === name).data, "base64");
const inspect = async (...parts) => {
  const blob = new Blob(parts);
  const marker = new TextDecoder("ascii").decode(await blob.slice(0, 12).arrayBuffer());
  return Object.fromEntries(await audioIntegrityFields(blob, marker));
};

test("FFmpeg ADTS AAC, M4A and video MP4 structures", async () => {
  const raw = await inspect(fixture("adts.aac"));
  assert.match(raw["ADTS frame scan"], /7 header-sized frames.*end reached/);
  assert.match(raw["ADTS payload check"], /7 declared raw data blocks · 0 CRC-marked/);
  const m4a = await inspect(fixture("aac.m4a"));
  assert.match(m4a["MP4 box scan"], /box walk complete/);
  assert.equal(m4a["MP4 track 1 tables"], "7 declared samples · 1 chunks · table counts agree; nonempty chunk ranges within mdat");
  for (const { name, data } of videoFixtures.filter(f => f.name.endsWith(".mp4"))) {
    const result = await inspect(Buffer.from(data, "base64"));
    assert.match(result["MP4 track 1 tables"], /table counts agree; nonempty chunk ranges within mdat/, name);
    assert.equal(result["MP4 track 1 warning"], undefined, name);
  }
  const frag = await inspect(fixture("frag.mp4"));
  assert.match(frag["MP4 sample table scan"], /fragment samples not checked/);
  assert.match(frag["MP4 track 1 tables"], /0 declared samples.*fragment samples not checked/);
});

test("ADTS boundaries, configuration changes, CRC presence and capped coverage", async () => {
  const raw = fixture("adts.aac");
  const frameSize = (raw[3] & 3) * 2048 + raw[4] * 8 + (raw[5] >> 5);
  const damaged = Buffer.from(raw);
  damaged[frameSize] = 0;
  assert.match((await inspect(damaged))["ADTS boundary warning"], new RegExp(`expected byte ${frameSize}`));
  assert.match((await inspect(raw.subarray(0, -1)))["ADTS boundary warning"], /exceeds EOF by 1/);
  damaged.set(raw);
  damaged[frameSize + 2] ^= 4;
  assert.match((await inspect(damaged))["ADTS boundary warning"], /configuration changes/);
  damaged.set(raw);
  damaged[frameSize + 2] |= 0x3c;
  assert.match((await inspect(damaged))["ADTS boundary warning"], /Invalid ADTS sample rate/);
  const protectedFrame = Uint8Array.from([255, 240, 0x50, 0x80, 2, 0x1f, 0xfc, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  protectedFrame[6] |= 1; // 2 raw data blocks; synthetic header, no payload claim
  const crc = await inspect(protectedFrame);
  assert.match(crc["ADTS payload check"], /2 declared raw data blocks · 1 CRC-marked/);
  const short = protectedFrame.slice(0, 9);
  short[4] = 1; short[5] = 0x3f;
  assert.match((await inspect(short))["ADTS boundary warning"], /Invalid ADTS.*frame length/);
  const prefix = await inspect(...Array.from({ length: 257 }, () => raw.subarray(0, frameSize)));
  assert.match(prefix["ADTS frame scan"], /256 header-sized frames.*prefix/);
  assert.equal(prefix["ADTS boundary warning"], undefined);
});

test("MP4 malformed box and table extents, timing and mapping disagreements", async () => {
  const raw = fixture("aac.m4a");
  for (const [type, relative, value, message] of [
    ["stsz", 12, 0xffffffff, /stsz.*declared entries exceed box/],
    ["stco", 8, 0xffffffff, /stco.*declared entries exceed box/],
    ["stsd", 8, 0xffffffff, /stsd.*declared entries exceed box/],
    ["dref", 8, 0xffffffff, /dref.*declared entries exceed box/],
    ["stts", 12, 123, /stts.*sample count disagrees/],
    ["stsc", 12, 2, /stsc.*invalid chunk run/],
    ["stsc", 16, 1, /stsc.*mapped sample count disagrees/],
    ["stco", 12, 0, /chunk 1 at byte 0.*outside local mdat/],
  ]) {
    const bad = Buffer.from(raw);
    bad.writeUInt32BE(value, bad.indexOf(type) + relative);
    assert.match((await inspect(bad))["MP4 track 1 warning"], message);
  }
  const nested = Buffer.from(raw);
  nested.writeUInt32BE(0xffffffff, nested.indexOf("stbl") - 4);
  assert.match((await inspect(nested))["MP4 boundary warning"], /stbl.*extent exceeds/);
  assert.match((await inspect(raw.subarray(0, -1)))["MP4 boundary warning"], /mdat.*extent exceeds/);
  const unsupported = Buffer.from(raw);
  unsupported[unsupported.indexOf("stco") + 4] = 2;
  assert.match((await inspect(unsupported))["MP4 track 1 tables"], /incomplete or unsupported/);
  const external = Buffer.from(raw);
  external.writeUInt32BE(0, external.indexOf("url ") + 4);
  external.writeUInt32BE(0xffffffff, external.indexOf("stco") + 12);
  const result = await inspect(external);
  assert.match(result["MP4 track 1 tables"], /data references not proven local/);
  assert.equal(result["MP4 track 1 warning"], undefined);
});

const u32 = (...values) => {
  const buffer = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => buffer.writeUInt32BE(value, i * 4));
  return buffer;
};
const box = (type, ...parts) => {
  const data = Buffer.concat(parts);
  return Buffer.concat([u32(data.length + 8), Buffer.from(type), data]);
};
const full = (type, ...parts) => box(type, u32(0), ...parts);
const ftyp = box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isom"));

function compactMp4({ width = 4, chunkOffset = BigInt(ftyp.length + 8), fixed = false } = {}) {
  const mdat = box("mdat", Buffer.alloc(20));
  const sizeData = width === 4 ? Buffer.from([0x23, 0x40]) : width === 8 ? Buffer.from([2, 3, 4]) : Buffer.from([0, 2, 0, 3, 0, 4]);
  const sizes = fixed ? full("stsz", u32(3, 3)) : full("stz2", u32(width, 3), sizeData);
  const co64 = Buffer.alloc(16);
  co64.writeBigUInt64BE(chunkOffset);
  co64.writeBigUInt64BE(chunkOffset + (fixed ? 6n : 5n), 8);
  const sample = Buffer.alloc(8);
  sample.writeUInt16BE(1, 6);
  const stbl = box("stbl", full("stsd", u32(1), box("mp4a", sample)),
    full("stts", u32(1, 3, 1024)), full("stsc", u32(2, 1, 2, 1, 2, 1, 1)),
    sizes, full("co64", u32(2), co64));
  const dinf = box("dinf", full("dref", u32(1), box("url ", u32(1))));
  const moov = box("moov", box("trak", box("mdia", box("minf", dinf, stbl))));
  return Buffer.concat([ftyp, mdat, moov]);
}

test("MP4 compact 4/8/16-bit sizes, constant sizes, multiple runs and 64-bit offsets", async () => {
  for (const options of [{ width: 4 }, { width: 8 }, { width: 16 }, { fixed: true }]) {
    const result = await inspect(compactMp4(options));
    assert.match(result["MP4 track 1 tables"], /3 declared samples · 2 chunks.*within mdat/);
  }
  const large = await inspect(compactMp4({ chunkOffset: 2n ** 63n }));
  assert.match(large["MP4 track 1 warning"], /9223372036854775808.*outside local mdat/);
  const crossing = await inspect(compactMp4({ chunkOffset: BigInt(ftyp.length + 8 + 18) }));
  assert.match(crossing["MP4 track 1 warning"], /outside local mdat/);
});

test("MP4 extended/zero-sized boxes, header caps and exact boundaries", async () => {
  const ext = Buffer.alloc(16);
  ext.writeUInt32BE(1); ext.write("free", 4); ext.writeBigUInt64BE(16n, 8);
  const zero = Buffer.concat([u32(0), Buffer.from("mdat"), Buffer.alloc(24)]);
  assert.match((await inspect(ftyp, ext, zero))["MP4 box scan"], /3 box headers.*box walk complete/);
  ext.writeBigUInt64BE(2n ** 63n, 8);
  assert.match((await inspect(ftyp, ext))["MP4 boundary warning"], /extent exceeds/);
  assert.match((await inspect(box("ftyp", Buffer.alloc(7))))["MP4 boundary warning"], /invalid file type/);
  const uuid = box("uuid", Buffer.alloc(15));
  assert.match((await inspect(ftyp, uuid))["MP4 boundary warning"], /shorter than header/);
  const prefix = await inspect(ftyp, ...Array.from({ length: 256 }, () => box("free")));
  assert.match(prefix["MP4 box scan"], /256 box headers.*partial \(limit\)/);
  assert.equal(prefix["MP4 boundary warning"], undefined);
  const late = Object.fromEntries(await inspectMp4Integrity(new Blob([ftyp]), performance.now() - 1));
  assert.match(late["MP4 box scan"], /partial \(limit\)/);
});


test("MP4 limits are not damage verdicts; large mdat payload is never read", async () => {
  const size = 8 * 1024 * 1024;
  const data = box("mdat", Buffer.alloc(size));
  const result = await inspect(ftyp, data);
  assert.match(result["MP4 box scan"], /box walk complete · 16 bytes read/);
  const largeTable = full("stco", u32(100_001), Buffer.alloc(100_001 * 4));
  const moov = box("moov", box("trak", box("mdia", box("minf", box("stbl", largeTable)))));
  const capped = await inspect(ftyp, moov);
  assert.match(capped["MP4 sample table scan"], /partial \(limit\)/);
  assert.equal(capped["MP4 track 1 warning"], undefined);
});
