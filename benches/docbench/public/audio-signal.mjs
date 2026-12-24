// Decoded PCM diagnostics, not a damage classifier. No playback or file writes.
const AUDIO_SIGNAL_LIMITS = Object.freeze({
  seconds: 15,
  values: 2_000_000,
  channels: 8,
  rate: 192_000,
  buckets: 256,
  blocks: 2048,
  silenceLevel: 0.001,
  silenceSeconds: 0.25,
  fullScale: 0.999,
  impulseJump: 0.45,
  impulseNeighbors: 0.1,
});

function signalChannel() {
  const minimum = new Float32Array(AUDIO_SIGNAL_LIMITS.buckets).fill(Infinity);
  const maximum = new Float32Array(AUDIO_SIGNAL_LIMITS.buckets).fill(-Infinity);
  return {
    minimum, maximum, peak: 0, sum: 0, squares: 0, finite: 0, nonFinite: 0,
    fullScale: 0, fullScaleRun: 0, fullScaleRuns: 0,
    silentRun: 0, silenceRuns: 0, longestSilence: 0, firstSilenceFrame: null,
    previous: null, beforePrevious: null, impulses: 0, firstImpulseFrame: null,
  };
}

function signalEndRuns(channel, silenceMinimum, frame) {
  if (channel.fullScaleRun >= 3) channel.fullScaleRuns++;
  if (channel.silentRun >= silenceMinimum) {
    channel.silenceRuns++;
    channel.longestSilence = Math.max(channel.longestSilence, channel.silentRun);
    channel.firstSilenceFrame ??= frame - channel.silentRun;
  }
  channel.fullScaleRun = 0;
  channel.silentRun = 0;
}

function signalBreak(channel, silenceMinimum, frame) {
  signalEndRuns(channel, silenceMinimum, frame);
  channel.previous = null;
  channel.beforePrevious = null;
}

function signalValue(channel, value, frame, bucket, silenceMinimum) {
  if (!Number.isFinite(value)) {
    channel.nonFinite++;
    signalBreak(channel, silenceMinimum, frame);
    return;
  }
  const magnitude = Math.abs(value);
  channel.finite++;
  channel.peak = Math.max(channel.peak, magnitude);
  channel.sum += value;
  channel.squares += value * value;
  channel.minimum[bucket] = Math.min(channel.minimum[bucket], value);
  channel.maximum[bucket] = Math.max(channel.maximum[bucket], value);
  if (magnitude >= AUDIO_SIGNAL_LIMITS.fullScale) {
    channel.fullScale++;
    channel.fullScaleRun++;
  } else {
    if (channel.fullScaleRun >= 3) channel.fullScaleRuns++;
    channel.fullScaleRun = 0;
  }
  if (magnitude <= AUDIO_SIGNAL_LIMITS.silenceLevel) channel.silentRun++;
  else {
    if (channel.silentRun >= silenceMinimum) {
      channel.silenceRuns++;
      channel.longestSilence = Math.max(channel.longestSilence, channel.silentRun);
      channel.firstSilenceFrame ??= frame - channel.silentRun;
    }
    channel.silentRun = 0;
  }
  // An isolated one-sample excursion relative to similar neighbors.
  // Percussive transients and legitimate signals can also trigger it.
  const a = channel.beforePrevious;
  const b = channel.previous;
  if (a !== null && b !== null
      && Math.abs(a - value) <= AUDIO_SIGNAL_LIMITS.impulseNeighbors
      && Math.abs(b - a) >= AUDIO_SIGNAL_LIMITS.impulseJump
      && Math.abs(b - value) >= AUDIO_SIGNAL_LIMITS.impulseJump) {
    channel.impulses++;
    channel.firstImpulseFrame ??= frame - 1;
  }
  channel.beforePrevious = b;
  channel.previous = value;
}

// Timestamp-aligned, adaptive min/max envelope. Merge adjacent buckets
// when coverage grows; never retain decoded PCM between packets.
export function createAudioSignalSummary(rate, channelCount) {
  if (!Number.isInteger(rate) || rate < 1 || rate > AUDIO_SIGNAL_LIMITS.rate
      || !Number.isInteger(channelCount) || channelCount < 1 || channelCount > AUDIO_SIGNAL_LIMITS.channels) {
    throw new Error("Audio signal analysis supports up to 192 kHz and 8 channels.");
  }
  const maxFrames = Math.min(rate * AUDIO_SIGNAL_LIMITS.seconds, Math.floor(AUDIO_SIGNAL_LIMITS.values / channelCount));
  const channels = Array.from({ length: channelCount }, signalChannel);
  const silenceMinimum = Math.ceil(rate * AUDIO_SIGNAL_LIMITS.silenceSeconds);
  const jitter = Math.max(2, Math.ceil(rate / 1000));
  let bucketFrames = 1;
  let endFrame = 0;
  let firstFrame = null;
  let decodedFrames = 0;
  let gaps = 0;
  let gapFrames = 0;
  let firstGapFrame = null;
  let overlaps = 0;
  let overlapFrames = 0;
  let finished = false;

  function growEnvelope(until) {
    while (Math.ceil(until / bucketFrames) > AUDIO_SIGNAL_LIMITS.buckets) {
      const midpoint = AUDIO_SIGNAL_LIMITS.buckets / 2;
      for (const { minimum, maximum } of channels) {
        for (let i = 0; i < midpoint; i++) {
          minimum[i] = Math.min(minimum[i * 2], minimum[i * 2 + 1]);
          maximum[i] = Math.max(maximum[i * 2], maximum[i * 2 + 1]);
        }
        minimum.fill(Infinity, midpoint);
        maximum.fill(-Infinity, midpoint);
      }
      bucketFrames *= 2;
    }
  }

  // Plan the copy before allocating. Small timestamp rounding differences
  // are snapped to the preceding decoded frame; larger overlaps are skipped.
  function plan(frame, frameCount) {
    if (!Number.isSafeInteger(frame) || !Number.isSafeInteger(frameCount) || frameCount < 1) {
      throw new Error("Invalid decoded audio timestamp or frame count.");
    }
    let startFrame = frame;
    if (firstFrame !== null && Math.abs(startFrame - endFrame) <= jitter) startFrame = endFrame;
    const frameOffset = Math.min(frameCount, Math.max(0, -startFrame, endFrame - startFrame));
    const at = startFrame + frameOffset;
    const count = Math.max(0, Math.min(frameCount - frameOffset, maxFrames - at));
    return { at, count, frameOffset, truncated: at + count >= maxFrames,
      overlap: firstFrame === null ? 0 : Math.min(frameCount, Math.max(0, endFrame - startFrame)) };
  }

  function append(position, planes) {
    if (finished) throw new Error("Audio signal summary is finished.");
    const { at, count, overlap } = position;
    if (overlap) {
      overlaps++;
      overlapFrames += overlap;
      for (const channel of channels) signalBreak(channel, silenceMinimum, endFrame);
    }
    if (!count) return;
    if (at < endFrame || at + count > maxFrames || planes.length !== channelCount
        || planes.some(plane => plane.length !== count)) throw new Error("Invalid audio sample window.");
    if (firstFrame !== null && at > endFrame) {
      gaps++;
      gapFrames += at - endFrame;
      firstGapFrame ??= endFrame;
      for (const channel of channels) signalBreak(channel, silenceMinimum, endFrame);
    }
    firstFrame ??= at;
    growEnvelope(at + count);
    for (let ch = 0; ch < channelCount; ch++) {
      const channel = channels[ch];
      const plane = planes[ch];
      for (let i = 0; i < count; i++) {
        const frame = at + i;
        signalValue(channel, plane[i], frame, Math.floor(frame / bucketFrames), silenceMinimum);
      }
    }
    decodedFrames += count;
    endFrame = at + count;
  }

  function finish() {
    if (finished) throw new Error("Audio signal summary is finished.");
    finished = true;
    const length = Math.ceil(endFrame / bucketFrames);
    return {
      rate, decodedFrames, firstFrame, endFrame, bucketFrames,
      gaps, gapFrames, firstGapFrame, overlaps, overlapFrames,
      channels: channels.map(channel => {
        signalEndRuns(channel, silenceMinimum, endFrame);
        return {
          peak: channel.finite ? channel.peak : null,
          rms: channel.finite ? Math.sqrt(channel.squares / channel.finite) : null,
          dc: channel.finite ? channel.sum / channel.finite : null,
          finite: channel.finite, nonFinite: channel.nonFinite,
          fullScale: channel.fullScale, fullScaleRuns: channel.fullScaleRuns,
          silenceRuns: channel.silenceRuns, longestSilenceFrames: channel.longestSilence,
          firstSilenceFrame: channel.firstSilenceFrame,
          impulses: channel.impulses, firstImpulseFrame: channel.firstImpulseFrame,
          waveform: Array.from({ length }, (_, i) => Number.isFinite(channel.minimum[i])
            ? [channel.minimum[i], channel.maximum[i]] : null),
        };
      }),
    };
  }
  return { maxFrames, plan, append, finish };
}

// Decode only the primary track. The caller owns Input and its range budget.
// WebCodecs may buffer a few packets internally; worker timeout is the hard stop.
export async function inspectAudioSignal(input, AudioSampleSink, deadline) {
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new Error("No supported audio track found.");
  const [rate, channelCount, firstTimestamp, codec] = await Promise.all([
    track.getSampleRate(), track.getNumberOfChannels(), track.getFirstTimestamp(), track.getCodec(),
  ]);
  if (!Number.isFinite(firstTimestamp)) throw new Error("Audio track timestamp is unavailable.");
  const start = Math.max(0, firstTimestamp);
  const summary = createAudioSignalSummary(rate, channelCount);
  if (!await track.canDecode()) throw new Error("Audio decoder unavailable for this codec in this browser.");
  if (performance.now() >= deadline) throw new Error("Audio signal analysis reached its time limit.");
  const sink = new AudioSampleSink(track);
  let stop = "iterator ended";
  let blocks = 0;
  try {
    // Limit sample copies to the exact window. Iterator can return whole packets
    // straddling its timestamp bounds, so do not equate packet span with coverage.
    for await (const sample of sink.samples(start, start + summary.maxFrames / rate)) {
      try {
        if (performance.now() >= deadline || blocks >= AUDIO_SIGNAL_LIMITS.blocks) {
          stop = "time or decoded-block limit";
          break;
        }
        blocks++;
        if (sample.sampleRate !== rate || sample.numberOfChannels !== channelCount) {
          stop = "decoded format change";
          break;
        }
        const frame = Math.round((sample.timestamp - start) * rate);
        const position = summary.plan(frame, sample.numberOfFrames);
        const planes = [];
        if (position.count) {
          for (let ch = 0; ch < channelCount; ch++) {
            const options = { planeIndex: ch, format: "f32-planar", frameOffset: position.frameOffset, frameCount: position.count };
            if (sample.allocationSize(options) !== position.count * 4) throw new Error("Unexpected audio sample allocation size.");
            const plane = new Float32Array(position.count);
            sample.copyTo(plane, options);
            planes.push(plane);
          }
        }
        summary.append(position, planes);
        if (position.truncated) {
          stop = "sample window limit";
          break;
        }
      } finally {
        sample.close();
      }
    }
  } catch {
    // Preserve already measured samples, but never label a decoder failure as
    // completion (or infer exact damaged bytes from a decoder exception).
    stop = "decoder or read failure";
  }
  if (performance.now() >= deadline && stop === "iterator ended") stop = "time limit";
  const result = summary.finish();
  if (!result.decodedFrames) throw new Error("No decoded samples (" + stop + ").");
  return { ...result, start, codec: codec || "unknown", track: track.number, stop, blocks, maxFrames: summary.maxFrames };
}
