const MAX_VIDEO_DIAGNOSTIC_TRACKS = 4;
const VIDEO_PACKET_TARGET = 256;
const VIDEO_PACKET_LIMIT = 288; // bounded lookahead for decode-order reordering
const VIDEO_DIAGNOSTIC_TIME_MS = 1500;

function validGeometry(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export async function sampleVideoTiming(track, EncodedPacketSink, deadline) {
  const sink = new EncodedPacketSink(track);
  const options = { metadataOnly: true, skipLiveWait: true };
  const timestamps = new Set();
  let packetCount = 0;
  let keyCount = 0;
  let maxTimestamp = -Infinity;
  let status = "end reached";
  let packet = await sink.getFirstPacket(options);
  while (true) {
    // Include the time spent awaiting a packet, even when it signals EOF.
    if (performance.now() >= deadline) {
      status = "time limit";
      break;
    }
    if (!packet) break;
    // Decode order may differ from presentation order. Once a later PTS
    // arrives, finish the sampled prefix. Never scan indefinitely for it.
    if (packetCount >= VIDEO_PACKET_TARGET && packet.timestamp > maxTimestamp) {
      status = "prefix";
      break;
    }
    timestamps.add(packet.timestamp);
    maxTimestamp = Math.max(maxTimestamp, packet.timestamp);
    packetCount++;
    if (packet.type === "key") keyCount++;
    if (packetCount >= VIDEO_PACKET_LIMIT) {
      status = "packet limit";
      break;
    }
    packet = await sink.getNextPacket(packet, options);
  }
  const pts = [...timestamps].sort((a, b) => a - b);
  const sample = `${packetCount} packet${packetCount === 1 ? "" : "s"} · ${keyCount} key-marked · ${pts.length} distinct PTS · ${status}`;
  if (status === "packet limit" || status === "time limit") {
    return { sample, timing: "Unavailable (sampling limit)" };
  }
  if (pts.length < 2) {
    return { sample, timing: "Unavailable (fewer than two distinct timestamps)" };
  }
  const span = pts.at(-1) - pts[0];
  const fps = (pts.length - 1) / span;
  const gaps = pts.slice(1).map((value, index) => (value - pts.at(index)) * 1000);
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(span)
      || gaps.some(gap => !Number.isFinite(gap) || gap <= 0)) {
    return { sample, timing: "Unavailable (invalid timestamp span)" };
  }
  const min = Math.min(...gaps).toFixed(2);
  const max = Math.max(...gaps).toFixed(2);
  // PTS cadence, not declared FPS or a claim that the file is CFR/VFR.
  return { sample, timing: `${fps.toFixed(2)} fps (sampled PTS) · ${min === max ? min : min + "–" + max} ms gaps` };
}

export async function videoDiagnosticFields(tracks, EncodedPacketSink) {
  const videoTracks = tracks.filter(track => track.isVideoTrack());
  if (!videoTracks.length) return [];
  const deadline = performance.now() + VIDEO_DIAGNOSTIC_TIME_MS;
  const result = [];
  for (const track of videoTracks.slice(0, MAX_VIDEO_DIAGNOSTIC_TRACKS)) {
    const label = `Video ${track.number}`;
    try {
      const width = await track.getCodedWidth();
      const height = await track.getCodedHeight();
      const sar = await track.getPixelAspectRatio();
      const flip = await track.getFlip();
      const geometry = [
        validGeometry(width) && validGeometry(height) ? `coded ${width} × ${height}` : "",
        validGeometry(sar.num) && validGeometry(sar.den) ? `pixel aspect ${sar.num}:${sar.den}` : "",
        flip ? "horizontal flip after rotation" : "",
      ].filter(Boolean).join(" · ");
      if (geometry) result.push([`${label} geometry`, geometry]);
    } catch {
      // Additional properties must not replace the primary track inventory.
    }
    if (performance.now() >= deadline) {
      result.push([`${label} timing`, "Unavailable (sampling time limit)"]);
      continue;
    }
    try {
      const { sample, timing } = await sampleVideoTiming(track, EncodedPacketSink, deadline);
      result.push([`${label} timing`, timing], [`${label} sample`, sample]);
    } catch {
      result.push([`${label} timing`, "Unavailable (parser or read limit)"]);
    }
  }
  if (videoTracks.length > MAX_VIDEO_DIAGNOSTIC_TRACKS) {
    result.push(["Video diagnostics", `First ${MAX_VIDEO_DIAGNOSTIC_TRACKS} listed video tracks only`]);
  }
  return result;
}
