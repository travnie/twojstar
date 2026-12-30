import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import spark from "spark-md5";
import { createFlacMd5Verifier } from "../public/flac-md5.mjs";
import { readNativeFlacStreamInfo } from "../public/framed-audio-integrity.mjs";
import { createAudioSignalSummary, inspectAudioSignal } from "../public/audio-signal.mjs";
import { Input, ALL_FORMATS, BlobSource, AudioSampleSink } from "mediabunny";
import { signalWaveFixture, repeatedSignalWaveFixture, stereoFlacMd5Fixture } from "./audio-signal-fixture.mjs";

const near = (value, expected, tolerance = 0.000001) => assert.ok(Math.abs(value - expected) < tolerance, value + " != " + expected);
function append(summary, start, ...planes) {
  const plan = summary.plan(start, planes[0].length);
  summary.append(plan, planes.map(plane => plane.slice(plan.frameOffset, plan.frameOffset + plan.count)));
  return plan;
}

test("stereo PCM metrics, exact quiet and impulse positions across packet boundaries", () => {
  const bytes = signalWaveFixture();
  const view = new DataView(bytes.buffer);
  const planes = [0, 1].map(ch => Float32Array.from({ length: 8000 }, (_, i) => view.getInt16(44 + i * 4 + ch * 2, true) / 32768));
  const summary = createAudioSignalSummary(8000, 2);
  for (const [start, end] of [[0, 2400], [2400, 4004], [4004, 6001], [6001, 8000]]) {
    append(summary, start, ...planes.map(plane => plane.subarray(start, end)));
  }
  const r = summary.finish();
  assert.equal(r.decodedFrames, 8000);
  assert.equal(r.gaps, 0);
  const [left, right] = r.channels;
  near(left.peak, 32767 / 32768);
  near(left.rms, Math.sqrt(planes[0].reduce((sum, v) => sum + v * v, 0) / 8000));
  near(left.dc, planes[0].reduce((sum, v) => sum + v, 0) / 8000);
  assert.equal(left.fullScale, 8);
  assert.equal(left.fullScaleRuns, 1);
  assert.equal(left.silenceRuns, 1);
  assert.equal(left.longestSilenceFrames, 2400);
  assert.equal(left.firstSilenceFrame, 0);
  assert.equal(left.impulses, 1);
  assert.equal(left.firstImpulseFrame, 6000);
  assert.equal(right.peak, 0.25);
  assert.equal(right.rms, 0.25);
  assert.equal(right.dc, -0.25);
  assert.equal(right.fullScale, 0);
  assert.equal(right.impulses, 0);
  assert.equal(right.silenceRuns, 0);
  assert.ok(left.waveform.length <= 256);
  assert.equal(Math.max(...left.waveform.map(pair => pair[1])), left.peak);
  assert.equal(Math.min(...left.waveform.map(pair => pair[0])), -0.75);
});

test("timestamp gaps, overlaps and rounding: no invented samples or cross-gap impulse", () => {
  const summary = createAudioSignalSummary(1000, 1);
  append(summary, -5, new Float32Array(10).fill(0));
  append(summary, 6, new Float32Array([0, 0, 0, 1]));
  append(summary, 400, new Float32Array([0, 0, 0]));
  append(summary, 401, new Float32Array(8).fill(0));
  append(summary, 410, new Float32Array(10).fill(0.125));
  const r = summary.finish();
  // One millisecond of jitter snapped; large discontinuity counted, no padding.
  assert.equal(r.firstFrame, 0);
  assert.equal(r.gaps, 1);
  assert.equal(r.gapFrames, 391);
  assert.equal(r.firstGapFrame, 9);
  assert.equal(r.overlaps, 0); // 2-frame rounding tolerance
  assert.ok(r.channels[0].waveform.some(pair => pair === null));
  assert.equal(r.channels[0].impulses, 0);
  const overlaps = createAudioSignalSummary(1000, 1);
  append(overlaps, 0, new Float32Array(50));
  const plan = append(overlaps, 40, new Float32Array(20));
  assert.equal(plan.frameOffset, 10);
  const overlap = overlaps.finish();
  assert.equal(overlap.decodedFrames, 60);
  assert.equal(overlap.overlaps, 1);
  assert.equal(overlap.overlapFrames, 10);
});

test("nonfinite float values are separate from silence and finite metrics", () => {
  const summary = createAudioSignalSummary(1000, 1);
  append(summary, 0, new Float32Array([NaN, Infinity, -Infinity, 0.5, -0.5]));
  const c = summary.finish().channels[0];
  assert.equal(c.finite, 2);
  assert.equal(c.nonFinite, 3);
  assert.equal(c.peak, 0.5);
  assert.equal(c.dc, 0);
  assert.equal(c.rms, 0.5);
  assert.equal(c.silenceRuns, 0);
  assert.equal(c.waveform[0], null);
});

test("window and total copied value caps, adaptive waveform, invalid layouts", () => {
  const summary = createAudioSignalSummary(192000, 8);
  assert.equal(summary.maxFrames, 250000);
  const plan = summary.plan(249990, 500);
  assert.equal(plan.count, 10);
  assert.equal(plan.truncated, true);
  const short = createAudioSignalSummary(1000, 1);
  append(short, 0, new Float32Array(20000).fill(0.25));
  const result = short.finish();
  assert.equal(result.endFrame, 15000);
  assert.equal(result.decodedFrames, 15000);
  assert.ok(result.channels[0].waveform.length <= 256);
  assert.throws(() => createAudioSignalSummary(192001, 2), /192 kHz/);
  assert.throws(() => createAudioSignalSummary(48000, 9), /8 channels/);
  assert.throws(() => short.plan(NaN, 1), /timestamp/);
});

function fakeTrack(overrides = {}) {
  return {
    number: 1, getSampleRate: async () => 1000, getNumberOfChannels: async () => 1,
    getFirstTimestamp: async () => -0.005, getCodec: async () => "pcm-s16",
    canDecode: async () => true, ...overrides,
  };
}
function fakeSample(timestamp, count, value = 0.25, overrides = {}) {
  return {
    sampleRate: 1000, numberOfChannels: 1, timestamp, numberOfFrames: count, closed: false,
    allocationSize: opts => opts.frameCount * 4,
    copyTo: (dst, opts) => { assert.equal(dst.length, opts.frameCount); dst.fill(value); },
    close() { this.closed = true; }, ...overrides,
  };
}
function fakeSink(packets, failure = false) {
  return class {
    async *samples(start, end) {
      assert.equal(start, 0);
      assert.equal(end, 15);
      for (const sample of packets) yield sample;
      if (failure) throw new Error("broken decoder");
    }
  };
}

test("decode window trims preroll and tail, closes every yielded sample", async () => {
  const first = fakeSample(-0.005, 10);
  const tail = fakeSample(0.005, 20000);
  const r = await inspectAudioSignal({ getPrimaryAudioTrack: async () => fakeTrack() }, fakeSink([first, tail]), Infinity);
  assert.equal(r.start, 0);
  assert.equal(r.decodedFrames, 15000);
  assert.equal(r.stop, "sample window limit");
  assert.equal(r.channels[0].dc, 0.25);
  assert.ok(first.closed && tail.closed);
});

test("decoder failure preserves measured prefix; incompatible decoder and empty output fail", async () => {
  const first = fakeSample(0, 100);
  const input = { getPrimaryAudioTrack: async () => fakeTrack() };
  const partial = await inspectAudioSignal(input, fakeSink([first], true), Infinity);
  assert.equal(partial.decodedFrames, 100);
  assert.equal(partial.stop, "decoder or read failure");
  assert.ok(first.closed);
  await assert.rejects(inspectAudioSignal(input, fakeSink([]), Infinity), /No decoded samples/);
  await assert.rejects(inspectAudioSignal({ getPrimaryAudioTrack: async () => fakeTrack({ canDecode: async () => false }) }, fakeSink([]), Infinity), /decoder unavailable/);
});

test("unexpected format change stops before copying the incompatible sample", async () => {
  const first = fakeSample(0, 100);
  const different = fakeSample(0.1, 4, 1, { sampleRate: 2000, copyTo: () => assert.fail("copied mismatched frame") });
  const result = await inspectAudioSignal({ getPrimaryAudioTrack: async () => fakeTrack() }, fakeSink([first, different]), Infinity);
  assert.equal(result.stop, "decoded format change");
  assert.equal(result.decodedFrames, 100);
  assert.ok(first.closed && different.closed);
});

test("decoded-block budget stops and closes the next block", async () => {
  const blocks = Array.from({ length: 2050 }, (_, i) => fakeSample(i / 1000, 1));
  const result = await inspectAudioSignal({ getPrimaryAudioTrack: async () => fakeTrack() }, fakeSink(blocks), Infinity);
  assert.equal(result.stop, "time or decoded-block limit");
  assert.equal(result.blocks, 2048);
  assert.equal(result.decodedFrames, 2048);
  assert.ok(blocks[2048].closed);
  assert.equal(blocks[2049].closed, false);
});

test("selected window starts at the requested track timestamp and clips both boundaries", async () => {
  const first = fakeSample(10.49, 20, 0.5);
  const last = fakeSample(10.51, 1100, 0.25);
  class SeekSink {
    async *samples(start, end) {
      assert.equal(start, 10.5);
      assert.equal(end, 11.5);
      yield first;
      yield last;
    }
  }
  const progress = [];
  const input = { getPrimaryAudioTrack: async () => fakeTrack() };
  const result = await inspectAudioSignal(input, SeekSink, Infinity,
    { mode: "window", startSeconds: 10.5, durationSeconds: 1 }, value => progress.push(value));
  assert.equal(result.scanMode, "window");
  assert.equal(result.start, 10.5);
  assert.equal(result.decodedFrames, 1000);
  assert.equal(result.stop, "window end");
  assert.equal(result.gaps, 0);
  near(result.channels[0].dc, 0.2525);
  assert.equal(progress[0].timestamp, 10.51);
  assert.ok(first.closed && last.closed);
});

test("full-track scan exceeds quick sample limit and caps individual PCM copies", async () => {
  const rate = 8000;
  let maxCopy = 0;
  const sample = fakeSample(0, 2_100_000, 0.25, {
    sampleRate: rate,
    copyTo(dst, opts) {
      maxCopy = Math.max(maxCopy, opts.frameCount);
      assert.equal(dst.length, opts.frameCount);
      dst.fill(0.25);
    },
  });
  const input = { getPrimaryAudioTrack: async () => fakeTrack({ getSampleRate: async () => rate }) };
  class FullSink {
    async *samples(start, end) {
      assert.equal(start, 0);
      assert.equal(end, undefined);
      yield sample;
    }
  }
  const result = await inspectAudioSignal(input, FullSink, Infinity, { mode: "full" });
  assert.equal(result.scanMode, "full");
  assert.equal(result.stop, "iterator ended");
  assert.equal(result.decodedFrames, 2_100_000);
  assert.equal(maxCopy, 2_000_000);
  assert.equal(result.channels[0].dc, 0.25);
  assert.ok(result.channels[0].waveform.length <= 256);
  assert.ok(sample.closed);
});

test("invalid options rejected; extended scan retains a hard timestamp/value cap", async () => {
  const input = { getPrimaryAudioTrack: async () => assert.fail("decoder opened for invalid options") };
  for (const options of [{ mode: "unknown" }, { mode: "window", startSeconds: -1 },
    { mode: "window", startSeconds: null }, { mode: "window", durationSeconds: 301 },
    { mode: "window", durationSeconds: NaN }, { mode: "full", startSeconds: 1 }]) {
    await assert.rejects(inspectAudioSignal(input, fakeSink([]), Infinity, options), /mode|Window/);
  }
  const full = createAudioSignalSummary(192000, 8, { mode: "full" });
  assert.equal(full.maxFrames, 15_000_000);
  const plan = full.plan(full.maxFrames - 10, 100);
  assert.equal(plan.count, 10);
  assert.equal(plan.truncated, true);
});

test("real PCM decoder: 18-second fixture, later window and complete iterator", async () => {
  const file = new Blob([repeatedSignalWaveFixture(18)]);
  for (const [options, expectedFrames, expectedImpulses] of [
    [{ mode: "prefix" }, 120000, 15],
    [{ mode: "window", startSeconds: 16.5, durationSeconds: 1 }, 8000, 1],
    [{ mode: "full" }, 144000, 18],
  ]) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const result = await inspectAudioSignal(input, AudioSampleSink, Infinity, options);
      assert.equal(result.decodedFrames, expectedFrames);
      assert.equal(result.channels[0].impulses, expectedImpulses);
      assert.equal(result.gaps, 0);
      if (options.mode === "full") assert.equal(result.stop, "iterator ended");
      if (options.mode === "window") assert.equal(result.channels[0].firstImpulseFrame, 2000);
    } finally { input.dispose(); }
  }
});

test("native FLAC STREAMINFO, 24-bit stereo MD5 and byte interleaving", async () => {
  const file = Buffer.from(stereoFlacMd5Fixture.data, "base64");
  const info = await readNativeFlacStreamInfo(new Blob([file]), Infinity);
  assert.deepEqual(info, { rate: 48000, channels: 2, bitsPerSample: 24, totalSamples: 48, md5: stereoFlacMd5Fixture.md5 });
  const samples = [-8388608,-8388607,-65537,-256,-1,0,1,255,256,65537,8388606,8388607];
  const planes = [Float32Array.from({ length: 48 }, (_, i) => samples[i % samples.length] / 8388608),
    Float32Array.from({ length: 48 }, (_, i) => samples[(i * 5 + 3) % samples.length] / 8388608)];
  const v = createFlacMd5Verifier(info, spark, 48000, 2, 0);
  for (const [at, end] of [[0, 17], [17, 48]]) {
    v.observeBlock(at, "s32-planar", { at, frameOffset: 0, overlap: 0 });
    v.append(planes.map(plane => plane.subarray(at, end)));
  }
  const finalized = v.finish({ decodedFrames: 48, firstFrame: 0, endFrame: 48, gaps: 0, overlaps: 0 }, "iterator ended");
  assert.equal(finalized.status, "match");
  assert.equal(finalized.actual, stereoFlacMd5Fixture.md5);
  assert.equal(finalized.framesHashed, 48);
  const withId3 = await readNativeFlacStreamInfo(new Blob([Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 0]), file]), Infinity);
  assert.deepEqual(withId3, info);
  assert.equal(await readNativeFlacStreamInfo(new Blob(["not flac"]), Infinity), null);
  assert.match((await readNativeFlacStreamInfo(new Blob([file.subarray(0, 30)]), Infinity)).error, /STREAMINFO/);
});

test("non-byte-aligned source, bounded incremental hashing, mismatch and partial results", () => {
  // 12-bit samples, signed extension into two little-endian bytes. More
  // than the verifier scratch buffer to exercise incremental hashing.
  const count = 40000;
  const samples = Float32Array.from({ length: count }, (_, i) => ((i % 4096) - 2048) / 2048);
  const bytes = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) bytes.writeInt16LE(samples[i] * 2048, i * 2);
  const info = { rate: 48000, channels: 1, bitsPerSample: 12, totalSamples: count, md5: createHash("md5").update(bytes).digest("hex") };
  const fullResult = { decodedFrames: count, firstFrame: 0, endFrame: count, gaps: 0, overlaps: 0 };
  const checked = createFlacMd5Verifier(info, spark, 48000, 1, 0);
  checked.observeBlock(0, "f32-planar", { at: 0, frameOffset: 0, overlap: 0 });
  checked.append([samples]);
  assert.equal(checked.finish(fullResult, "iterator ended").status, "match");
  const different = createFlacMd5Verifier({ ...info, md5: "f".repeat(32) }, spark, 48000, 1, 0);
  different.append([samples]);
  assert.equal(different.finish(fullResult, "iterator ended").status, "mismatch");
  const partial = createFlacMd5Verifier(info, spark, 48000, 1, 0);
  partial.append([samples.subarray(0, 120)]);
  const incomplete = partial.finish({ ...fullResult, decodedFrames: 120, endFrame: 120 }, "time limit");
  assert.equal(incomplete.status, "inconclusive");
  assert.equal(incomplete.actual, undefined);
  assert.equal(incomplete.framesHashed, 120);
});

test("unavailable or inconclusive FLAC never produces a mismatch claim", () => {
  const info = { rate: 48000, channels: 1, bitsPerSample: 24, totalSamples: 1, md5: "f".repeat(32) };
  const result = { decodedFrames: 1, firstFrame: 0, endFrame: 1, gaps: 0, overlaps: 0 };
  for (const unavailable of [null, { ...info, md5: "0".repeat(32) }, { ...info, totalSamples: 0 },
    { ...info, bitsPerSample: 32 }, { ...info, rate: 44100 }]) {
    const v = createFlacMd5Verifier(unavailable, spark, 48000, 1, 0);
    assert.equal(v.finish(result, "iterator ended").status, "unavailable");
  }
  const lowPrecision = createFlacMd5Verifier(info, spark, 48000, 1, 0);
  lowPrecision.observeBlock(0, "s16-planar", { at: 0, frameOffset: 0, overlap: 0 });
  assert.equal(lowPrecision.finish(result, "iterator ended").status, "inconclusive");
  const offGrid = createFlacMd5Verifier(info, spark, 48000, 1, 0);
  offGrid.append([new Float32Array([2 ** -24])]);
  assert.equal(offGrid.finish(result, "iterator ended").status, "inconclusive");
  const discontinuous = createFlacMd5Verifier(info, spark, 48000, 1, 0);
  discontinuous.observeBlock(1, "f32", { at: 0, frameOffset: 0, overlap: 0 });
  assert.equal(discontinuous.finish(result, "iterator ended").status, "inconclusive");
});
