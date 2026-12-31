import { inspectFramedAudioIntegrity } from "./framed-audio-integrity.mjs";
import { inspectMp4Integrity } from "./mp4-integrity.mjs";

// Structural checks only: Ogg, RIFF/WAVE, framed audio and ISO BMFF.
// Preserve unknown chunks and never change or decode the input.
const AUDIO_INTEGRITY_BYTES = 2 * 1024 * 1024;
const AUDIO_INTEGRITY_ITEMS = 256;
const AUDIO_INTEGRITY_MS = 750;

function fourCC(view, offset) {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1),
    view.getUint8(offset + 2), view.getUint8(offset + 3));
}

function oggCrcTable() {
  return Array.from({ length: 256 }, (_, i) => {
    let crc = i << 24;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ ((crc & 0x80000000) ? 0x04c11db7 : 0)) >>> 0;
    }
    return crc;
  });
}

function oggPageCrc(bytes, offset, length, table) {
  let crc = 0;
  for (let i = 0; i < length; i++) {
    const byte = i >= 22 && i < 26 ? 0 : bytes.at(offset + i);
    crc = ((crc << 8) ^ table.at(((crc >>> 24) ^ byte) & 255)) >>> 0;
  }
  return crc;
}

async function inspectOggIntegrity(file, deadline) {
  const bytes = new Uint8Array(await file.slice(0, AUDIO_INTEGRITY_BYTES).arrayBuffer());
  const view = new DataView(bytes.buffer);
  const table = oggCrcTable();
  const sequences = new Map();
  let offset = 0;
  let pages = 0;
  let crcErrors = 0;
  let firstCrcError = -1;
  let sequenceErrors = 0;
  let failure = "";
  let limited = false;
  while (offset < file.size) {
    if (pages >= AUDIO_INTEGRITY_ITEMS || performance.now() >= deadline) {
      limited = true;
      break;
    }
    if (offset + 27 > file.size) {
      failure = `Incomplete page header or trailing bytes at byte ${offset}`;
      break;
    }
    if (offset + 27 > bytes.length) {
      limited = true;
      break;
    }
    if (fourCC(view, offset) !== "OggS") {
      failure = `Unexpected bytes at page boundary ${offset}`;
      break;
    }
    if (view.getUint8(offset + 4) !== 0) {
      failure = `Unsupported Ogg page version at byte ${offset}`;
      break;
    }
    const segments = view.getUint8(offset + 26);
    const headerEnd = offset + 27 + segments;
    if (headerEnd > file.size) {
      failure = `Truncated segment table at byte ${offset}`;
      break;
    }
    if (headerEnd > bytes.length) {
      limited = true;
      break;
    }
    let end = headerEnd;
    for (let i = offset + 27; i < headerEnd; i++) end += view.getUint8(i);
    if (end > file.size) {
      failure = `Truncated page payload at byte ${offset}`;
      break;
    }
    if (end > bytes.length) {
      limited = true;
      break;
    }
    const expected = view.getUint32(offset + 22, true);
    if (oggPageCrc(bytes, offset, end - offset, table) !== expected) {
      crcErrors++;
      if (firstCrcError < 0) firstCrcError = offset;
      // A damaged header cannot establish the serial or sequence number.
      sequences.clear();
    } else {
      const serial = view.getUint32(offset + 14, true);
      const sequence = view.getUint32(offset + 18, true);
      const previous = sequences.get(serial);
      if (previous !== undefined && sequence !== ((previous.sequence + 1) >>> 0)) sequenceErrors++;
      sequences.set(serial, { sequence, eos: Boolean(view.getUint8(offset + 5) & 4) });
    }
    pages++;
    offset = end;
  }
  const missingEos = offset === file.size && !failure && !crcErrors
    ? [...sequences.values()].filter(stream => !stream.eos).length : null;
  return [
    ["Ogg scan", `${pages} complete pages · ${offset} of ${file.size} bytes · ${failure ? "stopped" : limited ? "prefix (limit)" : "end reached"}`],
    ["Ogg page CRC", `${crcErrors} CRC mismatch${crcErrors === 1 ? "" : "es"} in ${pages} checked pages${crcErrors ? ` · first at byte ${firstCrcError}` : ""}`],
    ["Ogg sequence", `${sequenceErrors} sequence ${sequenceErrors === 1 ? "discontinuity" : "discontinuities"} between adjacent verified pages per stream`],
    ...(missingEos ? [["Ogg end warning", `${missingEos} logical streams without final EOS flag`]] : []),
    ...(failure ? [["Ogg boundary warning", failure]] : []),
  ];
}

async function inspectWaveIntegrity(file, deadline) {
  const header = new DataView(await file.slice(0, 12).arrayBuffer());
  const declaredEnd = header.getUint32(4, true) + 8;
  const end = Math.min(file.size, declaredEnd);
  let offset = 12;
  let count = 0;
  let formatCount = 0;
  let dataCount = 0;
  let alignment = 0;
  let dataSize = 0;
  let failure = "";
  const bounds = declaredEnd > file.size ? `RIFF declares ${declaredEnd - file.size} bytes beyond EOF`
    : declaredEnd < file.size ? `${file.size - declaredEnd} bytes outside declared RIFF` : "RIFF size matches file";
  while (offset < end && count < AUDIO_INTEGRITY_ITEMS && performance.now() < deadline) {
    if (offset + 8 > end) {
      failure = `Incomplete chunk header at byte ${offset}`;
      break;
    }
    const chunk = new DataView(await file.slice(offset, offset + 8).arrayBuffer());
    const type = fourCC(chunk, 0);
    const size = chunk.getUint32(4, true);
    const dataStart = offset + 8;
    const next = dataStart + size + (size % 2);
    if (next > end) {
      failure = `Chunk at byte ${offset} extends beyond RIFF or file (including padding)`;
      break;
    }
    if (type === "fmt ") {
      formatCount++;
      if (size < 16) {
        failure = `Short format chunk at byte ${offset}`;
        break;
      }
      const fmt = new DataView(await file.slice(dataStart, dataStart + Math.min(size, 40)).arrayBuffer());
      let tag = fmt.getUint16(0, true);
      // WAVE_FORMAT_EXTENSIBLE: restrict alignment checks to the known PCM
      // and IEEE-float subformat GUID family; do not infer unknown codecs.
      if (tag === 0xfffe) {
        if (size < 40 || fmt.getUint16(16, true) < 22 || fmt.getUint16(16, true) > size - 18) {
          failure = "Incomplete WAVE extensible format fields";
          break;
        }
        if (fmt.getUint32(28, false) === 0x00001000
            && fmt.getUint32(32, false) === 0x800000aa
            && fmt.getUint32(36, false) === 0x00389b71) tag = fmt.getUint32(24, true);
      }
      if (tag === 1 || tag === 3) {
        const channels = fmt.getUint16(2, true);
        const bits = fmt.getUint16(14, true);
        const block = fmt.getUint16(12, true);
        if (!channels || !bits || block !== channels * Math.ceil(bits / 8)) {
          failure = "PCM/float block alignment disagrees with sample size or channel count";
          break;
        }
        alignment = block;
      }
    } else if (type === "data") {
      dataCount++;
      dataSize = size;
    }
    count++;
    offset = next;
  }
  const complete = !failure && offset === end && declaredEnd >= 12;
  if (declaredEnd < 12) failure = "RIFF size does not cover the WAVE identifier";
  const result = [
    ["WAVE scan", `${count} top-level chunks · ${failure ? "stopped" : complete ? (declaredEnd > file.size ? "file boundary reached" : "declared boundary reached") : "partial (limit)"} · headers only`],
    ["WAVE bounds", bounds],
  ];
  if (failure) result.push(["WAVE boundary warning", failure]);
  else if (complete && formatCount === 1 && dataCount === 1 && alignment) {
    result.push(["WAVE sample alignment", dataSize % alignment
      ? `${dataSize % alignment} byte${dataSize % alignment === 1 ? "" : "s"} outside complete PCM/float frames` : "Declared data size is frame-aligned"]);
  }
  return result;
}

export async function audioIntegrityFields(file, marker) {
  const deadline = performance.now() + AUDIO_INTEGRITY_MS;
  if (marker.slice(4, 8) === "ftyp") return inspectMp4Integrity(file, deadline);
  if (marker.startsWith("OggS")) return inspectOggIntegrity(file, deadline);
  if (marker.startsWith("RIFF") && marker.slice(8, 12) === "WAVE") {
    return inspectWaveIntegrity(file, deadline);
  }
  if (marker.startsWith("fLaC") || marker.startsWith("ID3")
      || marker.charCodeAt(0) === 255 && (marker.charCodeAt(1) & 0xe0) === 0xe0) {
    return inspectFramedAudioIntegrity(file, deadline);
  }
  return [];
}
