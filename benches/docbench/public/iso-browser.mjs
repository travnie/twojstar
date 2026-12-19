// ISO 9660 browsing. Vendored @tootallnate/iso9660 parses the directory tree
// (cooked 2048 and raw 2352 sector images); the strict local engine in
// iso-index.mjs gates cooked images and stays as fallback on library failure.
// Cooked images must yield identical structure in both parsers; any
// disagreement fails closed. Raw images skip the cross-check (strict engine
// reads cooked sectors only) — documented risk; entries whose payload is not
// one contiguous slice are marked unsafe instead, and declared multi-volume
// sets are rejected (per-record volume sequences are validated on cooked
// images only).
import { ISO_INDEX_LIMITS, isoSafePath, readIsoIndex as readStrictIsoIndex } from "./iso-index.mjs";
import { blobSectorReader, detectIsoImage, hasSync, isRawEntry, parseIso9660, RAW_SECTOR_SIZE, USER_SECTOR_SIZE } from "./vendor/iso9660.mjs";

// Byte budget for library parser reads (descriptors + directory sectors only;
// file payloads are never read while indexing).
const isoBrowserParseBudget = 4 * 1024 * 1024;

function isoBrowserInvalid(reason) {
  throw new Error(`ISO index unavailable: ${reason}`);
}

function isoBrowserAbort() {
  throw new DOMException("ISO indexing canceled.", "AbortError");
}

// Cancellation, image bounds, cumulative byte budget around the library
// parser, which applies no limits of its own.
function isoBrowserBudgetReader(reader, isCurrent) {
  let spent = 0;
  return {
    sectorSize: reader.sectorSize,
    sectorCount: reader.sectorCount,
    async read(lba, count) {
      if (!isCurrent()) isoBrowserAbort();
      if (!Number.isSafeInteger(lba) || !Number.isSafeInteger(count) || lba < 0 || count < 1
        || lba + count > reader.sectorCount) {
        isoBrowserInvalid("sector read outside the image");
      }
      spent += count * reader.sectorSize;
      if (spent > isoBrowserParseBudget) isoBrowserInvalid("parse byte budget exceeded");
      return reader.read(lba, count);
    },
  };
}

// Cross-check key: both parsers must agree on identity, payload address and
// safety verdict per entry. Multi-extent and extended-attribute records (which
// the library ignores) disagree and fail closed instead of slicing wrong bytes.
function isoBrowserCompareKey(entries) {
  return JSON.stringify(entries
    .map((entry) => [entry.name, entry.directory, entry.originalSize, entry.start, entry.safe])
    .sort((a, b) => {
      const ka = JSON.stringify(a);
      const kb = JSON.stringify(b);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    }));
}

// Library entries -> workspace shape. start = absolute byte offset, so the
// Files workspace slices payloads like TAR members.
async function isoBrowserMapEntries(blob, parsed, sectorSize, isCurrent) {
  const raw = sectorSize === RAW_SECTOR_SIZE;
  const entries = [];
  for (const entry of parsed.entries) {
    if (!isCurrent()) isoBrowserAbort();
    const directory = entry.isDirectory;
    let start = entry.lba * sectorSize;
    let safe = isoSafePath(entry.path) && !isRawEntry(entry);
    if (raw && !directory && !isRawEntry(entry)) {
      // Raw sectors carry headers between payloads: only a single-sector
      // payload is one contiguous slice, at that sector's user-data offset.
      // Multi-sector payloads are hidden, never sliced.
      if (entry.size > USER_SECTOR_SIZE) safe = false;
      else {
        const head = new Uint8Array(await blob.slice(start, start + 16).arrayBuffer());
        if (head.length < 16 || !hasSync(head)) safe = false;
        else if (head[15] === 1) start += 16;
        else if (head[15] === 2) start += 24;
        else safe = false;
      }
      // Only entries that stay safe are ever sliced; bound the actual slice.
      // Hidden entries are never read, so they cannot misreport truncation
      // (mode 2 sectors carry more than 2048 user bytes per sector).
      if (safe && start + entry.size > blob.size) {
        isoBrowserInvalid("file extent extends beyond the image");
      }
    }
    entries.push({
      name: entry.path,
      directory,
      safe,
      originalSize: directory ? 0 : entry.size,
      start,
    });
  }
  // NFC-lowercase duplicates ambiguous; hide all (same verdict as the strict
  // engine, so the cooked cross-check agrees).
  const names = new Map();
  for (const entry of entries) {
    const key = entry.name.normalize("NFC").toLowerCase();
    if (names.has(key)) {
      entry.safe = false;
      names.get(key).safe = false;
    }
    names.set(key, entry);
  }
  return entries;
}

// Raw path cannot validate per-record volume sequences (the library does not
// expose record flags); reject declared multi-volume sets at the PVD instead.
async function isoBrowserCheckRawVolume(blob, isCurrent) {
  if (!isCurrent()) isoBrowserAbort();
  const head = new Uint8Array(await blob.slice(
    16 * RAW_SECTOR_SIZE, 16 * RAW_SECTOR_SIZE + 24 + USER_SECTOR_SIZE,
  ).arrayBuffer());
  if (head.length < 16 + USER_SECTOR_SIZE || !hasSync(head)) isoBrowserInvalid("invalid raw sector header");
  const userStart = head[15] === 1 ? 16 : 24;
  const pvd = head.subarray(userStart, userStart + USER_SECTOR_SIZE);
  if (pvd.length < USER_SECTOR_SIZE) isoBrowserInvalid("invalid raw sector header");
  const view = new DataView(pvd.buffer, pvd.byteOffset + 120, 8);
  const setSize = view.getUint16(0, true);
  const sequence = view.getUint16(4, true);
  if (setSize !== view.getUint16(2, false) || sequence !== view.getUint16(6, false)) {
    isoBrowserInvalid("conflicting both-endian field");
  }
  if (setSize !== 1 || sequence !== 1) isoBrowserInvalid("multi-volume raw images are not supported");
}

export async function readIsoIndex(blob, isCurrent = () => true) {
  if (!(blob instanceof Blob) || !Number.isSafeInteger(blob.size)) throw new TypeError("Expected a local Blob.");
  const sectorSize = await detectIsoImage(blob);
  if (!isCurrent()) isoBrowserAbort();

  // No primary volume descriptor at sector 16 in either layout: defer to the
  // strict engine (wider descriptor window, reports the reason).
  if (sectorSize === null) return readStrictIsoIndex(blob, isCurrent);

  if (sectorSize === USER_SECTOR_SIZE) {
    // Cooked: strict engine is the gate; library must agree entry for entry.
    // Library failure -> strict result stands.
    const strict = await readStrictIsoIndex(blob, isCurrent);
    let parsed;
    try {
      parsed = await parseIso9660(isoBrowserBudgetReader(blobSectorReader(blob, sectorSize), isCurrent));
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      return strict;
    }
    if (parsed.entries.length > ISO_INDEX_LIMITS.maxEntries) isoBrowserInvalid("entry limit exceeded");
    const entries = await isoBrowserMapEntries(blob, parsed, sectorSize, isCurrent);
    if (isoBrowserCompareKey(entries) !== isoBrowserCompareKey(strict.entries)) {
      isoBrowserInvalid("inconsistent structure between parsers");
    }
    return { entries, volumeId: parsed.volumeId || strict.volumeId };
  }

  // Raw 2352: strict engine cannot read this layout; library result stands
  // without cross-check (documented risk above).
  await isoBrowserCheckRawVolume(blob, isCurrent);
  const parsed = await parseIso9660(isoBrowserBudgetReader(blobSectorReader(blob, sectorSize), isCurrent));
  if (parsed.entries.length > ISO_INDEX_LIMITS.maxEntries) isoBrowserInvalid("entry limit exceeded");
  const entries = await isoBrowserMapEntries(blob, parsed, sectorSize, isCurrent);
  return { entries, volumeId: parsed.volumeId };
}
