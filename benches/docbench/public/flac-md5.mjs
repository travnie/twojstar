// RFC 9639: MD5 of signed, byte-aligned, little-endian interleaved PCM.
// No raw PCM retained; f32-normalized samples must lie exactly on the source
// integer grid. This is a decoded checksum, not a compressed-frame audit.
const FLAC_MD5_BUFFER = 64 * 1024;
const FLAC_PCM_PRECISION = new Map([["u8", 8], ["s16", 16], ["s32", 32], ["f32", 24]]);

export function createFlacMd5Verifier(info, spark, rate, channels, firstTimestamp) {
  const expected = info?.md5;
  const bits = info?.bitsPerSample;
  const declaredFrames = info?.totalSamples;
  const base = {
    ...(expected ? { expected } : {}),
    ...(bits !== undefined ? { bitsPerSample: bits } : {}),
    ...(declaredFrames !== undefined ? { declaredFrames } : {}),
  };
  let reason = info?.error || (!info ? "Native FLAC STREAMINFO required." : "");
  if (!reason && (!expected || /^0{32}$/u.test(expected))) reason = "STREAMINFO MD5 not set.";
  if (!reason && !declaredFrames) reason = "STREAMINFO sample count unknown.";
  if (!reason && (bits < 4 || bits > 24)) reason = "Exact decoded checksum supports 4–24-bit FLAC.";
  if (!reason && (info.rate !== rate || info.channels !== channels || firstTimestamp !== 0)) reason = "Decoder layout or start differs from STREAMINFO.";
  if (!reason && !spark?.ArrayBuffer) reason = "MD5 reader unavailable.";
  let status = reason ? "unavailable" : "";
  let hash;
  try {
    if (!reason) hash = new spark.ArrayBuffer();
  } catch {
    status = "unavailable";
    reason = "MD5 reader unavailable.";
  }

  const scale = 2 ** (bits - 1);
  const bytesPerSample = Math.ceil(bits / 8);
  const buffer = hash ? new Uint8Array(FLAC_MD5_BUFFER) : null;
  let cursor = 0;
  let framesHashed = 0;

  function fail(message) {
    if (!reason) {
      status = "inconclusive";
      reason = message;
    }
  }

  function flush() {
    if (cursor) hash.append(buffer.slice(0, cursor).buffer);
    cursor = 0;
  }

  function observeBlock(frame, format, position) {
    if (reason) return;
    if (frame !== framesHashed || position.frameOffset !== 0 || position.at !== frame || position.overlap) {
      fail("Decoded timestamps or sample trimming prevent exact checksum.");
      return;
    }
    const precision = FLAC_PCM_PRECISION.get(typeof format === "string" ? format.replace(/-planar$/u, "") : "");
    if (!precision || precision < bits) fail("Decoder output precision is insufficient.");
  }

  function append(planes) {
    if (reason || !planes.length) return;
    try {
      const count = planes[0].length;
      if (framesHashed + count > declaredFrames) {
        fail("Decoded sample count exceeds STREAMINFO.");
        return;
      }
      for (let frame = 0; frame < count; frame++) {
        for (let ch = 0; ch < channels; ch++) {
          const value = planes[ch][frame] * scale;
          // Float32 can represent signed integers through 24 bits exactly
          // when normalized by a power of two. Never round suspect samples.
          if (!Number.isInteger(value) || value < -scale || value >= scale) {
            fail("Decoded PCM is not exactly representable at source bit depth.");
            return;
          }
          if (cursor + bytesPerSample > buffer.length) flush();
          for (let byte = 0; byte < bytesPerSample; byte++) buffer[cursor++] = (value >> (byte * 8)) & 255;
        }
        framesHashed++;
      }
    } catch {
      fail("Decoded MD5 calculation failed.");
    }
  }

  function finish(result, stop) {
    if (!reason && (stop !== "iterator ended" || framesHashed !== declaredFrames
        || result.decodedFrames !== declaredFrames || result.firstFrame !== 0
        || result.endFrame !== declaredFrames || result.gaps || result.overlaps)) {
      fail("Incomplete or discontinuous decoded coverage; checksum not compared.");
    }
    if (!reason) {
      try {
        flush();
        const actual = hash.end();
        return { ...base, framesHashed, actual, status: actual === expected ? "match" : "mismatch" };
      } catch {
        fail("Decoded MD5 calculation failed.");
      }
    }
    return { ...base, framesHashed, status, reason };
  }

  return { observeBlock, append, finish };
}
