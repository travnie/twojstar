import assert from "node:assert/strict";
import { test } from "node:test";
import { audioIntegrityFields } from "../public/audio-integrity.mjs";
import { framedAudioFixtures, apeTag, id3v1Tag, lyrics3v1Tag, lyrics3v2Tag, footerId3Tag, mp3TaggedFixture } from "./framed-audio-fixture.mjs";
import { mp3CrcFixtures, vbriFixture } from "./mp3-crc-fixture.mjs";

const fixture = name => Uint8Array.from(Buffer.from(framedAudioFixtures.find(item => item.name === name).data, "base64"));
const inspect = async (...parts) => {
  const blob = new Blob(parts);
  const head = await blob.slice(0, 12).arrayBuffer();
  return Object.fromEntries(await audioIntegrityFields(blob, new TextDecoder("ascii").decode(head)));
};

test("real FFmpeg MPEG-1 CBR/VBR and MPEG-2/2.5 frames agree with Xing/Info", async () => {
  for (const [name, count] of [["cbr.mp3", 9], ["vbr.mp3", 9], ["mpeg2.mp3", 10], ["mpeg25.mp3", 7]]) {
    const fields = await inspect(fixture(name));
    assert.ok(fields["MP3 frame scan"].startsWith(`${count} header-sized frames`));
    assert.ok(fields["MP3 frame scan"].endsWith("end reached"));
    assert.equal(fields["MP3 index comparison"], "Declared counts match observed frame chain");
    assert.equal(fields["MP3 boundary warning"], undefined);
    assert.equal(fields["MP3 protected-region CRC"], "No CRC-protected frames in scanned region");
  }
});

test("MP3 catches broken boundaries, truncation and stale index without scanning through gaps", async () => {
  const good = fixture("cbr.mp3");
  const bad = good.slice();
  bad[479] = 0;
  assert.match((await inspect(bad))["MP3 boundary warning"], /expected byte 479/);
  assert.match((await inspect(good.slice(0, -1)))["MP3 boundary warning"], /exceeds EOF by 1 byte/);
  const stale = good.slice();
  // First Info frame: tag = 63 bytes, mono side info, flags, frame count.
  new DataView(stale.buffer).setUint32(92, 123);
  assert.match((await inspect(stale))["MP3 index comparison"], /declared 123, observed 8/);
  const id3v1 = new Uint8Array(128);
  id3v1.set([84, 65, 71]);
  assert.match((await inspect(good, id3v1))["MP3 frame scan"], /end reached · ID3v1 tail/);
  const unknown = await inspect(good, new Uint8Array(40));
  assert.match(unknown["MP3 boundary warning"], /unparsed tags\/tail/);
  assert.equal(unknown["MP3 index comparison"], undefined);
});

const crcFixture = name => Uint8Array.from(Buffer.from(mp3CrcFixtures.find(item => item.name === name).data, "base64"));

test("LAME protected MPEG-1/2/2.5 mono and stereo CRCs and Info indexes match", async () => {
  for (const { name, data } of mp3CrcFixtures) {
    const result = await inspect(Buffer.from(data, "base64"));
    const count = name.includes("44100") ? 6 : name.includes("22050") ? 7 : 5;
    assert.equal(result["MP3 protected-region CRC"], `0 CRC mismatches in ${count} checked protected frames of ${count} scanned`, name);
    assert.equal(result["MP3 index comparison"], "Declared counts match observed frame chain", name);
    assert.match(result["MP3 payload check"], /Main audio data not checked/);
  }
});

test("MP3 CRC detects header, side info and stored CRC flips, not main data", async () => {
  const good = crcFixture("crc-44100-2ch.mp3");
  const second = 417;
  for (const offset of [second + 2, second + 3, second + 4, second + 6, second + 37]) {
    const bad = good.slice();
    bad[offset] ^= 1;
    const result = await inspect(bad);
    assert.match(result["MP3 protected-region CRC"], /1 CRC mismatch in 6 checked protected frames of 6 scanned · first frame at byte 417$/);
    assert.equal(result["MP3 boundary warning"], undefined);
  }
  const mainData = good.slice();
  mainData[second + 38] ^= 1;
  assert.match((await inspect(mainData))["MP3 protected-region CRC"], /^0 CRC mismatches/);
  const bad = good.slice();
  bad[4] ^= 1;
  bad[second + 6] ^= 1;
  const tags = Uint8Array.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 0]);
  assert.match((await inspect(tags, bad))["MP3 protected-region CRC"], /2 CRC mismatches.*first frame at byte 10$/);
  const incomplete = await inspect(good.slice(0, -1));
  assert.match(incomplete["MP3 protected-region CRC"], /0 CRC mismatches in 5 checked protected frames of 5 scanned/);
  assert.match(incomplete["MP3 boundary warning"], /exceeds EOF/);
  assert.equal(incomplete["MP3 index comparison"], undefined);
});

test("MP3 CRC only counts marked frames in the bounded region", async () => {
  const protectedFrame = crcFixture("crc-44100-2ch.mp3").subarray(417, 834);
  const unprotected = protectedFrame.slice();
  unprotected[1] |= 1;
  const mixed = await inspect(protectedFrame, unprotected, protectedFrame);
  assert.equal(mixed["MP3 protected-region CRC"], "0 CRC mismatches in 2 checked protected frames of 3 scanned");
  const result = await inspect(...Array.from({ length: 257 }, () => protectedFrame));
  assert.match(result["MP3 frame scan"], /256 header-sized frames.*prefix/);
  assert.match(result["MP3 protected-region CRC"], /0 CRC mismatches in 256 checked protected frames of 256 scanned/);
});

test("VBRI v1 counts include index frame; seek table bounds checked", async () => {
  const good = vbriFixture();
  const valid = await inspect(good);
  assert.equal(valid["MP3 index"], "VBRI · 3 declared MPEG frames · 1251 declared bytes · 3 seek entries (bounds only)");
  assert.equal(valid["MP3 index comparison"], "Declared counts match observed frame chain");
  const stale = good.slice();
  const view = new DataView(stale.buffer);
  view.setUint32(50, 2);
  view.setUint32(46, 1);
  assert.equal((await inspect(stale))["MP3 index comparison"], "declared 2, observed 3 MPEG frames · declared 1, observed 1251 MPEG bytes");
  for (const [offset, value, message] of [
    [40, 2, /unsupported version 2/], [54, 65535, /seek table exceeds frame/],
    [56, 0, /invalid seek table dimensions/], [58, 5, /invalid seek table dimensions/],
    [58, 0, /invalid seek table dimensions/], [60, 0, /invalid seek table dimensions/],
  ]) {
    const bad = good.slice();
    new DataView(bad.buffer).setUint16(offset, value);
    const result = await inspect(bad);
    assert.match(result["MP3 index"], message);
    assert.equal(result["MP3 index comparison"], undefined);
  }
  // 52-byte MPEG-2 frame holds VBRI signature/version but not the full header.
  const short = new Uint8Array(52);
  short.set([255, 243, 32, 0]);
  short.set(good.subarray(36, 52), 36);
  assert.match((await inspect(short))["MP3 index"], /fields exceed frame/);
  const tail = new Uint8Array(128);
  tail.set([84, 65, 71]);
  assert.equal((await inspect(good, tail))["MP3 index comparison"], "Declared counts match observed frame chain");
  assert.equal((await inspect(good, good))["MP3 index comparison"], undefined);
  assert.equal((await inspect(good.slice(0, -1)))["MP3 index comparison"], undefined);
  assert.equal((await inspect(good, ...Array.from({ length: 254 }, () => good.subarray(417, 834))))["MP3 index comparison"], undefined);
});

test("ID3 extents: malformed, truncated and large leading tags are not decoded as audio", async () => {
  const good = fixture("cbr.mp3");
  const bad = good.slice();
  bad[6] = 128;
  assert.match((await inspect(bad))["ID3v2 warning"], /non-synchsafe/);
  assert.match((await inspect(good.slice(0, 10)))["ID3v2 warning"], /exceeds file/);
  const size = 2 * 1024 * 1024 + 128;
  const header = new Uint8Array([73, 68, 51, 4, 0, 0, (size >>> 21) & 127, (size >>> 14) & 127, (size >>> 7) & 127, size & 127]);
  const result = await inspect(header, new Uint8Array(size), good.subarray(63));
  assert.match(result["MP3 frame scan"], /9 header-sized frames.*end reached/);
  const footerHeader = new Uint8Array([73, 68, 51, 4, 0, 16, 0, 0, 0, 0]);
  const footer = footerHeader.slice();
  footer.set([51, 68, 73]);
  assert.match((await inspect(footerHeader, footer, good.subarray(63)))["MP3 frame scan"], /9 header-sized frames/);
  footer[5] = 0;
  assert.match((await inspect(footerHeader, footer, good.subarray(63)))["ID3v2 warning"], /footer mismatch/);
  assert.deepEqual(await inspect(new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0])), {
    "ID3v2 bounds": "1 leading tag · 10 bytes skipped; contents not checked",
  });
});

test("AAC ADTS sync is not mistaken for MP3; leading ID3 retained", async () => {
  const adts = Uint8Array.from([0xff, 0xf1, 0x50, 0x80, 0x01, 0x5f, 0xfc, 0, 0, 0]);
  const raw = await inspect(adts);
  assert.match(raw["ADTS frame scan"], /1 header-sized frames.*end reached/);
  assert.equal(raw["MP3 frame scan"], undefined);
  const id3 = fixture("cbr.mp3").subarray(0, 63);
  const tagged = await inspect(id3, adts);
  assert.match(tagged["ID3v2 bounds"], /63 bytes skipped/);
  assert.match(tagged["ADTS frame scan"], /1 header-sized frames.*end reached/);
});

test("MP3 prefix has a hard frame cap; free-format bitrate is explicitly unsupported", async () => {
  const data = fixture("cbr.mp3").subarray(271, 479);
  const result = await inspect(...Array.from({ length: 257 }, () => data));
  assert.match(result["MP3 frame scan"], /256 header-sized frames.*prefix/);
  assert.equal(result["MP3 index comparison"], undefined);
  const free = data.slice();
  free[2] &= 15;
  assert.match((await inspect(free))["MP3 boundary warning"], /free-format bitrate/);
});

test("FFmpeg native FLAC 16/24-bit verify inferred frame spans", async () => {
  for (const [name, size] of [["pcm16.flac", 2553], ["pcm24.flac", 2555]]) {
    const result = await inspect(fixture(name));
    assert.equal(result["FLAC frame scan"], `2 CRC-8/16 checked frame spans · ${size} of ${size} audio bytes · end reached`);
    assert.equal(result["FLAC decoded MD5"], "Not checked here; Analyze audio → Full track");
    assert.equal(result["FLAC frame warning"], undefined);
  }
});

test("FLAC corrupt payload, header, metadata and EOF are separately diagnosed", async () => {
  const good = fixture("pcm16.flac");
  const bad = good.slice();
  bad[8333] ^= 1;
  assert.match((await inspect(bad))["FLAC frame warning"], /CRC-16 mismatch.*byte 8303/);
  const header = good.slice();
  header[8304] ^= 2;
  assert.match((await inspect(header))["FLAC frame warning"], /CRC-8 frame header.*byte 8303/);
  assert.match((await inspect(good.slice(0, -1)))["FLAC frame warning"], /CRC-16 mismatch.*byte 9657/);
  const invalid = good.slice();
  invalid[7] = 33;
  assert.match((await inspect(invalid))["FLAC metadata warning"], /STREAMINFO length/);
  assert.match((await inspect(good.slice(0, 40)))["FLAC metadata warning"], /exceeds EOF/);
  const unknown = await inspect(good, new Uint8Array([0x42, 0x13, 0x24]));
  assert.match(unknown["FLAC frame warning"], /CRC-16 mismatch/);
});

// Independent bitwise CRC reference with tiny constant-subframe variable-block fixtures.
function crc(bytes, width, polynomial) {
  let value = 0;
  for (const byte of bytes) {
    value ^= byte << (width - 8);
    for (let bit = 0; bit < 8; bit++) value = ((value << 1) ^ (value & (1 << (width - 1)) ? polynomial : 0)) & ((1 << width) - 1);
  }
  return value;
}
function variableFrame(number, strategy = 1) {
  const coded = number < 128 ? [number] : [192 | (number >> 6), 128 | (number & 63)];
  const head = [255, 248 | strategy, 96, 8, ...coded, 15];
  const body = [...head, crc(head, 8, 7), 0, 0, 0];
  const footer = crc(body, 16, 0x8005);
  return new Uint8Array([...body, footer >> 8, footer & 255]);
}
function variablePrefix(samples = 32) {
  const prefix = new Uint8Array(42);
  prefix.set([102, 76, 97, 67, 128, 0, 0, 34]);
  const info = new DataView(prefix.buffer, 8);
  info.setUint16(0, 16);
  info.setUint16(2, 16);
  info.setUint32(10, (8000 << 12) | (15 << 4));
  info.setUint32(14, samples);
  return prefix;
}

test("FLAC sample-number continuity for variable blocks; CRC-valid gap not hidden at EOF", async () => {
  const result = await inspect(variablePrefix(), variableFrame(0), variableFrame(16));
  assert.match(result["FLAC frame scan"], /2 CRC-8\/16 checked.*end reached/);
  const gap = await inspect(variablePrefix(), variableFrame(0), variableFrame(17));
  assert.match(gap["FLAC frame warning"], /Nonconsecutive.*byte 54/);
});

test("FLAC inferred span ignores a false consecutive CRC-8 header when a later boundary matches CRC-16", async () => {
  // Synthetic span, not a valid subframe: CRC checks do not prove decodability.
  const next = variableFrame(16);
  const before = [...variableFrame(0).subarray(0, -2), 0x13, 0x42, 0x45];
  assert.notEqual(crc(before, 16, 0x8005), 0);
  const body = [...before, ...next.subarray(0, 7), 0x13, 0x42];
  const footer = crc(body, 16, 0x8005);
  const result = await inspect(variablePrefix(), new Uint8Array([...body, footer >> 8, footer & 255]), next);
  assert.match(result["FLAC frame scan"], /2 CRC-8\/16 checked frame spans.*end reached/);
  assert.equal(result["FLAC frame warning"], undefined);
});

test("FLAC frame cap and multi-byte coded frame numbers", async () => {
  const frames = Array.from({ length: 257 }, (_, i) => variableFrame(i, 0));
  const result = await inspect(variablePrefix(16 * 257), ...frames);
  assert.match(result["FLAC frame scan"], /256 CRC-8\/16 checked frame spans.*prefix/);
  assert.equal(result["FLAC frame warning"], undefined);
});

test("FLAC prefix byte limit is not confused with an EOF checksum failure", async () => {
  const result = await inspect(variablePrefix(), variableFrame(0), new Uint8Array(2 * 1024 * 1024));
  assert.match(result["FLAC frame scan"], /prefix \(limit\)/);
  assert.equal(result["FLAC frame warning"], undefined);
});

test("MP3 trailers: footer-only APEv1/v2, header/footer APEv2, Lyrics3v1/v2, appended ID3v2.4 and stacked tags", async () => {
  const good = fixture("cbr.mp3");
  for (const [name, tag] of [
    ["APEv1", apeTag({ header: false, version: 1000 })],
    ["APEv2", apeTag({ header: false })], ["APEv2", apeTag()],
    ["Lyrics3v1", lyrics3v1Tag()], ["Lyrics3v2", lyrics3v2Tag()],
    ["ID3v2.4 (footer)", footerId3Tag()],
    ["ID3v2.4 (footer)", footerId3Tag({ payload: Buffer.from([84,73,84,50,0,0,0,2,0,0,3,65]) })],
  ]) {
    const fields = await inspect(good, tag, id3v1Tag());
    assert.match(fields["MP3 frame scan"], /9 header-sized frames.*end reached/);
    assert.ok(fields["MP3 trailing tags"].includes(`${name} at byte ${good.length} (${tag.length} bytes)`));
    assert.match(fields["MP3 trailing tags"], /frame boundary matched/);
    assert.equal(fields["MP3 index comparison"], "Declared counts match observed frame chain");
    assert.equal(fields["MP3 boundary warning"], undefined);
    assert.equal(fields["MP3 tail warning"], undefined);
  }
  const combined = await inspect(Buffer.from(mp3TaggedFixture.data, "base64"));
  assert.match(combined["MP3 trailing tags"], /APEv2.*ID3v1.*frame boundary matched/);
  const stacked = await inspect(good, footerId3Tag(), lyrics3v2Tag(), apeTag(), id3v1Tag());
  assert.match(stacked["MP3 trailing tags"], /ID3v2.4.*Lyrics3v2.*APEv2.*ID3v1.*frame boundary matched/);
});

test("MP3 rejects malformed trailer sizes, header/footer pairs, counts and item bounds", async () => {
  const good = fixture("cbr.mp3");
  const cases = [
    [apeTag(), tag => tag.writeUInt32LE(0xffffffff, tag.length - 20), /invalid declared size or item count/],
    [apeTag(), tag => tag.writeUInt32LE(999, tag.length - 16), /invalid declared size or item count/],
    [apeTag(), tag => tag.writeUInt32LE(0x40000000, tag.length - 12), /invalid footer flags/],
    [apeTag({ header: false }), tag => tag.writeUInt32LE(0x20000000, tag.length - 12), /invalid footer flags/],
    [apeTag({ header: false }), tag => tag[9] = 0, /invalid or unterminated item key/],
    [apeTag(), tag => tag.writeUInt32LE(2, 16), /header\/footer mismatch/],
    [apeTag(), tag => tag.writeUInt32LE(999, 32), /item value exceeds tag/],
    [apeTag({ header: false }), tag => tag.fill(65, 8, 14), /invalid or unterminated item key/],
    [lyrics3v2Tag(), tag => tag.write("999999", tag.length - 15), /missing begin marker or invalid extent/],
    [lyrics3v2Tag(), tag => tag.write("99999", 14), /field exceeds tag/],
    [lyrics3v1Tag(), tag => tag[0] = 88, /missing or ambiguous begin marker/],
    [footerId3Tag(), tag => tag[5] = 0, /missing or mismatched header/],
  ];
  for (const [tag, damage, expected] of cases) {
    damage(tag);
    const fields = await inspect(good, tag, id3v1Tag());
    assert.match(fields["MP3 tail warning"], expected);
    assert.match(fields["MP3 frame scan"], /stopped/);
    assert.equal(fields["MP3 index comparison"], undefined);
  }
});

test("MP3 suffix candidates are not proven by a signature alone or a prefix-only scan", async () => {
  const good = fixture("cbr.mp3");
  const gap = await inspect(good, Buffer.alloc(3), apeTag(), id3v1Tag());
  assert.match(gap["MP3 trailing tags"], /candidate bounds; frame boundary unverified/);
  assert.match(gap["MP3 boundary warning"], /expected byte/);
  assert.equal(gap["MP3 index comparison"], undefined);
  const frame = good.subarray(271, 479);
  const large = await inspect(...Array.from({ length: 257 }, () => frame), apeTag(), id3v1Tag());
  assert.match(large["MP3 frame scan"], /prefix \(limit\)/);
  assert.match(large["MP3 trailing tags"], /candidate bounds; frame boundary unverified/);
  const capped = await inspect(good, apeTag({ count: 257 }));
  assert.equal(capped["MP3 tail scan"], "Partial (limit)");
  assert.equal(capped["MP3 index comparison"], undefined);
  // A coincidental ID3v1 marker inside a complete MPEG frame is not excluded.
  const inside = frame.slice();
  inside.set([84, 65, 71], inside.length - 128);
  const result = await inspect(inside);
  assert.match(result["MP3 frame scan"], /1 header-sized frames.*end reached$/);
  assert.match(result["MP3 trailing tags"], /frame boundary unverified/);
});

test("MP3 gap candidate requires three matching frames and never resumes integrity/index scan", async () => {
  const good = fixture("cbr.mp3");
  const gap = Buffer.from([0, 0x13, 0x42, 0]);
  const result = await inspect(good.subarray(0, 479), gap, good.subarray(479));
  assert.match(result["MP3 gap candidate"], /4 unparsed bytes from byte 479; three matching header-sized frames from byte 483; scan not resumed/);
  assert.match(result["MP3 frame scan"], /2 header-sized frames.*stopped/);
  assert.equal(result["MP3 index comparison"], undefined);
  const frame = good.subarray(271, 479);
  assert.equal((await inspect(frame, gap, frame, frame))["MP3 gap candidate"], undefined);
  assert.equal((await inspect(frame, Buffer.alloc(65536), frame, frame, frame))["MP3 gap candidate"], undefined);
});

test("MP3 trailers: distinguish payload nonconformance from bounds and accept the APE read-only flag", async () => {
  const good = fixture("cbr.mp3");
  const lyrics = lyrics3v1Tag();
  lyrics[11] = 255;
  const ape = apeTag({ header: false });
  ape.writeUInt32LE(1, ape.length - 12);
  const fields = await inspect(good, lyrics, ape, id3v1Tag());
  assert.match(fields["MP3 trailing tags"], /Lyrics3v1.*APEv2.*frame boundary matched/);
  assert.match(fields["MP3 tail notes"], /prohibited 0xFF lyric bytes; extent retained/);
  assert.equal(fields["MP3 tail warning"], undefined);
  assert.equal(fields["MP3 index comparison"], "Declared counts match observed frame chain");
});

test("MP3 incomplete tail scan cannot certify an otherwise aligned suffix", async () => {
  const good = fixture("cbr.mp3");
  const tags = Array.from({ length: 16 }, () => footerId3Tag());
  const fields = await inspect(good, ...tags);
  assert.equal(fields["MP3 tail scan"], "Partial (limit)");
  assert.match(fields["MP3 trailing tags"], /frame boundary unverified/);
  assert.equal(fields["MP3 index comparison"], undefined);
});

test("MP3 gap candidates include CRC-damaged header-sized frames without resuming scan", async () => {
  const frame = crcFixture("crc-44100-2ch.mp3").subarray(417, 834);
  const bad = frame.slice();
  bad[6] ^= 1;
  const fields = await inspect(frame, Buffer.from([0, 19, 66, 0]), frame, bad, frame);
  assert.match(fields["MP3 gap candidate"], /4 unparsed bytes.*1 candidate protected-region CRC mismatch/);
  assert.match(fields["MP3 frame scan"], /1 header-sized frames.*stopped/);
});

test("MP3 footer scanning batches small item headers outside the prefix", async () => {
  const good = fixture("cbr.mp3");
  const data = new Blob([good, Buffer.alloc(2 * 1024 * 1024), apeTag({ count: 256 })]);
  let reads = 0;
  const file = {
    size: data.size,
    slice(...args) { reads++; return data.slice(...args); },
  };
  const { inspectFramedAudioIntegrity } = await import("../public/framed-audio-integrity.mjs");
  const fields = Object.fromEntries(await inspectFramedAudioIntegrity(file, performance.now() + 750));
  assert.match(fields["MP3 trailing tags"], /APEv2.*frame boundary unverified/);
  assert.ok(reads < 16, `expected batched reads, got ${reads}`);
});

function writeSideBits(bytes, start, width, value) {
  for (let i = 0; i < width; i++) {
    const bit = start + i;
    const index = 4 + (bit >> 3);
    const mask = 1 << (7 - (bit & 7));
    bytes[index] = (bytes[index] & ~mask) | ((value >> (width - 1 - i)) & 1 ? mask : 0);
  }
}

// Independent synthetic side-info layouts; no claim that these decode.
function reservoirFrame(version, stereo) {
  const full = version === 1;
  const rate = full ? 44100 : version === 2 ? 22050 : 11025;
  const kbps = full ? 64 : version === 2 ? 32 : 16;
  const size = Math.floor((full ? 144000 : 72000) * kbps / rate);
  const bytes = new Uint8Array(size);
  bytes.set([255, full ? 0xfb : version === 2 ? 0xf3 : 0xe3, full ? 0x50 : version === 2 ? 0x40 : 0x20, stereo ? 0 : 0xc0]);
  const channels = stereo ? 2 : 1;
  const side = full ? (stereo ? 32 : 17) : (stereo ? 17 : 9);
  return {
    bytes, slots: size - 4 - side,
    back: value => writeSideBits(bytes, 0, full ? 9 : 8, value),
    granule: (i, value) => writeSideBits(bytes, (full ? (stereo ? 20 : 18) : 8 + channels) + i * (full ? 59 : 63), 12, value),
    entries: channels * (full ? 2 : 1),
  };
}

test("MP3 main-data declarations: real CBR/VBR and all protected variants", async () => {
  for (const { name, data } of [...framedAudioFixtures.filter(f => f.name.endsWith(".mp3")), ...mp3CrcFixtures]) {
    const result = await inspect(Buffer.from(data, "base64"));
    const count = ({ "cbr.mp3": 9, "vbr.mp3": 9, "mpeg2.mp3": 10, "mpeg25.mp3": 7 })[name]
      ?? (name.includes("44100") ? 6 : name.includes("22050") ? 7 : 5);
    assert.equal(result["MP3 main-data bounds"], `${count - 1} of ${count} frames checked · 1 index, 0 CRC-failed frames skipped · 0 unavailable-prefix references · 0 inconsistent declarations`, name);
    assert.equal(result["MP3 main-data warning"], undefined, name);
    assert.equal(result["MP3 reservoir prefix note"], undefined, name);
  }
});

test("MP3 main-data checks last channel/granule of MPEG-1/2/2.5 mono and stereo", async () => {
  for (const version of [1, 2, 2.5]) {
    for (const stereo of [false, true]) {
      const bad = reservoirFrame(version, stereo);
      bad.granule(bad.entries - 1, 4095);
      const result = await inspect(bad.bytes);
      assert.match(result["MP3 main-data warning"], /frame at byte 0 declares 4095 bits/);
      assert.match(result["MP3 main-data bounds"], /1 inconsistent declarations/);
      assert.equal(result["MP3 boundary warning"], undefined);
      const clipped = reservoirFrame(version, stereo);
      clipped.back(7); clipped.granule(0, 32);
      const missing = await inspect(clipped.bytes);
      assert.match(missing["MP3 reservoir prefix note"], /references 7 byte\(s\) before scanned main-data slots/);
      assert.equal(missing["MP3 main-data warning"], undefined);
      const first = reservoirFrame(version, stereo);
      const second = reservoirFrame(version, stereo);
      first.granule(0, 64); second.back(first.slots); second.granule(0, 16);
      const overlap = await inspect(first.bytes, second.bytes);
      assert.match(overlap["MP3 main-data warning"], /overlaps preceding declared main data by 64 bit/);
      const adjacent = reservoirFrame(version, stereo);
      adjacent.back(first.slots - 8); adjacent.granule(0, 16);
      assert.equal((await inspect(first.bytes, adjacent.bytes))["MP3 main-data warning"], undefined);
      const empty = reservoirFrame(version, stereo);
      empty.back(first.slots - 8);
      const afterEmpty = reservoirFrame(version, stereo);
      afterEmpty.granule(0, 16);
      afterEmpty.back(first.slots + empty.slots);
      const masked = await inspect(first.bytes, empty.bytes, afterEmpty.bytes);
      assert.match(masked["MP3 main-data warning"], /overlaps preceding declared main data by 64 bit/);
      afterEmpty.back(first.slots + empty.slots - 8);
      assert.equal((await inspect(first.bytes, empty.bytes, afterEmpty.bytes))["MP3 main-data warning"], undefined);
    }
  }
});

test("MP3 index signatures do not hide nonempty or later declarations", async () => {
  for (const [type, start] of [["Xing", 21], ["Info", 21], ["VBRI", 36]]) {
    const first = reservoirFrame(1, false);
    const bad = reservoirFrame(1, false);
    bad.granule(0, 4095);
    bad.bytes.set(new TextEncoder().encode(type), start);
    for (const frames of [[bad.bytes], [first.bytes, bad.bytes]]) {
      const result = await inspect(...frames);
      assert.match(result["MP3 main-data warning"], /declares 4095 bits/);
      assert.match(result["MP3 main-data bounds"], new RegExp(`^${frames.length} of ${frames.length} frames checked · 0 index`));
    }
    const empty = reservoirFrame(1, false);
    empty.bytes.set(new TextEncoder().encode(type), start);
    const result = await inspect(first.bytes, empty.bytes);
    assert.match(result["MP3 main-data bounds"], /^2 of 2 frames checked · 0 index/);
  }
});

test("MP3 bad protected side info is excluded from declared main-data checks", async () => {
  const mp3 = crcFixture("crc-44100-2ch.mp3");
  const bad = mp3.slice();
  bad[417 + 6] ^= 0xff;
  const result = await inspect(bad);
  assert.match(result["MP3 main-data bounds"], /4 of 6 frames checked · 1 index, 1 CRC-failed frames skipped/);
  assert.match(result["MP3 protected-region CRC"], /1 CRC mismatch/);
  assert.equal(result["MP3 main-data warning"], undefined);
});

test("MP3 index repair restores exact original FFmpeg/LAME fixtures, including trailing tags", async () => {
  const { repairMp3IndexCounts } = await import("../public/framed-audio-integrity.mjs");
  for (const { name, data } of [...framedAudioFixtures.filter(f => f.name.endsWith(".mp3")), ...mp3CrcFixtures, mp3TaggedFixture]) {
    const original = Buffer.from(data, "base64");
    const damaged = Buffer.from(original);
    const index = Math.max(damaged.indexOf("Xing"), damaged.indexOf("Info"));
    damaged.writeUInt32BE(123, index + 8);
    damaged.writeUInt32BE(77, index + 12);
    const file = new Blob([damaged]);
    const result = await repairMp3IndexCounts(file);
    assert.equal(result.status, "repaired", name + ": " + result.reason);
    assert.equal(result.changes.length, 2, name);
    assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), original, name);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), damaged, name);
    assert.equal((await repairMp3IndexCounts(result.blob)).status, "unchanged", name);
    assert.equal((await inspect(await result.blob.arrayBuffer()))["MP3 index comparison"], "Declared counts match observed frame chain", name);
  }
});

test("MP3 index repair updates dependent tag CRC only if valid before or after count correction", async () => {
  const { repairMp3IndexCounts } = await import("../public/framed-audio-integrity.mjs");
  // Independent bitwise CRC-16/ANSI reference (reflected, seed 0).
  const crc = bytes => {
    let v = 0;
    for (const byte of bytes) {
      v ^= byte;
      for (let bit = 0; bit < 8; bit++) v = (v >>> 1) ^ (v & 1 ? 0xa001 : 0);
    }
    return v;
  };
  for (const [original, sync, crcAt, ffmpeg] of [
    [fixture("cbr.mp3"), 63, 175, true],
    [fixture("vbr.mp3"), 44, 175, true],
    [crcFixture("crc-44100-2ch.mp3"), 0, 190, false],
  ]) {
    const damaged = Buffer.from(original);
    const index = Math.max(damaged.indexOf("Xing"), damaged.indexOf("Info"));
    damaged.writeUInt32BE(123, index + 8);
    const input = ffmpeg ? Buffer.alloc(190) : damaged.subarray(sync, sync + crcAt);
    if (ffmpeg) {
      // The 182-byte VBR first frame is zero-padded by FFmpeg.
      damaged.copy(input, 0, sync, sync + (sync === 44 ? 182 : 190));
      input.writeUInt16BE(0, crcAt);
    }
    damaged.writeUInt16BE(crc(input), sync + crcAt);
    const result = await repairMp3IndexCounts(new Blob([damaged]));
    assert.equal(result.status, "repaired", result.reason);
    assert.equal(result.changes.at(-1).label, "Encoder tag CRC");
    assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), Buffer.from(original));
    damaged[sync + crcAt] ^= 1;
    assert.equal((await repairMp3IndexCounts(new Blob([damaged]))).status, "unavailable");
  }
});

test("MP3 repair rejects gaps, truncation, duplicate index, CRC and music-data damage, unknown extensions and ambiguous reservoirs", async () => {
  const { repairMp3IndexCounts } = await import("../public/framed-audio-integrity.mjs");
  const good = fixture("cbr.mp3");
  const stale = good.slice();
  new DataView(stale.buffer).setUint32(92, 123);
  const variants = [
    new Blob([stale.subarray(0, -1)]),
    new Blob([stale, Uint8Array.of(0)]),
    new Blob([stale, stale.subarray(63)]),
    new Blob([stale.subarray(0, 479), Uint8Array.of(0), stale.subarray(479)]),
  ];
  for (const at of [63 + 21 + 120, 500]) {
    const damaged = stale.slice();
    damaged[at] ^= 1;
    variants.push(new Blob([damaged]));
  }
  const protectedBad = crcFixture("crc-44100-2ch.mp3");
  protectedBad[417 + 6] ^= 1;
  variants.push(new Blob([protectedBad]));
  const first = reservoirFrame(1, false);
  first.bytes.set(new TextEncoder().encode("Xing"), 21);
  new DataView(first.bytes.buffer).setUint32(25, 1);
  const second = reservoirFrame(1, false);
  second.back(first.slots); second.granule(0, 16);
  variants.push(new Blob([first.bytes, second.bytes]));
  for (const input of variants) {
    const outcome = await repairMp3IndexCounts(input);
    assert.equal(outcome.status, "unavailable", JSON.stringify(outcome));
    assert.equal(outcome.blob, undefined);
  }
});

test("VBRI index repair counts index frame; inconsistent seek totals refused", async () => {
  const { repairMp3IndexCounts } = await import("../public/framed-audio-integrity.mjs");
  const good = vbriFixture();
  const stale = good.slice();
  const view = new DataView(stale.buffer);
  view.setUint32(50, 123);
  view.setUint32(46, 77);
  const result = await repairMp3IndexCounts(new Blob([stale]));
  assert.equal(result.status, "repaired", result.reason);
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), good);
  view.setUint16(62, 1);
  assert.equal((await repairMp3IndexCounts(new Blob([stale]))).status, "unavailable");
});

test("MP3 index repair crosses the quick-scan frame and byte caps; cancellation emits no output", async () => {
  const { repairMp3IndexCounts } = await import("../public/framed-audio-integrity.mjs");
  const first = reservoirFrame(1, false);
  first.bytes.set(new TextEncoder().encode("Info"), 21);
  new DataView(first.bytes.buffer).setUint32(25, 3);
  const empty = reservoirFrame(1, false);
  const count = 11_000;
  const source = new Blob([first.bytes, ...Array.from({ length: count }, () => empty.bytes)]);
  let progress = 0;
  const result = await repairMp3IndexCounts(source, { onProgress: () => progress++ });
  assert.equal(result.status, "repaired", result.reason);
  assert.equal(result.frames, count);
  assert.ok(progress > 0);
  assert.equal(result.blob.size, source.size);
  assert.equal((await repairMp3IndexCounts(result.blob)).status, "unchanged");
  const controller = new AbortController();
  await assert.rejects(repairMp3IndexCounts(source, {
    signal: controller.signal, onProgress: () => controller.abort(),
  }), { name: "AbortError" });
});
