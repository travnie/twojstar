// Bounded raw MPEG Layer III / native FLAC structural inspection.
// No resync-based recovery or payload decoding. Explicit index-count repair below.
const FRAMED_AUDIO_BYTES = 2 * 1024 * 1024;
const FRAMED_AUDIO_ITEMS = 256;
const ID3_HEADER_LIMIT = 16;
const MP3_TAIL_LIMIT = 16;
const MP3_TAG_ITEM_LIMIT = 256;
const MP3_GAP_LIMIT = 64 * 1024;
const MP3_TAIL_READ_LIMIT = 1024 * 1024;
const MP3_TAIL_READ_WINDOW = 16 * 1024;
const MP3_REPAIR_BYTES = 512 * 1024 * 1024;
const MP3_REPAIR_FRAMES = 2_000_000;
const MP3_REPAIR_TIMEOUT = 60_000;

const mp3Rates = [44100, 48000, 32000];
const mp3Mpeg1Kbps = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mp3LowKbps = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const flacBlockSizes = [0, 192, 576, 1152, 2304, 4608, 0, 0, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768];

function audioAscii(bytes, start, length) {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

async function audioRead(file, start, length) {
  return new Uint8Array(await file.slice(start, start + length).arrayBuffer());
}

function id3Size(header) {
  const size = header.subarray(6, 10);
  return size.length === 4 && size.every(byte => byte < 128)
    ? size.reduce((value, byte) => value * 128 + byte, 0) : null;
}

async function leadingId3(file, deadline) {
  let offset = 0;
  let tags = 0;
  let warning = "";
  let limited = false;
  let header;
  while (tags <= ID3_HEADER_LIMIT) {
    if (performance.now() >= deadline) {
      limited = true;
      break;
    }
    header = await audioRead(file, offset, 10);
    if (audioAscii(header, 0, 3) !== "ID3") break;
    if (tags >= ID3_HEADER_LIMIT) {
      limited = true;
      break;
    }
    const version = header.at(3);
    const size = id3Size(header);
    if (header.length !== 10 || size === null) {
      warning = `Incomplete or non-synchsafe ID3v2 header at byte ${offset}`;
      break;
    }
    if (version < 2 || version > 4 || header.at(4) === 255) {
      warning = `Unsupported ID3v2 version at byte ${offset}`;
      break;
    }
    const hasFooter = version === 4 && Boolean(header.at(5) & 16);
    const end = offset + 10 + size + (hasFooter ? 10 : 0);
    if (end > file.size) {
      warning = `ID3v2 extent at byte ${offset} exceeds file by ${end - file.size} bytes`;
      break;
    }
    if (hasFooter) {
      const footer = await audioRead(file, end - 10, 10);
      if (audioAscii(footer, 0, 3) !== "3DI" || header.subarray(3).some((byte, i) => byte !== footer.at(i + 3))) {
        warning = `ID3v2 footer mismatch at byte ${end - 10}`;
        break;
      }
    }
    tags++;
    offset = end;
  }
  const fields = [];
  if (tags) fields.push(["ID3v2 bounds", `${tags} leading tag${tags === 1 ? "" : "s"} · ${offset} bytes skipped; contents not checked`]);
  if (warning) fields.push(["ID3v2 warning", warning]);
  if (limited) fields.push(["ID3v2 scan", "Partial (limit)"]);
  return { offset, header, fields, stopped: Boolean(warning || limited) };
}

function mp3Header(bytes, offset) {
  if (offset + 4 > bytes.length || bytes.at(offset) !== 255 || (bytes.at(offset + 1) & 0xe0) !== 0xe0) return null;
  const second = bytes.at(offset + 1);
  const third = bytes.at(offset + 2);
  const fourth = bytes.at(offset + 3);
  const version = (second >> 3) & 3;
  const layer = (second >> 1) & 3;
  const bitrate = third >> 4;
  const rate = (third >> 2) & 3;
  if (version === 1 || layer === 0 || bitrate === 15 || rate === 3 || (fourth & 3) === 2) return null;
  if (layer !== 1 || bitrate === 0) return { unsupported: layer !== 1 ? "MPEG Layer I/II" : "free-format bitrate" };
  const sampleRate = mp3Rates.at(rate) / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const kbps = (version === 3 ? mp3Mpeg1Kbps : mp3LowKbps).at(bitrate);
  const size = Math.floor((version === 3 ? 144000 : 72000) * kbps / sampleRate) + ((third >> 1) & 1);
  const crcMarked = !(second & 1);
  const mono = (fourth >> 6) === 3;
  const sideInfo = version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  if (size < 4 + sideInfo + (crcMarked ? 2 : 0)) return null;
  return { version, sampleRate, size, crcMarked, sideInfo };
}

// MPEG Layer III protection: header low 16 bits, then side information.
// The main data (including the bit reservoir) is outside this CRC.
function mp3ProtectedCrcMatches(bytes, offset, header) {
  let crc = 0xffff;
  const update = byte => {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x8005 : 0)) & 0xffff;
  };
  update(bytes[offset + 2]);
  update(bytes[offset + 3]);
  for (let i = offset + 6; i < offset + 6 + header.sideInfo; i++) update(bytes[i]);
  return crc === (bytes[offset + 4] * 256 + bytes[offset + 5]);
}

// RFC 3119 §2: main_data_begin references the concatenated main-data slots,
// excluding frame headers, CRCs and side information. Inspect declarations only.
function mp3MainDataDeclaration(bytes, offset, header) {
  const fullRate = header.version === 3;
  const mono = header.sideInfo === (fullRate ? 17 : 9);
  const channels = mono ? 1 : 2;
  const side = offset + 4 + (header.crcMarked ? 2 : 0);
  const bits = (at, width) => {
    let value = 0;
    for (let i = at; i < at + width; i++) {
      value = (value << 1) | ((bytes[side + (i >> 3)] >> (7 - (i & 7))) & 1);
    }
    return value;
  };
  const back = bits(0, fullRate ? 9 : 8);
  const firstGranule = fullRate ? 9 + (mono ? 5 : 3) + channels * 4 : 8 + channels;
  const stride = fullRate ? 59 : 63;
  let declaredBits = 0;
  for (let i = 0; i < channels * (fullRate ? 2 : 1); i++) {
    declaredBits += bits(firstGranule + i * stride, 12);
  }
  return { back, declaredBits };
}

function mp3Index(bytes, offset, header) {
  // LAME writes Xing/Info at the same offset even with CRC protection.
  // VBRI instead has a fixed offset of 36 bytes from the MPEG header.
  const end = offset + header.size;
  const start = offset + 4 + header.sideInfo;
  const type = start + 4 <= end ? audioAscii(bytes, start, 4) : "";
  if (type !== "Xing" && type !== "Info") return mp3VbriIndex(bytes, offset, end);
  if (start + 8 > end) return { type, malformed: true };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = view.getUint32(start + 4);
  const size = 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  if (flags > 15 || start + size > end) return { type, malformed: true };
  let cursor = start + 8;
  const framesAt = flags & 1 ? cursor : null;
  const frames = framesAt === null ? null : view.getUint32(framesAt);
  if (flags & 1) cursor += 4;
  const byteCountAt = flags & 2 ? cursor : null;
  const byteCount = byteCountAt === null ? null : view.getUint32(byteCountAt);
  return { type, frames, byteCount, framesAt, byteCountAt, extensionAt: start + size };
}

function mp3VbriIndex(bytes, offset, end) {
  const start = offset + 36;
  if (start + 4 > end || audioAscii(bytes, start, 4) !== "VBRI") return null;
  const type = "VBRI";
  if (start + 6 > end) return { type, malformed: "incomplete version field" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(start + 4);
  if (version !== 1) return { type, malformed: `unsupported version ${version}` };
  if (start + 26 > end) return { type, malformed: "fields exceed frame" };
  const byteCount = view.getUint32(start + 10);
  const frames = view.getUint32(start + 14);
  const entries = view.getUint16(start + 18);
  const scale = view.getUint16(start + 20);
  const entryBytes = view.getUint16(start + 22);
  const framesPerEntry = view.getUint16(start + 24);
  if (entries && (!scale || entryBytes < 1 || entryBytes > 4 || !framesPerEntry)) {
    return { type, malformed: "invalid seek table dimensions" };
  }
  if (start + 26 + entries * entryBytes > end) return { type, malformed: "seek table exceeds frame" };
  return { type, frames, byteCount, entries, framesAt: start + 14, byteCountAt: start + 10, tableAt: start + 26, scale, entryBytes, framesPerEntry };
}

// Read footer candidates backwards without changing the frame scan's EOF.
const mp3TailLimit = Symbol("MP3 tail limit");
async function mp3TailTags(file, start, prefix, deadline) {
  let end = file.size;
  const tags = [];
  let warning = "";
  let limited = false;
  const notes = [];
  let readBytes = 0;
  let cacheStart = 0;
  let cache = new Uint8Array();
  const guard = () => {
    if (performance.now() >= deadline) throw mp3TailLimit;
  };
  const read = async (offset, length, readAheadEnd = offset + length) => {
    guard();
    if (offset < start || length < 0 || offset + length > file.size) return new Uint8Array();
    if (offset + length <= start + prefix.length) return prefix.subarray(offset - start, offset - start + length);
    if (offset >= cacheStart && offset + length <= cacheStart + cache.length) {
      return cache.subarray(offset - cacheStart, offset - cacheStart + length);
    }
    const size = Math.min(readAheadEnd - offset, Math.max(length, MP3_TAIL_READ_WINDOW), MP3_TAIL_READ_LIMIT - readBytes);
    if (size < length) throw mp3TailLimit;
    cache = await audioRead(file, offset, size);
    cacheStart = offset;
    readBytes += cache.length;
    guard();
    return cache.subarray(0, length);
  };
  const add = (name, from) => {
    tags.unshift({ name, start: from, end });
    end = from;
  };
  const fail = (name, offset, reason) => {
    throw new Error(`Possible ${name} at byte ${offset}: ${reason}`);
  };
  const ascii = (data, offset, length, value) => audioAscii(data, offset, length) === value;
  let items = 0;
  try {
    if (ascii(await read(end - 128, 3), 0, 3, "TAG")) add("ID3v1", end - 128);
    while (end > start) {
      guard();
      if (tags.length >= MP3_TAIL_LIMIT) throw mp3TailLimit;
      const footer = await read(Math.max(start, end - 32), Math.min(32, end - start));
      const n = footer.length;
      if (n === 32 && ascii(footer, 0, 8, "APETAGEX")) {
        const at = end - 32;
        const view = new DataView(footer.buffer, footer.byteOffset, footer.byteLength);
        const version = view.getUint32(8, true);
        const size = view.getUint32(12, true);
        const count = view.getUint32(16, true);
        const flags = view.getUint32(20, true);
        const name = version === 1000 ? "APEv1" : "APEv2";
        if (version !== 1000 && version !== 2000) fail("APE footer", at, "unsupported version");
        if (size < 32 || size > end - start || count > Math.floor((size - 32) / 11)) fail(name, at, "invalid declared size or item count");
        // Bit 0 is read-only; bit 29 identifies a header, never a footer.
        if (version === 2000 && (flags & 0x7ffffffe)) fail(name, at, "invalid footer flags");
        if (footer.subarray(24).some(Boolean)) fail(name, at, "nonzero reserved bytes");
        const itemStart = end - size;
        let from = itemStart;
        if (version === 2000 && (flags & 0x80000000)) {
          from -= 32;
          const header = await read(from, 32);
          if (!ascii(header, 0, 8, "APETAGEX") || header.length !== 32) fail(name, at, "missing declared header");
          const expected = footer.slice();
          new DataView(expected.buffer).setUint32(20, (flags | 0x20000000) >>> 0, true);
          if (!header.every((byte, i) => byte === expected[i])) fail(name, at, "header/footer mismatch");
        }
        // Item lengths and key terminators only; value bytes are not interpreted.
        let cursor = itemStart;
        for (let i = 0; i < count; i++) {
          if (++items > MP3_TAG_ITEM_LIMIT) throw mp3TailLimit;
          if (at - cursor < 11) fail(name, cursor, "incomplete item header");
          const item = await read(cursor, Math.min(8 + 256, at - cursor), at);
          const valueSize = new DataView(item.buffer, item.byteOffset, item.byteLength).getUint32(0, true);
          const nul = item.indexOf(0, 8);
          if (nul < 10 || item.subarray(8, nul).some(byte => byte < 32 || byte > 126)) fail(name, cursor, "invalid or unterminated item key");
          const next = cursor + nul + 1 + valueSize;
          if (next > at) fail(name, cursor, "item value exceeds tag");
          cursor = next;
        }
        if (cursor !== at) fail(name, cursor, "declared items do not fill tag");
        add(name, from);
      } else if (n >= 10 && ascii(footer, n - 10, 3, "3DI")) {
        const at = end - 10;
        const id3 = footer.subarray(n - 10);
        const size = id3Size(id3);
        if (id3[3] !== 4 || id3[4] === 255 || !(id3[5] & 16) || (id3[5] & 15) || size === null) fail("ID3v2 footer", at, "invalid version, flags or size");
        // ID3v2.4 section 3.1: size excludes both 10-byte headers.
        const from = end - size - 20;
        const header = await read(from, 10);
        if (!ascii(header, 0, 3, "ID3") || header.length !== 10 || id3.subarray(3).some((byte, i) => byte !== header[i + 3])) {
          fail("ID3v2.4", at, "missing or mismatched header/extent");
        }
        add("ID3v2.4 (footer)", from);
      } else if (n >= 9 && ascii(footer, n - 9, 9, "LYRICS200")) {
        const at = end - 15;
        const digits = n >= 15 ? audioAscii(footer, n - 15, 6) : "";
        if (!/^\d{6}$/.test(digits) || Number(digits) < 11) fail("Lyrics3v2", end - 9, "invalid size");
        const from = at - Number(digits);
        if (!ascii(await read(from, 11), 0, 11, "LYRICSBEGIN")) fail("Lyrics3v2", at, "missing begin marker or invalid extent");
        // Verify field framing without reading lyrics or other field values.
        let cursor = from + 11;
        while (cursor < at) {
          if (++items > MP3_TAG_ITEM_LIMIT) throw mp3TailLimit;
          if (at - cursor < 8) fail("Lyrics3v2", cursor, "incomplete field header");
          const field = audioAscii(await read(cursor, 8, at), 0, 8);
          if (!/^[A-Z]{3}\d{5}$/.test(field)) fail("Lyrics3v2", cursor, "invalid field header");
          cursor += 8 + Number(field.slice(3));
          if (cursor > at) fail("Lyrics3v2", at, "field exceeds tag");
        }
        add("Lyrics3v2", from);
      } else if (n >= 9 && ascii(footer, n - 9, 9, "LYRICSEND")) {
        const before = end - 9;
        const windowStart = Math.max(start, before - 5111);
        const window = await read(windowStart, before - windowStart);
        const value = new TextDecoder("latin1").decode(window);
        const index = value.indexOf("LYRICSBEGIN");
        if (index < 0 || index !== value.lastIndexOf("LYRICSBEGIN") || value.slice(index + 11).includes("LYRICSEND")) {
          fail("Lyrics3v1", before, "missing or ambiguous begin marker within 5100 lyrics bytes");
        }
        if (window.subarray(index + 11).includes(255)) {
          notes.push(`Lyrics3v1 at byte ${windowStart + index} contains prohibited 0xFF lyric bytes; extent retained`);
        }
        add("Lyrics3v1", windowStart + index);
      } else break;
    }
  } catch (error) {
    if (error === mp3TailLimit) limited = true;
    else warning = error.message;
  }
  return { start: end, tags, warning, limited, notes };
}

function mp3GapCandidate(bytes, offset, length, first, deadline) {
  const end = Math.min(offset + MP3_GAP_LIMIT, bytes.length, length);
  for (let candidate = offset + 1; candidate < end; candidate++) {
    if (!(candidate & 255) && performance.now() >= deadline) return null;
    if (bytes[candidate] !== 255) continue;
    let next = candidate;
    let count = 0;
    let crcErrors = 0;
    for (; count < 3; count++) {
      const header = mp3Header(bytes, next);
      if (!header || header.unsupported || header.version !== first.version || header.sampleRate !== first.sampleRate
          || next + header.size > bytes.length || next + header.size > length) break;
      if (header.crcMarked && !mp3ProtectedCrcMatches(bytes, next, header)) crcErrors++;
      next += header.size;
    }
    if (count === 3) return { offset: candidate, crcErrors };
  }
  return null;
}

async function inspectMp3Frames(file, start, deadline, full = null) {
  let bytes = await audioRead(file, start, FRAMED_AUDIO_BYTES);
  const length = file.size - start;
  let offset = 0;
  let count = 0;
  let windowOffset = 0;
  let indexFrame = null;
  let indexSlots = 0;
  let indexReference = false;
  let musicCrc = 0;
  let marked = 0;
  let crcErrors = 0;
  let firstCrcError = -1;
  let indexCount = 0;
  let firstIndex = null;
  let firstHeader = null;
  let mainBytes = 0;
  let mainChecked = 0;
  let mainSkippedIndex = 0;
  let mainSkippedCrc = 0;
  let previousMainEnd = null;
  let prefixRefs = 0;
  let firstPrefix = null;
  let mainErrors = 0;
  let firstMainError = null;
  let warning = "";
  let limited = false;
  // Reserve most remaining time for the forward frame scan.
  const tailDeadline = Math.min(deadline, performance.now() + Math.max(0, (deadline - performance.now()) / 3));
  const trailing = await mp3TailTags(file, start, bytes, tailDeadline);
  let tail = "";
  let gap = null;
  while (offset < length) {
    if (full?.signal?.aborted) throw new DOMException("Canceled.", "AbortError");
    if (count >= (full ? MP3_REPAIR_FRAMES : FRAMED_AUDIO_ITEMS) || performance.now() >= deadline) {
      limited = true;
      break;
    }
    // Only reconcile a footer-derived extent at a proven frame boundary.
    if (count && trailing.tags.length && !trailing.limited && !trailing.warning && start + offset === trailing.start) {
      tail = ` · ${trailing.tags.map(tag => tag.name).join(" + ")} tail`;
      break;
    }
    if (offset + 4 > length) {
      warning = `Unparsed bytes at byte ${start + offset}; incomplete header or tail`;
      break;
    }
    let at = offset - windowOffset;
    if (full && bytes.length - at < 2048 && windowOffset + bytes.length < length) {
      // Re-read at the next frame boundary; only one bounded window retained.
      await new Promise(resolve => setTimeout(resolve, 0));
      full.onProgress?.(offset, length);
      if (full.signal?.aborted) throw new DOMException("Canceled.", "AbortError");
      bytes = await audioRead(file, start + offset, FRAMED_AUDIO_BYTES);
      windowOffset = offset;
      at = 0;
    }
    if (at + 4 > bytes.length) {
      limited = true;
      break;
    }
    const header = mp3Header(bytes, at);
    if (!header || header.unsupported) {
      warning = header?.unsupported ? `Unsupported ${header.unsupported} at byte ${start + offset}`
        : `No Layer III header at expected byte ${start + offset}; gap, damage or unparsed tags/tail`;
      if (!full && !header && firstHeader) gap = mp3GapCandidate(bytes, offset, length, firstHeader, deadline);
      break;
    }
    if (firstHeader && (header.version !== firstHeader.version || header.sampleRate !== firstHeader.sampleRate)) {
      warning = `MPEG version or sample rate changes at byte ${start + offset}; possible concatenated stream`;
      break;
    }
    if (offset + header.size > length) {
      const missing = offset + header.size - length;
      warning = `Frame extent at byte ${start + offset} exceeds EOF by ${missing} byte${missing === 1 ? "" : "s"}`;
      break;
    }
    if (at + header.size > bytes.length) {
      limited = true;
      break;
    }
    firstHeader ??= header;
    const index = mp3Index(bytes, at, header);
    if (index) {
      indexCount++;
      if (count === 0) {
        firstIndex = index;
        if (full) indexFrame = bytes.slice(at, at + header.size);
      }
    }
    count++;
    if (full && count > 1) musicCrc = mp3TagCrc(bytes.subarray(at, at + header.size), musicCrc);
    const crcOk = !header.crcMarked || mp3ProtectedCrcMatches(bytes, at, header);
    if (header.crcMarked) {
      marked++;
      if (!crcOk) {
        crcErrors++;
        if (firstCrcError < 0) firstCrcError = start + offset;
      }
    }
    const slots = header.size - 4 - header.sideInfo - (header.crcMarked ? 2 : 0);
    const declaration = crcOk ? mp3MainDataDeclaration(bytes, at, header) : null;
    // A signature alone does not establish a metadata-only frame.
    const emptyFirstIndex = count === 1 && index && declaration
      && declaration.back === 0 && declaration.declaredBits === 0;
    if (emptyFirstIndex || !declaration) {
      if (emptyFirstIndex) {
        mainSkippedIndex++;
        indexSlots = slots;
      }
      else mainSkippedCrc++;
      previousMainEnd = null;
    } else {
      mainChecked++;
      const { back, declaredBits } = declaration;
      const begin = (mainBytes - back) * 8;
      const end = begin + declaredBits;
      if (declaredBits && begin < indexSlots * 8 && indexSlots) indexReference = true;
      if (back > mainBytes && declaredBits) {
        prefixRefs++;
        firstPrefix ??= `frame at byte ${start + offset} references ${back - mainBytes} byte(s) before scanned main-data slots`;
      }
      let problem = "";
      if (end > (mainBytes + slots) * 8) {
        problem = `frame at byte ${start + offset} declares ${declaredBits} bits, ${(back + slots) * 8} available through frame end`;
      } else if (declaredBits && previousMainEnd !== null && begin < previousMainEnd) {
        problem = `frame at byte ${start + offset} overlaps preceding declared main data by ${previousMainEnd - begin} bit(s)`;
      }
      if (problem) {
        mainErrors++;
        firstMainError ??= problem;
      }
      // Invalid declarations break the chain; empty ones occupy no bits.
      if (problem) previousMainEnd = null;
      else if (declaredBits) previousMainEnd = end;
    }
    mainBytes += slots;
    offset += header.size;
  }
  const complete = !warning && !limited && (offset === length || Boolean(tail));
  if (full) return {
    complete, count, byteCount: offset, warning, limited, trailing, tail,
    indexCount, firstIndex, indexFrame, metadataOnly: mainSkippedIndex === 1,
    crcErrors, mainErrors, prefixRefs, indexReference, musicCrc,
  };
  const result = [
    ["MP3 frame scan", `${count} header-sized frames · ${offset} of ${length} bytes after leading tags · ${complete ? "end reached" : limited ? "prefix (limit)" : "stopped"}${tail}`],
    ["MP3 protected-region CRC", marked
      ? `${crcErrors} CRC mismatch${crcErrors === 1 ? "" : "es"} in ${marked} checked protected frames of ${count} scanned${crcErrors ? ` · first frame at byte ${firstCrcError}` : ""}`
      : "No CRC-protected frames in scanned region"],
    ["MP3 main-data bounds", `${mainChecked} of ${count} frames checked · ${mainSkippedIndex} index, ${mainSkippedCrc} CRC-failed frames skipped · ${prefixRefs} unavailable-prefix references · ${mainErrors} inconsistent declarations`],
    ["MP3 payload check", "Main audio data not checked by protected-region CRC; declarations only, scalefactors/Huffman data not decoded here"],
  ];
  if (warning) result.push(["MP3 boundary warning", warning]);
  if (firstPrefix) result.push(["MP3 reservoir prefix note", `${prefixRefs} frame(s); first ${firstPrefix}; may be a clipped stream`]);
  if (firstMainError) result.push(["MP3 main-data warning", `${mainErrors} frame(s); first ${firstMainError}`]);
  if (trailing.tags.length) {
    const details = trailing.tags.map(tag => `${tag.name} at byte ${tag.start} (${tag.end - tag.start} bytes)`).join("; ");
    result.push(["MP3 trailing tags", `${details} · ${tail ? "frame boundary matched" : "candidate bounds; frame boundary unverified"}; values not checked`]);
  }
  if (trailing.warning) result.push(["MP3 tail warning", trailing.warning]);
  if (trailing.limited) result.push(["MP3 tail scan", "Partial (limit)"]);
  if (trailing.notes.length) result.push(["MP3 tail notes", trailing.notes.join("; ")]);
  if (gap !== null) result.push(["MP3 gap candidate", `${gap.offset - offset} unparsed bytes from byte ${start + offset}; three matching header-sized frames from byte ${start + gap.offset}; scan not resumed${gap.crcErrors ? `; ${gap.crcErrors} candidate protected-region CRC mismatch(es)` : ""}`]);
  if (firstIndex) {
    const { type, frames, byteCount, malformed, entries } = firstIndex;
    const vbri = type === "VBRI";
    result.push(["MP3 index", malformed ? `${type} ${vbri ? malformed : "fields exceed frame or unsupported flags"}`
      : [type, frames === null ? "" : `${frames} declared ${vbri ? "MPEG" : "audio"} frames`,
        byteCount === null ? "" : `${byteCount} declared bytes`,
        vbri ? `${entries} seek entries (bounds only)` : ""].filter(Boolean).join(" · ")]);
    if (complete && indexCount === 1 && !malformed) {
      const differences = [];
      // Fraunhofer VBRI counts its index frame; Xing/Info does not.
      const observedFrames = vbri ? count : count - 1;
      if (frames !== null && frames !== observedFrames) differences.push(`declared ${frames}, observed ${observedFrames} ${vbri ? "MPEG" : "non-index"} frames`);
      if (byteCount !== null && byteCount !== offset) differences.push(`declared ${byteCount}, observed ${offset} MPEG bytes`);
      if (frames !== null || byteCount !== null) result.push(["MP3 index comparison", differences.join(" · ") || "Declared counts match observed frame chain"]);
    }
  }
  return result;
}

// Reflected CRC-16/ANSI (initial 0), distinct from MPEG protected-region CRC.
const mp3TagCrcTable = Uint16Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xa001 : 0);
  return value;
});
function mp3TagCrc(bytes, crc = 0) {
  for (const byte of bytes) crc = (crc >>> 8) ^ mp3TagCrcTable[(crc ^ byte) & 255];
  return crc;
}

// LAME revision 0 checksum covers bytes through the music CRC. FFmpeg's
// Lavc/Lavf tag writer instead hashes a zero-padded 190-byte frame prefix.
function mp3ExtendedTagCrc(frame, at, ffmpeg) {
  if (!ffmpeg) return mp3TagCrc(frame.subarray(0, at));
  const prefix = new Uint8Array(190);
  prefix.set(frame.subarray(0, 190));
  if (at < prefix.length) prefix.fill(0, at, Math.min(at + 2, prefix.length));
  return mp3TagCrc(prefix);
}

function mp3CheckVbriTable(scan) {
  const { entries, tableAt, scale, entryBytes, framesPerEntry } = scan.firstIndex;
  if (!entries) return true;
  if (scan.count <= (entries - 1) * framesPerEntry || scan.count > entries * framesPerEntry) return false;
  let bytes = 0;
  for (let i = 0; i < entries; i++) {
    let value = 0;
    for (let j = 0; j < entryBytes; j++) value = value * 256 + scan.indexFrame[tableAt + i * entryBytes + j];
    bytes += value * scale;
    if (bytes > scan.byteCount) return false;
  }
  return bytes === scan.byteCount;
}

// Full, opt-in, bounded scan. Return a Blob only after all guards pass.
// The original File, tags, MPEG payloads and seek tables remain untouched.
export async function repairMp3IndexCounts(file, { signal, onProgress } = {}) {
  const refuse = reason => ({ status: "unavailable", reason });
  if (signal?.aborted) throw new DOMException("Canceled.", "AbortError");
  if (file.size > MP3_REPAIR_BYTES) return refuse("File exceeds the 512 MiB repair limit.");
  const deadline = performance.now() + MP3_REPAIR_TIMEOUT;
  const id3 = await leadingId3(file, deadline);
  if (id3.stopped) return refuse("Leading ID3 bounds could not be established.");
  const scan = await inspectMp3Frames(file, id3.offset, deadline, { signal, onProgress });
  if (signal?.aborted) throw new DOMException("Canceled.", "AbortError");
  if (!scan.complete || scan.trailing.warning || scan.trailing.limited || (scan.trailing.tags.length && !scan.tail)) {
    return refuse(scan.warning || scan.trailing.warning || "Incomplete frame or tail scan.");
  }
  if (scan.count < 2 || scan.indexCount !== 1 || !scan.metadataOnly || !scan.firstIndex || scan.firstIndex.malformed) {
    return refuse("A single well-bounded metadata-only first index frame is required.");
  }
  if (scan.crcErrors || scan.mainErrors || scan.prefixRefs || scan.indexReference) {
    return refuse("CRC or main-data declaration warnings prevent index repair.");
  }
  const { firstIndex: index, indexFrame: original } = scan;
  if (index.framesAt === null && index.byteCountAt === null) return refuse("Index contains no count fields.");
  const expectedFrames = index.type === "VBRI" ? scan.count : scan.count - 1;
  const frame = original.slice();
  const view = new DataView(frame.buffer);
  const changes = [];
  const patch = (label, at, expected) => {
    if (at === null) return;
    const previous = view.getUint32(at);
    if (previous === expected) return;
    view.setUint32(at, expected);
    changes.push({ label, previous, expected, offset: id3.offset + at });
  };
  patch("Frame count", index.framesAt, expectedFrames);
  patch("MPEG byte count", index.byteCountAt, scan.byteCount);
  if (!changes.length) return { status: "unchanged", type: index.type, frames: expectedFrames, bytes: scan.byteCount, changes };
  if (index.type === "VBRI") {
    if (!mp3CheckVbriTable(scan)) return refuse("VBRI seek table totals disagree with the frame chain.");
  } else if (original.subarray(index.extensionAt).some(Boolean)) {
    const ext = index.extensionAt;
    const encoder = audioAscii(original, ext, 4);
    const ffmpeg = encoder === "Lavc" || encoder === "Lavf";
    if (ext + 36 > frame.length || (!ffmpeg && encoder !== "LAME") || original[ext + 9] >> 4) {
      return refuse("Unknown Xing/Info extension; cannot preserve its integrity.");
    }
    const originalView = new DataView(original.buffer);
    if (originalView.getUint32(ext + 28) !== scan.byteCount || originalView.getUint16(ext + 32) !== scan.musicCrc) {
      return refuse("Encoder music length or CRC disagrees with the scanned MPEG stream.");
    }
    const crcAt = ext + 34;
    const stored = originalView.getUint16(crcAt);
    const expected = mp3ExtendedTagCrc(frame, crcAt, ffmpeg);
    if (stored !== expected) {
      if (stored !== mp3ExtendedTagCrc(original, crcAt, ffmpeg)) return refuse("Encoder tag CRC does not match the original or corrected counts.");
      view.setUint16(crcAt, expected);
      changes.push({ label: "Encoder tag CRC", previous: stored, expected, offset: id3.offset + crcAt });
    }
  }
  const header = mp3Header(frame, 0);
  if (header.crcMarked && !mp3ProtectedCrcMatches(frame, 0, header)) return refuse("Corrected index would invalidate MPEG protection.");
  const corrected = mp3Index(frame, 0, header);
  if (!corrected || corrected.malformed || corrected.type !== index.type
      || (corrected.frames !== null && corrected.frames !== expectedFrames)
      || (corrected.byteCount !== null && corrected.byteCount !== scan.byteCount)) return refuse("Corrected index did not verify.");
  const blob = new Blob([file.slice(0, id3.offset), frame, file.slice(id3.offset + frame.length)], { type: "audio/mpeg" });
  if (blob.size !== file.size) return refuse("Corrected file size changed.");
  if (signal?.aborted) throw new DOMException("Canceled.", "AbortError");
  return { status: "repaired", type: index.type, frames: expectedFrames, bytes: scan.byteCount, changes, blob };
}

function adtsSync(bytes, offset) {
  return bytes[offset] === 255 && (bytes[offset + 1] & 0xf6) === 0xf0 && offset + 2 <= bytes.length;
}

async function inspectAdtsFrames(file, start, deadline) {
  const bytes = await audioRead(file, start, FRAMED_AUDIO_BYTES);
  const length = file.size - start;
  let offset = 0;
  let count = 0;
  let blocks = 0;
  let protectedFrames = 0;
  let firstConfig = null;
  let warning = "";
  let limited = false;
  while (offset < length) {
    if (count >= FRAMED_AUDIO_ITEMS || performance.now() >= deadline) {
      limited = true;
      break;
    }
    if (offset + 7 > length) {
      warning = `Incomplete ADTS header or unparsed tail at byte ${start + offset}`;
      break;
    }
    if (offset + 7 > bytes.length) {
      limited = true;
      break;
    }
    if (!adtsSync(bytes, offset)) {
      warning = `No ADTS header at expected byte ${start + offset}; gap, damage or unparsed tags/tail`;
      break;
    }
    const b = bytes.subarray(offset, offset + 7);
    const rateIndex = (b[2] >> 2) & 15;
    const size = ((b[3] & 3) << 11) | (b[4] << 3) | (b[5] >> 5);
    const rawBlocks = (b[6] & 3) + 1;
    const protectedFrame = !(b[1] & 1);
    // Protected multi-block frames also carry raw block positions and CRCs.
    // Only check minimum header extent; no CRC or raw block syntax parsing.
    const minHeader = 7 + (protectedFrame ? 2 * rawBlocks : 0);
    if (rateIndex > 12 || size <= minHeader) {
      warning = `Invalid ADTS sample rate index or frame length at byte ${start + offset}`;
      break;
    }
    const config = [b[1] & 8, b[2] >> 6, rateIndex, ((b[2] & 1) << 2) | (b[3] >> 6)].join("/");
    if (firstConfig !== null && config !== firstConfig) {
      warning = `ADTS configuration changes at byte ${start + offset}; possible concatenated stream`;
      break;
    }
    if (offset + size > length) {
      warning = `ADTS frame extent at byte ${start + offset} exceeds EOF by ${offset + size - length} bytes`;
      break;
    }
    if (offset + size > bytes.length) {
      limited = true;
      break;
    }
    firstConfig ??= config;
    count++;
    blocks += rawBlocks;
    if (protectedFrame) protectedFrames++;
    offset += size;
  }
  return [
    ["ADTS frame scan", `${count} header-sized frames · ${offset} of ${length} bytes after leading tags · ${warning ? "stopped" : limited ? "prefix (limit)" : "end reached"}`],
    ["ADTS payload check", `${blocks} declared raw data blocks · ${protectedFrames} CRC-marked frames; CRC and AAC data not checked`],
    ...(warning ? [["ADTS boundary warning", warning]] : []),
  ];
}

function flacCrcTable(width, polynomial) {
  const high = 1 << (width - 1);
  const mask = (1 << width) - 1;
  return Array.from({ length: 256 }, (_, i) => {
    let crc = i << (width - 8);
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & high ? polynomial : 0)) & mask;
    return crc;
  });
}

function flacHeader(bytes, offset, crc8Table) {
  if (offset + 6 > bytes.length || bytes.at(offset) !== 255 || (bytes.at(offset + 1) & 0xfe) !== 0xf8) return null;
  const strategy = bytes.at(offset + 1) & 1;
  const third = bytes.at(offset + 2);
  const fourth = bytes.at(offset + 3);
  const blockCode = third >> 4;
  const rateCode = third & 15;
  if (!blockCode || rateCode === 15 || (fourth >> 4) > 10 || ((fourth >> 1) & 7) === 3 || (fourth & 1)) return null;
  let cursor = offset + 4;
  const first = bytes.at(cursor++);
  let number = first;
  if (first & 128) {
    let n = 0;
    for (let bit = 128; first & bit; bit >>= 1) n++;
    if (n < 2 || n > (strategy ? 7 : 6) || cursor + n - 1 > bytes.length) return null;
    number = first & (127 >> n);
    for (let i = 1; i < n; i++) {
      const byte = bytes.at(cursor++);
      if ((byte & 0xc0) !== 0x80) return null;
      number = number * 64 + (byte & 63);
    }
    // Reject overlong and out-of-range coded numbers.
    if (number < (n === 2 ? 128 : 2 ** (5 * n - 4))) return null;
  }
  let blockSize = flacBlockSizes.at(blockCode);
  if (blockCode === 6 || blockCode === 7) {
    const extra = blockCode === 6 ? 1 : 2;
    if (cursor + extra > bytes.length) return null;
    blockSize = bytes.at(cursor++) + 1;
    if (extra === 2) blockSize = (blockSize - 1) * 256 + bytes.at(cursor++) + 1;
    if (blockSize === 65536) return null;
  }
  const rateBytes = rateCode === 12 ? 1 : rateCode >= 13 ? 2 : 0;
  if (cursor + rateBytes >= bytes.length) return null;
  cursor += rateBytes;
  let crc = 0;
  for (let i = offset; i <= cursor; i++) crc = crc8Table.at(crc ^ bytes.at(i));
  if (crc) return null;
  return { strategy, number, blockSize, end: cursor + 1 };
}

function parseFlacStreamInfo(stream) {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  return {
    rate: stream[10] * 4096 + stream[11] * 16 + (stream[12] >> 4),
    channels: ((stream[12] >> 1) & 7) + 1,
    bitsPerSample: ((stream[12] & 1) * 16 + (stream[13] >> 4)) + 1,
    totalSamples: (stream[13] & 15) * 2 ** 32 + view.getUint32(14),
    md5: Array.from(stream.subarray(18, 34), byte => byte.toString(16).padStart(2, "0")).join(""),
  };
}

// Read the original STREAMINFO, not a demuxer-derived duration or codec label.
export async function readNativeFlacStreamInfo(file, deadline) {
  const id3 = await leadingId3(file, deadline);
  if (id3.stopped || audioAscii(id3.header, 0, 4) !== "fLaC") return null;
  const block = await audioRead(file, id3.offset + 4, 38);
  if (block.length !== 38 || (block[0] & 127) !== 0 || block[1] !== 0 || block[2] !== 0 || block[3] !== 34) {
    return { error: "Invalid native FLAC STREAMINFO." };
  }
  return parseFlacStreamInfo(block.subarray(4));
}

async function inspectFlacMetadata(file, start, deadline) {
  let offset = start + 4;
  let blocks = 0;
  let totalSamples = 0;
  let warning = "";
  let complete = false;
  while (blocks < FRAMED_AUDIO_ITEMS && performance.now() < deadline) {
    if (offset + 4 > file.size) {
      warning = `Incomplete FLAC metadata header at byte ${offset}`;
      break;
    }
    const header = await audioRead(file, offset, 4);
    const type = header.at(0) & 127;
    const size = header.at(1) * 65536 + header.at(2) * 256 + header.at(3);
    if (type === 127 || (blocks === 0 && type !== 0) || (type === 0 && (blocks !== 0 || size !== 34))) {
      warning = `Invalid FLAC metadata block type or STREAMINFO length at byte ${offset}`;
      break;
    }
    if (offset + 4 + size > file.size) {
      warning = `FLAC metadata block at byte ${offset} exceeds EOF`;
      break;
    }
    if (type === 0) {
      const stream = await audioRead(file, offset + 4, 34);
      totalSamples = parseFlacStreamInfo(stream).totalSamples;
    }
    offset += 4 + size;
    blocks++;
    if (header.at(0) & 128) {
      complete = true;
      break;
    }
  }
  const fields = [["FLAC metadata scan", `${blocks} block extents · ${complete ? "last metadata block reached" : warning ? "stopped" : "partial (limit)"}; contents not verified`]];
  if (warning) fields.push(["FLAC metadata warning", warning]);
  return { complete, offset, totalSamples, fields };
}

async function inspectFlacFrames(file, start, totalSamples, deadline) {
  const bytes = await audioRead(file, start, FRAMED_AUDIO_BYTES);
  const length = file.size - start;
  const crc8Table = flacCrcTable(8, 0x07);
  const crc16Table = flacCrcTable(16, 0x8005);
  let offset = 0;
  let verified = 0;
  let samples = 0;
  let warning = "";
  let limited = false;
  while (offset < length) {
    if (verified >= FRAMED_AUDIO_ITEMS || performance.now() >= deadline || offset + 6 > bytes.length && bytes.length < length) {
      limited = true;
      break;
    }
    const header = flacHeader(bytes, offset, crc8Table);
    if (!header || (!verified && header.number !== 0)) {
      warning = `Invalid, noninitial or incomplete CRC-8 frame header at byte ${start + offset}`;
      break;
    }
    let crc = 0;
    let end = offset;
    let next = null;
    let suspect = -1;
    // CRC-8 + coded number identify candidate boundaries, not proof.
    // A false in-payload header with bad span CRC must not mask a later
    // checksum-valid boundary. No recovery/resync past an unresolved span.
    for (; end < bytes.length; end++) {
      if ((end & 4095) === 0 && performance.now() >= deadline) {
        limited = true;
        break;
      }
      if (end >= header.end + 4 && bytes.at(end) === 255 && (bytes.at(end + 1) & 0xfe) === 0xf8) {
        const candidate = flacHeader(bytes, end, crc8Table);
        if (candidate) {
          const consecutive = candidate.strategy === header.strategy
            && candidate.number === header.number + (header.strategy ? header.blockSize : 1);
          if (consecutive) {
            if (!crc) {
              next = candidate;
              break;
            }
            if (suspect < 0) suspect = end;
          }
          // A CRC-valid boundary with a nonconsecutive header is independent
          // evidence of a discontinuity. Do not absorb it into a final span.
          if (!consecutive && !crc) {
            warning = `Nonconsecutive CRC-8 frame header at byte ${start + end}`;
            break;
          }
        }
      }
      crc = ((crc << 8) ^ crc16Table.at((crc >> 8) ^ bytes.at(end))) & 0xffff;
    }
    if (warning) break;
    if (!next && suspect >= 0) {
      warning = `CRC-16 mismatch at byte ${start + offset} (candidate boundary ${start + suspect}${limited || bytes.length < length ? "; scan limited" : ""})`;
      break;
    }
    if (limited || (!next && bytes.length < length)) {
      limited = true;
      break;
    }
    if (end < header.end + 4 || crc !== 0) {
      warning = `CRC-16 mismatch or incomplete frame span at byte ${start + offset} (inferred boundary)`;
      break;
    }
    // CRC over concatenated valid frames can also be zero. Do not call an
    // unbounded final span a valid single frame if known sample count disagrees.
    if (!next && totalSamples && samples + header.blockSize !== totalSamples) {
      warning = `Final frame span does not account for STREAMINFO sample count at byte ${start + offset}`;
      break;
    }
    verified++;
    samples += header.blockSize;
    offset = end;
  }
  const result = [
    ["FLAC frame scan", `${verified} CRC-8/16 checked frame spans · ${offset} of ${length} audio bytes · ${warning ? "stopped" : limited ? "prefix (limit)" : "end reached"}`],
    ["FLAC decoded MD5", "Not checked here; Analyze audio → Full track"],
  ];
  if (warning) result.push(["FLAC frame warning", warning]);
  if (!warning && !limited && totalSamples && samples !== totalSamples) {
    result.push(["FLAC sample count warning", `Declared ${totalSamples}, observed ${samples} samples from checked headers`]);
  }
  return result;
}

export async function inspectFramedAudioIntegrity(file, deadline) {
  const id3 = await leadingId3(file, deadline);
  if (id3.stopped) return id3.fields;
  const markerAfterTags = audioAscii(id3.header, 0, 4);
  if (markerAfterTags === "fLaC") {
    const metadata = await inspectFlacMetadata(file, id3.offset, deadline);
    return [...id3.fields, ...metadata.fields,
      ...(metadata.complete ? await inspectFlacFrames(file, metadata.offset, metadata.totalSamples, deadline) : [])];
  }
  // ADTS uses the same sync prefix as MPEG audio, with layer bits zero.
  if (adtsSync(id3.header, 0)) {
    return [...id3.fields, ...await inspectAdtsFrames(file, id3.offset, deadline)];
  }
  // An ID3 tag or sync-like prefix alone is not proof of MPEG audio.
  if (mp3Header(id3.header, 0)) {
    return [...id3.fields, ...await inspectMp3Frames(file, id3.offset, deadline)];
  }
  return id3.fields;
}
