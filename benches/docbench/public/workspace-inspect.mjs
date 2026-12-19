// Workspace inspection adapters shared by the visible Files UI and the WebMCP
// tools: archive entry listing and embedded-metadata reads by existing Files
// ID. Results are typed and bounded — entry names/sizes and metadata fields
// only, never entry content or cover bytes.
import { inspectLocalFile } from "./file-signatures.mjs";
import { readZipIndex } from "./zip-index.mjs";
import { decompressGzipTar, readTarIndex } from "./tar-index.mjs";
import { readIsoIndex } from "./iso-browser.mjs";
import { runWasmArchiveJob } from "./archive-engine.mjs";

export const ARCHIVE_LIST_LIMITS = Object.freeze({
  maxEntries: 2000,
  maxNameChars: 1024,
});

const METADATA_FIELD_LIMIT = 64;
const METADATA_LABEL_CHARS = 128;
const METADATA_VALUE_CHARS = 256;
const GPS_LABEL = /gps|location|coordinate|latitude|longitude/i;

// Archive names can be huge (ZIP allows 64 KiB, TAR longname/PAX is
// unbounded), so every row name is capped to keep responses bounded.
function boundedName(name) {
  const value = String(name);
  return value.length > ARCHIVE_LIST_LIMITS.maxNameChars
    ? { name: value.slice(0, ARCHIVE_LIST_LIMITS.maxNameChars), nameTruncated: true }
    : { name: value, nameTruncated: false };
}

function zipEntryRow(entry) {
  return {
    ...boundedName(entry.name),
    directory: entry.directory,
    safe: entry.safe,
    encrypted: entry.encrypted,
    aes: Boolean(entry.aes),
    method: entry.method,
    crc32: entry.crc32 >>> 0,
    originalSize: entry.originalSize,
    compressedSize: entry.compressedSize,
  };
}

function tarEntryRow(entry) {
  return {
    ...boundedName(entry.name),
    directory: entry.directory,
    safe: entry.safe,
    originalSize: entry.originalSize,
  };
}

function wasmEntryRow(entry) {
  return {
    ...boundedName(entry.name),
    directory: entry.directory,
    safe: entry.safe,
    special: entry.special,
    encrypted: entry.encrypted,
    originalSize: entry.originalSize,
    compressedSize: Number.isSafeInteger(entry.compressedSize) ? entry.compressedSize : null,
    crc: entry.crc || null,
    checksum: entry.checksum,
  };
}

/**
 * @param deps.getEntry (id) => { id, name, path, file } | null
 */
export function createArchiveWorkspace({ getEntry }) {
  if (typeof getEntry !== "function") throw new TypeError("createArchiveWorkspace needs a getEntry callback.");

  async function listArchive(id, { signal, password = "", maxEntries = ARCHIVE_LIST_LIMITS.maxEntries } = {}) {
    try {
      const entry = getEntry(id);
      if (!entry) return { ok: false, error: "Unknown or stale file ID." };
      if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > ARCHIVE_LIST_LIMITS.maxEntries) {
        return { ok: false, error: `maxEntries must be an integer between 1 and ${ARCHIVE_LIST_LIMITS.maxEntries}.` };
      }
      if (typeof password !== "string" || password.length > 256) {
        return { ok: false, error: "Invalid password." };
      }
      const info = await inspectLocalFile(entry.file);
      const compressedTar = info.signature === "gzip" && /(?:\.tar\.gz|\.tgz)$/iu.test(entry.name);
      let format;
      let index;
      if (info.format === "zip") {
        format = "zip";
        index = await readZipIndex(entry.file);
      } else if (info.format === "tar") {
        format = "tar";
        index = await readTarIndex(entry.file, () => !signal?.aborted);
      } else if (info.format === "iso") {
        format = "iso";
        index = await readIsoIndex(entry.file, () => !signal?.aborted);
      } else if (compressedTar) {
        format = "tar.gz";
        const tar = await decompressGzipTar(entry.file, signal);
        index = await readTarIndex(tar, () => !signal?.aborted);
      } else if (info.signature === "sevenz" || info.signature === "rar") {
        format = info.signature === "sevenz" ? "7z" : "rar";
        index = await runWasmArchiveJob(entry.file, "list", { password, signal });
      } else {
        return { ok: false, error: "Not a supported archive.", format: info.format || null, signature: info.signature || null };
      }
      signal?.throwIfAborted();
      const all = index.entries;
      const rows = all.slice(0, maxEntries).map((entry) =>
        format === "zip" ? zipEntryRow(entry)
          : format === "tar" || format === "tar.gz" || format === "iso" ? tarEntryRow(entry)
          : wasmEntryRow(entry));
      signal?.throwIfAborted();
      return {
        ok: true,
        format,
        count: all.length,
        truncated: all.length > maxEntries,
        // Same verdict as the visible preview: index-level or entry-level zip64.
        zip64: format === "zip" ? Boolean(index.zip64) || all.some((entry) => entry.zip64) : undefined,
        entries: rows,
      };
    } catch (error) {
      if (error?.name === "AbortError") return { ok: false, error: "Canceled.", canceled: true };
      return { ok: false, error: error?.message || String(error) };
    }
  }

  return Object.freeze({ listArchive });
}

// Bounded embedded-metadata view: GPS fields require explicit opt-in, cover
// bytes never cross this boundary (only a boolean), values are truncated.
export function sanitizeEmbeddedMetadata(result, { includeGps = false } = {}) {
  if (!result || !Array.isArray(result.fields)) return { ok: false, error: "No embedded metadata result." };
  const fields = [];
  let withheld = 0;
  let truncated = Boolean(result.truncated);
  for (const pair of result.fields) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const label = String(pair[0]);
    if (!includeGps && GPS_LABEL.test(label)) {
      withheld++;
      continue;
    }
    if (fields.length >= METADATA_FIELD_LIMIT) {
      truncated = true;
      break;
    }
    fields.push([label.slice(0, METADATA_LABEL_CHARS), String(pair[1]).slice(0, METADATA_VALUE_CHARS)]);
  }
  return {
    ok: true,
    fields,
    truncated,
    withheldSensitive: withheld,
    location: includeGps ? Boolean(result.location) : undefined,
    hasCover: Boolean(result.cover),
  };
}
