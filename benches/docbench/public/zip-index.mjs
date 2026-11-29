// Read ZIP's central directory only. No inflation, execution or uploads.
export const ZIP_INDEX_LIMITS = Object.freeze({
  maxEntries: 2000,
  maxDirectoryBytes: 2 * 1024 * 1024,
  maxTailBytes: 20 + 22 + 65535,
});

function invalid(reason) {
  throw new Error(`ZIP index unavailable: ${reason}`);
}

function safePath(name) {
  if (!name || [...name].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    || name.startsWith("/")
    || name.startsWith("\\") || /^[A-Za-z]:/u.test(name)) return false;
  const segments = name.replaceAll("\\", "/").split("/");
  return !segments.includes("..") && !segments.includes(".");
}

const CP437_HIGH = "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0";

function decodeCp437(bytes) {
  return Array.from(bytes, (byte) => byte < 128
    ? String.fromCharCode(byte) : CP437_HIGH[byte - 128]).join("");
}

function nameChecksum(bytes) {
  let result = 0xffffffff;
  for (const byte of bytes) {
    result ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      result = result & 1 ? (result >>> 1) ^ 0xedb88320 : result >>> 1;
    }
  }
  return (result ^ 0xffffffff) >>> 0;
}

function unicodePathExtra(bytes, rawName) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let position = 0; position + 4 <= bytes.length;) {
    const id = view.getUint16(position, true);
    const length = view.getUint16(position + 2, true);
    position += 4;
    if (position + length > bytes.length) return null;
    if (id === 0x7075 && length >= 5 && bytes[position] === 1
      && view.getUint32(position + 1, true) === nameChecksum(rawName)) {
      try {
        return new TextDecoder("utf-8", { fatal: true })
          .decode(bytes.subarray(position + 5, position + length));
      } catch {
        return null;
      }
    }
    position += length;
  }
  return null;
}

function zip64Number(view, offset) {
  if (offset + 8 > view.byteLength) invalid("truncated ZIP64 field");
  const value = Number(view.getBigUint64(offset, true));
  if (!Number.isSafeInteger(value)) invalid("ZIP64 field exceeds safe integer range");
  return value;
}

function findZipExtra(bytes, wanted) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let match = null;
  for (let offset = 0; offset < view.byteLength;) {
    if (offset + 4 > view.byteLength) invalid("truncated ZIP extra field");
    const id = view.getUint16(offset, true);
    const size = view.getUint16(offset + 2, true);
    offset += 4;
    if (offset + size > view.byteLength) invalid("truncated ZIP extra field");
    if (id === wanted) {
      if (match) invalid("duplicate ZIP extra field");
      match = new DataView(view.buffer, view.byteOffset + offset, size);
    }
    offset += size;
  }
  return match;
}

export function readZipAes(extras) {
  const aes = findZipExtra(extras, 0x9901);
  if (!aes || aes.byteLength !== 7 || aes.getUint16(2, true) !== 0x4541) return null;
  const version = aes.getUint16(0, true);
  const strength = aes.getUint8(4);
  if (![1, 2].includes(version) || ![1, 2, 3].includes(strength)) return null;
  return { version, strength, method: aes.getUint16(5, true), overhead: 16 + strength * 4 };
}

export function readZipLocalSizes(extras, originalSize, compressedSize) {
  if (originalSize !== 0xffffffff && compressedSize !== 0xffffffff) {
    return { originalSize, compressedSize };
  }
  const zip64 = findZipExtra(extras, 1);
  if (!zip64) invalid("ZIP64 local size field missing");
  return {
    originalSize: originalSize === 0xffffffff ? zip64Number(zip64, 0) : originalSize,
    compressedSize: compressedSize === 0xffffffff ? zip64Number(zip64, 8) : compressedSize,
  };
}

async function readZip64End(blob, locator, locatorOffset) {
  const offset = zip64Number(locator, 8);
  if (offset > locatorOffset - 56) invalid("invalid ZIP64 end record offset");
  const record = new DataView(await blob.slice(offset, offset + 56).arrayBuffer());
  if (record.byteLength !== 56 || record.getUint32(0, true) !== 0x06064b50
    || zip64Number(record, 4) !== locatorOffset - offset - 12) {
    invalid("invalid ZIP64 end record");
  }
  return { record, offset };
}

export async function readZipIndex(blob) {
  if (!blob || typeof blob.slice !== "function" || !Number.isSafeInteger(blob.size)) {
    throw new TypeError("Expected a local Blob.");
  }
  if (blob.size < 22) invalid("end record missing");

  const tailLength = Math.min(blob.size, ZIP_INDEX_LIMITS.maxTailBytes);
  const tail = new Uint8Array(await blob.slice(blob.size - tailLength).arrayBuffer());
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let endIndex = -1;

  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) !== 0x06054b50) continue;
    const commentLength = view.getUint16(index + 20, true);
    if (index + 22 + commentLength === tail.length) {
      endIndex = index;
      break;
    }
  }
  if (endIndex < 0) invalid("end record missing or trailing data");

  const diskNumber = view.getUint16(endIndex + 4, true);
  const directoryDisk = view.getUint16(endIndex + 6, true);
  const entriesOnDisk = view.getUint16(endIndex + 8, true);
  let entryCount = view.getUint16(endIndex + 10, true);
  let directoryLength = view.getUint32(endIndex + 12, true);
  let directoryOffset = view.getUint32(endIndex + 16, true);
  let endOffset = blob.size - tailLength + endIndex;
  const locatorIndex = endIndex - 20;
  const needsZip64 = [diskNumber, directoryDisk, entriesOnDisk, entryCount].includes(0xffff)
    || [directoryLength, directoryOffset].includes(0xffffffff);
  const hasLocator = locatorIndex >= 0 && view.getUint32(locatorIndex, true) === 0x07064b50
    && (needsZip64 || directoryOffset + directoryLength <= endOffset - 20);

  if (needsZip64 && !hasLocator) invalid("ZIP64 locator missing");
  let end = null;
  if (hasLocator) {
    const locator = new DataView(tail.buffer, locatorIndex, 20);
    try {
      end = await readZip64End(blob, locator, endOffset - 20);
    } catch (error) {
      if (needsZip64) throw error;
    }
    if (end) {
      const { record, offset } = end;
      const count64 = zip64Number(record, 32);
      const length64 = zip64Number(record, 40);
      const offset64 = zip64Number(record, 48);
      if (locator.getUint32(4, true) !== 0 || locator.getUint32(16, true) !== 1
        || record.getUint32(16, true) || record.getUint32(20, true) || zip64Number(record, 24) !== count64) {
        invalid("multi-volume archive not supported");
      }
      if ((diskNumber !== 0 && diskNumber !== 0xffff) || (directoryDisk !== 0 && directoryDisk !== 0xffff)
        || (entriesOnDisk !== 0xffff && entriesOnDisk !== count64)
        || (entryCount !== 0xffff && entryCount !== count64)
        || (directoryLength !== 0xffffffff && directoryLength !== length64)
        || (directoryOffset !== 0xffffffff && directoryOffset !== offset64)) {
        invalid("ZIP64 end records disagree");
      }
      entryCount = count64;
      directoryLength = length64;
      directoryOffset = offset64;
      endOffset = offset;
    }
  }
  const zip64 = Boolean(end);
  if (!zip64 && (diskNumber || directoryDisk || entriesOnDisk !== entryCount)) {
    invalid("multi-volume archive not supported");
  }
  if (entryCount > ZIP_INDEX_LIMITS.maxEntries) invalid("entry limit exceeded");
  if (directoryLength > ZIP_INDEX_LIMITS.maxDirectoryBytes) invalid("directory size limit exceeded");
  if (directoryOffset > endOffset - directoryLength) invalid("invalid central directory offset");

  const central = new Uint8Array(await blob.slice(
    directoryOffset, directoryOffset + directoryLength,
  ).arrayBuffer());
  if (central.length !== directoryLength) invalid("truncated central directory");

  const data = new DataView(central.buffer, central.byteOffset, central.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const entries = [];
  let offset = 0;

  for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
    if (offset + 46 > central.length || data.getUint32(offset, true) !== 0x02014b50) {
      invalid("malformed central directory");
    }
    const flags = data.getUint16(offset + 8, true);
    const method = data.getUint16(offset + 10, true);
    const crc32 = data.getUint32(offset + 16, true);
    const versionMadeBy = data.getUint16(offset + 4, true);
    let compressedSize = data.getUint32(offset + 20, true);
    let originalSize = data.getUint32(offset + 24, true);
    const filenameLength = data.getUint16(offset + 28, true);
    const extraLength = data.getUint16(offset + 30, true);
    const commentLength = data.getUint16(offset + 32, true);
    let diskStart = data.getUint16(offset + 34, true);
    const externalAttributes = data.getUint32(offset + 38, true);
    let localHeaderOffset = data.getUint32(offset + 42, true);
    const unixMode = versionMadeBy >>> 8 === 3 ? externalAttributes >>> 16 : 0;
    const entryEnd = offset + 46 + filenameLength + extraLength + commentLength;
    if (entryEnd > central.length || !filenameLength) invalid("invalid entry fields");

    const rawName = central.subarray(offset + 46, offset + 46 + filenameLength);
    const extras = central.subarray(offset + 46 + filenameLength, offset + 46 + filenameLength + extraLength);
    const entryZip64 = originalSize === 0xffffffff || compressedSize === 0xffffffff
      || localHeaderOffset === 0xffffffff || diskStart === 0xffff;
    if (entryZip64) {
      const extra = findZipExtra(extras, 1);
      if (!extra) invalid("ZIP64 entry extra field missing");
      let position = 0;
      if (originalSize === 0xffffffff) {
        originalSize = zip64Number(extra, position);
        position += 8;
      }
      if (compressedSize === 0xffffffff) {
        compressedSize = zip64Number(extra, position);
        position += 8;
      }
      if (localHeaderOffset === 0xffffffff) {
        localHeaderOffset = zip64Number(extra, position);
        position += 8;
      }
      if (diskStart === 0xffff) {
        if (position + 4 > extra.byteLength) invalid("truncated ZIP64 disk field");
        diskStart = extra.getUint32(position, true);
      }
    }
    const aes = method === 99 && flags & 1 ? readZipAes(extras) : null;
    const name = unicodePathExtra(extras, rawName)
      || (flags & 0x800 ? decoder.decode(rawName) : decodeCp437(rawName));
    entries.push({
      name,
      directory: name.endsWith("/"),
      safe: safePath(name),
      encrypted: Boolean(flags & 1),
      utf8: Boolean(flags & 0x800),
      method,
      aes,
      flags,
      crc32,
      compressedSize,
      originalSize,
      localHeaderOffset,
      diskStart,
      unixMode,
      symlink: (unixMode & 0xf000) === 0xa000,
      nameBytesLength: rawName.length,
      nameCrc32: nameChecksum(rawName),
      zip64: entryZip64,
    });
    offset = entryEnd;
  }
  if (offset !== central.length) invalid("central directory length mismatch");
  return { entries, count: entries.length, indexedBytes: tail.length + central.length + (zip64 ? 56 : 0),
    directoryOffset, directoryLength, zip64 };
}
