import assert from "node:assert/strict";
import { test } from "node:test";
import { audioIntegrityFields } from "../public/audio-integrity.mjs";
import { inspectMp4Integrity } from "../public/mp4-integrity.mjs";
import { aacMp4Fixtures, multiFragmentFixtures } from "./aac-mp4-fixture.mjs";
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
  assert.match(frag["MP4 fragment scan"], /1 nonempty run ranges within mdat.*0 unverified runs/);
  assert.match(frag["MP4 track 1 tables"], /0 declared samples.*no chunk ranges/);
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

const flagged = (type, flags, ...parts) => box(type, u32(flags), ...parts);
function fragmentInit({ external = false, trex = true, defaultSize = 3, secondTrack = true } = {}) {
  const track = id => {
    const sample = Buffer.alloc(8);
    sample.writeUInt16BE(1, 6);
    return box("trak", full("tkhd", u32(0, 0, id)), box("mdia", box("minf",
      box("dinf", full("dref", u32(1), box("url ", u32(external ? 0 : 1)))),
      box("stbl", full("stsd", u32(1), box("mp4a", sample)),
        full("stts", u32(0)), full("stsc", u32(0)), full("stsz", u32(0, 0)), full("stco", u32(0))))));
  };
  const tracks = secondTrack ? [1, 2] : [1];
  return box("moov", ...tracks.map(track), box("mvex",
    ...tracks.flatMap(id => trex ? [full("trex", u32(id, 1, 1024, defaultSize, 0))] : [])));
}

function syntheticFragment({ init = fragmentInit(), build, payload = 32 } = {}) {
  const head = Buffer.concat([ftyp, init]);
  const moof = offset => box("moof", full("mfhd", u32(1)), ...build(offset, head.length));
  const fragment = moof(moof(0).length + 8);
  return Buffer.concat([head, fragment, box("mdat", Buffer.alloc(payload))]);
}
const traf = (header, ...runs) => box("traf", header, ...runs);
const tfhd = (id, flags = 0, ...fields) => flagged("tfhd", flags, u32(id), ...fields);
const trun = (count, flags = 0, ...fields) => flagged("trun", flags, u32(count), ...fields);

test("fragment ranges: default sizes, per-sample sizes, chained runs and implicit traf bases", async () => {
  const raw = syntheticFragment({ build: offset => [
    traf(tfhd(1, 0x20000), trun(2, 1, u32(offset)), trun(2, 0x300, u32(10, 4, 10, 5))),
    traf(tfhd(2, 16, u32(2)), trun(3)),
  ], payload: 21 });
  const result = await inspect(raw);
  assert.match(result["MP4 fragment scan"], /3 of 3.*7 declared samples.*3 nonempty run ranges within mdat.*0 unverified/);
  assert.equal(result["MP4 fragment warning"], undefined);
  const bad = Buffer.from(raw);
  bad.writeUInt32BE(50, bad.indexOf("trun", bad.indexOf("trun") + 4) + 16);
  assert.match((await inspect(bad))["MP4 fragment warning"], /outside local mdat payloads/);
});

test("fragment ranges: explicit 64-bit base, signed offsets and exact mdat bounds", async () => {
  const make = base => syntheticFragment({ build: (offset, start) => {
    const value = Buffer.alloc(8);
    value.writeBigUInt64BE(base ?? BigInt(start + offset + 8));
    return [traf(tfhd(1, 1, value), trun(2, 1, u32(0xfffffff8)))];
  }, payload: 6 });
  const good = await inspect(make());
  assert.match(good["MP4 fragment scan"], /1 nonempty run ranges within mdat.*0 unverified/);
  assert.match((await inspect(make(2n ** 63n)))["MP4 fragment warning"], /9223372036854775800.*outside local mdat/);
  assert.match((await inspect(make(0n)))["MP4 fragment warning"], /byte -8.*outside local mdat/);
  const crossing = syntheticFragment({ build: offset => [traf(tfhd(1), trun(2, 1, u32(offset + 1)))], payload: 6 });
  assert.match((await inspect(crossing))["MP4 fragment warning"], /outside local mdat/);
});

test("unknown fragment references, sizes and inherited bases are not damage verdicts", async () => {
  for (const init of [fragmentInit({ external: true }), fragmentInit({ trex: false }), fragmentInit({ defaultSize: 0 })]) {
    const raw = syntheticFragment({ init, build: offset => [traf(tfhd(1), trun(2, 1, u32(offset + 999)))] });
    const result = await inspect(raw);
    assert.match(result["MP4 fragment scan"], /0 nonempty run ranges.*1 unverified runs/);
    assert.match(result["MP4 fragment limitations"], /data reference not proven local|unknown size or base/);
    assert.equal(result["MP4 fragment warning"], undefined);
  }
  const mixed = syntheticFragment({ build: offset => [
    traf(tfhd(99), trun(1, 1, u32(offset))),
    traf(tfhd(2), trun(1)), // no proven inherited base
    traf(tfhd(2, 0x20000), trun(1, 1, u32(offset))),
  ] });
  assert.match((await inspect(mixed))["MP4 fragment scan"], /1 nonempty run ranges.*2 unverified/);
});

test("fragment malformed flags, extents, duplicate headers, and scan limits", async () => {
  const cases = [
    [offset => traf(tfhd(1), trun(10, 0x201, u32(offset))), /declared run entries exceed box/],
    [() => traf(tfhd(1, 1), trun(1)), /optional fields exceed box/],
    [() => traf(tfhd(1), tfhd(1), trun(1)), /expected exactly one tfhd/],
    [() => traf(tfhd(1, 0x10000), trun(1)), /duration-is-empty/],
  ];
  for (const [build, pattern] of cases) {
    const result = await inspect(syntheticFragment({ build: offset => [build(offset)] }));
    assert.match(result["MP4 fragment warning"], pattern);
    assert.match(result["MP4 fragment scan"], /1 unverified runs/);
  }
  const unsupported = await inspect(syntheticFragment({ build: () => [traf(tfhd(1), trun(1, 0x100000))] }));
  assert.match(unsupported["MP4 fragment limitations"], /unsupported trun/);
  assert.equal(unsupported["MP4 fragment warning"], undefined);
  const capped = await inspect(syntheticFragment({ build: () => [traf(tfhd(1), trun(100_001, 0x200, Buffer.alloc(100_001 * 4)))] }));
  assert.match(capped["MP4 fragment scan"], /partial\/unchecked/);
  assert.equal(capped["MP4 fragment warning"], undefined);
});

test("real FFmpeg two-track, two-fragment files agree with ffprobe packet counts", async () => {
  for (const { name, data } of multiFragmentFixtures) {
    const result = await inspect(data);
    assert.match(result["MP4 fragment scan"], /2 movie fragments · 4 track fragments · 4 of 4.*17 declared samples.*4 nonempty run ranges within mdat.*0 unverified/, name);
    assert.equal(result["MP4 fragment warning"], undefined, name);
  }
});
