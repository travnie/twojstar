// ISO 9660 volume descriptors and directory records. Bounded slice reads;
// file payloads are never read while indexing. Entry data is addressed by
// absolute byte offsets so the Files workspace can slice it like TAR members.
export const ISO_INDEX_LIMITS = Object.freeze({
  maxEntries: 2000,
  maxDirectoryBytes: 2 * 1024 * 1024,
  maxDepth: 20,
  maxPathChars: 2048,
  descriptorSectors: 8,
});

const ISO_SECTOR_BYTES = 2048;
const ISO_DESCRIPTOR_OFFSET = 16 * ISO_SECTOR_BYTES;
const isoTextDecoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });

function invalidIso(reason) {
  throw new Error(`ISO index unavailable: ${reason}`);
}

function asciiAt(bytes, start, length) {
  if (start < 0 || start + length > bytes.length) return "";
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function bothEndian32(bytes, offset) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  const little = view.getUint32(0, true);
  if (little !== view.getUint32(4, false)) invalidIso("conflicting both-endian field");
  return little;
}

function bothEndian16(bytes, offset) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
  const little = view.getUint16(0, true);
  if (little !== view.getUint16(2, false)) invalidIso("conflicting both-endian field");
  return little;
}

function parseRecord(bytes, offset) {
  const length = bytes[offset];
  if (length < 34 || offset + length > bytes.length) invalidIso("invalid directory record length");
  if (offset % ISO_SECTOR_BYTES + length > ISO_SECTOR_BYTES) {
    invalidIso("directory record crosses a sector boundary");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
  const extent = view.getUint32(2, true);
  if (extent !== view.getUint32(6, false)) invalidIso("conflicting both-endian extent");
  const size = view.getUint32(10, true);
  if (size !== view.getUint32(14, false)) invalidIso("conflicting both-endian size");
  const nameLength = bytes[offset + 32];
  if (33 + nameLength > length) invalidIso("directory record name overruns the record");
  return {
    length,
    extent,
    size,
    extAttrLength: bytes[offset + 1],
    flags: bytes[offset + 25],
    unitSize: bytes[offset + 26],
    gapSize: bytes[offset + 27],
    volumeSequence: bothEndian16(bytes, offset + 28),
    nameBytes: bytes.subarray(offset + 33, offset + 33 + nameLength),
  };
}

function recordName(nameBytes) {
  if (nameBytes.length === 1 && (nameBytes[0] === 0 || nameBytes[0] === 1)) {
    return nameBytes[0] === 0 ? "." : "..";
  }
  // Strip the ISO 9660 version suffix (";1") and the empty-extension
  // separator ("README.;1" -> "README"), matching the library parser so
  // both engines agree on names.
  return isoTextDecoder.decode(nameBytes).replace(/;[0-9]+$/u, "").replace(/\.$/u, "");
}

export function isoSafePath(name) {
  return name.length > 0 && name.length <= ISO_INDEX_LIMITS.maxPathChars
    && !name.startsWith("/") && !name.includes("\\") && !/^[A-Za-z]:/u.test(name)
    && !/[\x00-\x1f\x7f<>:"|?*\p{Bidi_Control}\u200b-\u200d\u2060\ufeff]/u.test(name)
    && name.split("/").every((part) => part && part !== ".." && part !== "."
      && !/[. ]$/u.test(part)
      && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(part));
}

export async function readIsoIndex(blob, isCurrent = () => true) {
  if (!(blob instanceof Blob) || !Number.isSafeInteger(blob.size)) throw new TypeError("Expected a local Blob.");
  if (blob.size < ISO_DESCRIPTOR_OFFSET + ISO_SECTOR_BYTES) {
    invalidIso("image is too small for a volume descriptor");
  }

  // Primary volume descriptor within the bounded descriptor window.
  const window = new Uint8Array(await blob.slice(
    ISO_DESCRIPTOR_OFFSET,
    ISO_DESCRIPTOR_OFFSET + ISO_INDEX_LIMITS.descriptorSectors * ISO_SECTOR_BYTES,
  ).arrayBuffer());
  if (!isCurrent()) throw new DOMException("ISO indexing canceled.", "AbortError");
  let pvd = null;
  for (let sector = 0; sector < ISO_INDEX_LIMITS.descriptorSectors; sector += 1) {
    const offset = sector * ISO_SECTOR_BYTES;
    if (offset + 7 > window.length) break;
    const type = window[offset];
    if (type === 255) break;
    if (type === 1 && asciiAt(window, offset + 1, 5) === "CD001" && window[offset + 6] === 1) {
      pvd = window.subarray(offset, offset + ISO_SECTOR_BYTES);
      break;
    }
  }
  if (!pvd) invalidIso("primary volume descriptor missing");

  const blockView = new DataView(pvd.buffer, pvd.byteOffset + 128, 4);
  const blockSize = blockView.getUint16(0, true);
  if (blockSize !== blockView.getUint16(2, false)) invalidIso("conflicting both-endian block size");
  if (blockSize !== ISO_SECTOR_BYTES) invalidIso(`unsupported logical block size ${blockSize}`);
  const volumeSpaceSize = bothEndian32(pvd, 80);
  if (volumeSpaceSize * blockSize > blob.size) invalidIso("volume space extends beyond the image");
  const root = parseRecord(pvd, 156);
  if (!(root.flags & 0x02)) invalidIso("root record is not a directory");
  const volumeSequence = bothEndian16(pvd, 124);
  if (root.volumeSequence !== volumeSequence) invalidIso("record belongs to another volume");
  const volumeId = isoTextDecoder.decode(pvd.subarray(40, 72)).replace(/[ \u0000]+$/u, "");

  const entries = [];
  const names = new Map();
  let directoryBytes = 0;
  let entryCount = 0;

  function pushEntry(entry) {
    const key = entry.name.normalize("NFC").toLowerCase();
    if (names.has(key)) {
      entry.safe = false;
      names.get(key).safe = false;
    }
    names.set(key, entry);
    entries.push(entry);
  }

  // An extended attribute record, when present, occupies the first blocks of
  // the extent; the file section follows it.
  const dataStart = (record) => (record.extent + record.extAttrLength) * blockSize;

  async function walk(record, path, depth) {
    if (depth > ISO_INDEX_LIMITS.maxDepth) invalidIso("directory depth limit exceeded");
    directoryBytes += record.size;
    if (directoryBytes > ISO_INDEX_LIMITS.maxDirectoryBytes) invalidIso("directory data limit exceeded");
    const start = dataStart(record);
    if (!Number.isSafeInteger(start) || start + record.size > blob.size) invalidIso("directory extends beyond the image");
    const data = new Uint8Array(await blob.slice(start, start + record.size).arrayBuffer());
    if (!isCurrent()) throw new DOMException("ISO indexing canceled.", "AbortError");
    let offset = 0;
    while (offset < data.length) {
      if (data[offset] === 0) {
        // Records never cross sector boundaries; skip the sector padding.
        offset = (Math.floor(offset / blockSize) + 1) * blockSize;
        continue;
      }
      const record = parseRecord(data, offset);
      if (record.volumeSequence !== volumeSequence) invalidIso("record belongs to another volume");
      offset += record.length;
      const name = recordName(record.nameBytes);
      if (name === "." || name === "..") continue;
      if (++entryCount > ISO_INDEX_LIMITS.maxEntries) invalidIso("entry limit exceeded");
      const fullPath = path ? `${path}/${name}` : name;
      const directory = Boolean(record.flags & 0x02);
      // Multi-extent and interleaved payloads cannot be addressed by one slice;
      // associated files are resource forks, not standalone content.
      const unsupported = Boolean(record.flags & 0x80) || Boolean(record.flags & 0x04)
        || record.unitSize !== 0 || record.gapSize !== 0;
      if (directory && unsupported) invalidIso("unsupported directory record flags");
      const safe = isoSafePath(fullPath) && !unsupported;
      const entry = {
        name: fullPath,
        directory,
        safe,
        originalSize: directory ? 0 : record.size,
        start: dataStart(record),
      };
      if (!directory && entry.start + record.size > blob.size) invalidIso("file extent extends beyond the image");
      pushEntry(entry);
      // Recurse into every directory, even unsafe-named ones: children inherit
      // safe=false through their full path, and the library parser lists them
      // too — skipping them here would make the cooked cross-check reject the
      // whole image over a subtree that is hidden either way.
      if (directory) await walk(record, fullPath, depth + 1);
    }
  }

  await walk(root, "", 0);
  return { entries, volumeId };
}
