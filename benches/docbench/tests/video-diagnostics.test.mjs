import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleVideoTiming, videoDiagnosticFields } from "../public/video-diagnostics.mjs";

class PacketSink {
  constructor(track) { this.track = track; }
  packet(index, options) {
    assert.equal(options.metadataOnly, true);
    assert.equal(options.skipLiveWait, true);
    this.track.reads++;
    if (this.track.fail) throw new Error("Read limit");
    if (index >= this.track.times.length) return null;
    return { index, timestamp: this.track.times.at(index), type: index === 0 ? "key" : "delta" };
  }
  async getFirstPacket(options) { return this.packet(0, options); }
  async getNextPacket(packet, options) { return this.packet(packet.index + 1, options); }
}

const makeTrack = (times, number = 1) => ({
  number, reads: 0, times, isVideoTrack: () => true,
  getCodedWidth: async () => 32, getCodedHeight: async () => 24,
  getPixelAspectRatio: async () => ({ num: 2, den: 1 }), getFlip: async () => false,
});
const inspect = track => sampleVideoTiming(track, PacketSink, Infinity);

test("presentation order, duplicate timestamps, and irregular cadence", async () => {
  const result = await inspect(makeTrack([0, 0.16, 0.04, 0.04, 0.2]));
  assert.equal(result.timing, "15.00 fps (sampled PTS) · 40.00–120.00 ms gaps");
  assert.match(result.sample, /5 packets · 1 key-marked · 4 distinct PTS · end reached/);
});

test("no fabricated FPS for zero, one or repeated timestamps", async () => {
  for (const times of [[], [0], [1, 1, 1]]) {
    assert.equal((await inspect(makeTrack(times))).timing,
      "Unavailable (fewer than two distinct timestamps)");
  }
});

test("bounded lookahead prevents false missing B-frame intervals", async () => {
  const times = [...Array.from({ length: 255 }, (_, i) => i / 25),
    258 / 25, 255 / 25, 256 / 25, 257 / 25, 259 / 25, 260 / 25];
  const track = makeTrack(times);
  const result = await inspect(track);
  assert.equal(result.timing, "25.00 fps (sampled PTS) · 40.00 ms gaps");
  assert.match(result.sample, /^259 packets.*prefix$/);
  assert.equal(track.reads, 260);
});

test("hard packet cap and time limit do not report misleading timing", async () => {
  const track = makeTrack(Array(400).fill(0));
  const result = await inspect(track);
  assert.equal(track.reads, 288);
  assert.match(result.sample, /^288 packets.*packet limit$/);
  assert.equal(result.timing, "Unavailable (sampling limit)");
  const expired = await sampleVideoTiming(makeTrack([0, 0.04]), PacketSink, -1);
  assert.match(expired.sample, /time limit$/);
  assert.equal(expired.timing, "Unavailable (sampling limit)");
});

test("deadline wins over late EOF or prefix completion", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  class LateSink extends PacketSink {
    packet(index, options) {
      if (index >= this.track.lateAt) now = 101;
      return super.packet(index, options);
    }
  }
  for (const [times, lateAt] of [
    [[], 0],
    [[0, 0.04], 2],
    [Array.from({ length: 257 }, (_, i) => i / 25), 256],
  ]) {
    now = 0;
    const track = { ...makeTrack(times), lateAt };
    const result = await sampleVideoTiming(track, LateSink, 100);
    assert.match(result.sample, /time limit$/);
    assert.equal(result.timing, "Unavailable (sampling limit)");
  }
});

test("video diagnostics preserve geometry and isolate parser failure, cap track count", async () => {
  const tracks = Array.from({ length: 5 }, (_, i) => makeTrack([0, 0.04], i + 1));
  tracks[0].fail = true;
  const result = new Map(await videoDiagnosticFields(tracks, PacketSink));
  assert.equal(result.get("Video 1 geometry"), "coded 32 × 24 · pixel aspect 2:1");
  assert.equal(result.get("Video 1 timing"), "Unavailable (parser or read limit)");
  assert.match(result.get("Video 2 timing"), /25.00 fps/);
  assert.equal(result.get("Video diagnostics"), "First 4 listed video tracks only");
  assert.equal(tracks[4].reads, 0);
});
