// Browser-local ZIP writer. Source File slices stay bounded.
import { validDestinationPath, createZipAesWorker } from "./zip-extract.mjs";
export const ZIP_PACK_LIMITS = Object.freeze({
  maxEntries: 100,
  maxSourceBytes: 512 * 1024 * 1024,
  maxMemoryBytes: 64 * 1024 * 1024,
  maxMemorySourceBytes: 56 * 1024 * 1024,
  maxStreamBytes: 600 * 1024 * 1024,
  chunkBytes: 128 * 1024,
  yieldEveryChunks: 16,
  maxPathBytes: 1024,
});

export const ZIP_PACK_PROFILES = Object.freeze({
  smart: Object.freeze({ level: 6, label: "Smart" }),
  store: Object.freeze({ level: null, label: "Store" }),
  fast: Object.freeze({ level: 1, label: "Fast" }),
  balanced: Object.freeze({ level: 3, label: "Balanced" }),
  maximum: Object.freeze({ level: 9, label: "Maximum" }),
});

const ALREADY_COMPRESSED = /\.(?:7z|aab|apk|avi|avif|br|bz2|cbz|crx|docm|docx|epub|flac|gif|gz|heic|heif|ipa|jar|jpe?g|m4a|mkv|mov|mp3|mp4|odp|ods|odt|ogg|opus|pdf|pkpass|png|pptm|pptx|rar|vsix|webm|webp|xlsm|xlsx|xpi|xz|zip|zst)$/iu;

export function zipCompressionFor(path, profile = "smart") {
  const selected = ZIP_PACK_PROFILES[profile];
  if (!Object.hasOwn(ZIP_PACK_PROFILES, profile) || !selected) {
    throw new Error("Unknown ZIP compression profile.");
  }
  const stored = selected.level === null
    || profile === "smart" && ALREADY_COMPRESSED.test(path);
  return Object.freeze({ method: stored ? 0 : 8,
    level: stored ? null : selected.level });
}

function zipMtime(file) {
  const oldest = new Date(1980, 0, 1).getTime();
  const newest = new Date(2099, 11, 31, 23, 59, 58).getTime();
  const recorded = Number.isSafeInteger(file.lastModified) && file.lastModified > 0
    ? file.lastModified : oldest;
  return new Date(Math.max(oldest, Math.min(newest, recorded)));
}

function abortIfRequested(signal) {
  if (signal?.aborted) throw new DOMException("ZIP packing canceled.", "AbortError");
}

function pathSegments(raw) {
  if (!validDestinationPath(raw) || raw.includes("\\")
    || new TextEncoder().encode(raw).length > ZIP_PACK_LIMITS.maxPathBytes) {
    throw new Error("Unsafe ZIP path: " + raw);
  }
  return raw.split("/");
}

// Match the archive tree and extraction destination identity; preserve spelling
// in the output, using the existing suffix rule only for colliding filenames.
function zipPackPathKey(path) {
  return path.normalize("NFC").toLowerCase();
}

export function planZipEntries(entries, { maxSourceBytes = ZIP_PACK_LIMITS.maxSourceBytes } = {}) {
  if (!Array.isArray(entries) || !entries.length || entries.length > ZIP_PACK_LIMITS.maxEntries) {
    throw new Error("Select between 1 and 100 local files.");
  }
  const used = new Set();
  const folders = new Map();
  const explicitFolders = new Set();
  const planned = [];
  let totalBytes = 0;

  for (const entry of entries) {
    const file = entry?.file;
    const size = file?.size;
    if (!file || typeof file.slice !== "function"
      || !Number.isSafeInteger(size) || size < 0 || size > ZIP_PACK_LIMITS.maxSourceBytes) {
      throw new Error("A selected source is missing or too large.");
    }
    const directory = entry.directory === true;
    const rawPath = entry.path || entry.name || file.name;
    const parts = pathSegments(directory ? rawPath.replace(/\/$/u, "") : rawPath);
    for (let i = 1; i < parts.length + (directory ? 1 : 0); i += 1) {
      const folder = parts.slice(0, i).join("/");
      const key = zipPackPathKey(folder);
      if (used.has(key) || (folders.has(key) && folders.get(key) !== folder)) {
        throw new Error("Conflicting ZIP folder path: " + folder);
      }
      folders.set(key, folder);
    }
    if (directory) {
      const path = parts.join("/") + "/";
      const key = zipPackPathKey(path);
      if (size !== 0 || explicitFolders.has(key)) throw new Error("Invalid or duplicate ZIP directory.");
      explicitFolders.add(key);
      planned.push(Object.freeze({ id: entry.id, path, file, size, directory: true }));
      continue;
    }
    const parent = parts.slice(0, -1).join("/");
    const filename = parts.at(-1);
    const dot = filename.lastIndexOf(".");
    const stem = dot > 0 ? filename.slice(0, dot) : filename;
    const ext = dot > 0 ? filename.slice(dot) : "";
    let candidate = parts.join("/");
    let suffix = 2;
    if (folders.has(zipPackPathKey(candidate))) {
      throw new Error("Conflicting ZIP file and folder path: " + candidate);
    }
    while (used.has(zipPackPathKey(candidate))) {
      candidate = (parent ? parent + "/" : "") + stem + " (" + suffix++ + ")" + ext;
      if (folders.has(zipPackPathKey(candidate))) {
        throw new Error("Conflicting ZIP file and folder path: " + candidate);
      }
      if (new TextEncoder().encode(candidate).length > ZIP_PACK_LIMITS.maxPathBytes) {
        throw new Error("ZIP path exceeds length limit.");
      }
    }
    used.add(zipPackPathKey(candidate));
    totalBytes += size;
    if (totalBytes > maxSourceBytes) throw new Error("Selected files exceed ZIP size limit.");
    planned.push(Object.freeze({ id: entry.id, path: candidate, file, size }));
  }
  return Object.freeze({ items: planned, totalBytes });
}

export function createMemoryZipSink({ maxBytes = ZIP_PACK_LIMITS.maxMemoryBytes } = {}) {
  const chunks = [];
  let size = 0;
  return {
    async write(bytes) {
      if (size + bytes.length > maxBytes) throw new Error("ZIP exceeds browser memory export limit.");
      chunks.push(bytes.slice());
      size += bytes.length;
    },
    async close() {
      return new Blob(chunks, { type: "application/zip" });
    },
    async abort() {
      chunks.length = 0;
      size = 0;
    },
  };
}

export async function packZip(entries, {
  zipApi,
  sink,
  signal,
  profile = "smart",
  maxSourceBytes = ZIP_PACK_LIMITS.maxSourceBytes,
  maxOutputBytes = ZIP_PACK_LIMITS.maxStreamBytes,
  onProgress = () => {},
} = {}) {
  const plan = planZipEntries(entries, { maxSourceBytes });
  zipCompressionFor("", profile);
  if (!zipApi?.Zip || !zipApi?.ZipDeflate) {
    throw new Error("ZIP compression engine unavailable.");
  }
  if (typeof sink?.write !== "function" || typeof sink.close !== "function"
    || typeof sink.abort !== "function") throw new TypeError("ZIP output sink required.");

  let outputBytes = 0;
  let readBytes = 0;
  let chunksRead = 0;
  let completed = false;
  let zipError = null;
  let writing = Promise.resolve();
  let archive;

  try {
    abortIfRequested(signal);
    archive = new zipApi.Zip((error, bytes, final) => {
      if (error) {
        zipError = error;
        return;
      }
      if (bytes?.length && !zipError) {
        outputBytes += bytes.length;
        if (outputBytes > maxOutputBytes) {
          zipError = new Error("ZIP exceeds output size limit.");
          return;
        }
        writing = writing.then(() => sink.write(bytes));
      }
      if (final) completed = true;
    });

    for (const [index, item] of plan.items.entries()) {
      abortIfRequested(signal);
      const compression = zipCompressionFor(item.path, item.directory ? "store" : profile);
      if (compression.method === 0 && !zipApi.ZipPassThrough) {
        throw new Error("ZIP store encoder unavailable.");
      }
      const stream = compression.method === 0
        ? new zipApi.ZipPassThrough(item.path)
        : new zipApi.ZipDeflate(item.path, { level: compression.level });
      stream.mtime = zipMtime(item.file);
      archive.add(stream);
      for (let offset = 0; offset < item.size; offset += ZIP_PACK_LIMITS.chunkBytes) {
        abortIfRequested(signal);
        const end = Math.min(item.size, offset + ZIP_PACK_LIMITS.chunkBytes);
        const bytes = new Uint8Array(await item.file.slice(offset, end).arrayBuffer());
        if (bytes.length !== end - offset) throw new Error("Source changed during ZIP packing.");
        abortIfRequested(signal);
        stream.push(bytes, false);
        await writing;
        if (zipError) throw zipError;
        readBytes += bytes.length;
        onProgress({ filesDone: index, filesTotal: plan.items.length,
          bytesDone: readBytes, bytesTotal: plan.totalBytes, path: item.path });
        if (++chunksRead % ZIP_PACK_LIMITS.yieldEveryChunks === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      stream.push(new Uint8Array(0), true);
      await writing;
      if (zipError) throw zipError;
      onProgress({ filesDone: index + 1, filesTotal: plan.items.length,
        bytesDone: readBytes, bytesTotal: plan.totalBytes, path: item.path });
    }
    archive.end();
    await writing;
    if (zipError) throw zipError;
    abortIfRequested(signal);
    if (!completed) throw new Error("ZIP writer did not finish.");
    onProgress({ phase: "committing", filesDone: plan.items.length,
      filesTotal: plan.items.length, bytesDone: readBytes, bytesTotal: plan.totalBytes });
    const output = await sink.close();
    return { output, outputBytes, sourceBytes: plan.totalBytes, files: plan.items.length };
  } catch (error) {
    archive?.terminate?.();
    try { await sink.abort(); } catch { /* Preserve original error. */ }
    throw error;
  }
}

// AES uses the same validated plan and sink contract as plain ZIP. Never load
// the AES runtime or initialize a worker for ordinary archives.
export async function packZipAes(entries, {
  password,
  sink,
  signal,
  profile = "smart",
  maxSourceBytes = ZIP_PACK_LIMITS.maxSourceBytes,
  maxOutputBytes = ZIP_PACK_LIMITS.maxStreamBytes,
  onProgress = () => {},
  workerFactory = createZipAesWorker,
} = {}) {
  if (typeof sink?.write !== "function" || typeof sink.close !== "function"
    || typeof sink.abort !== "function") throw new TypeError("ZIP output sink required.");
  let worker;
  let release;
  let cleanup;
  let outputBytes = 0;
  let pendingWrite = Promise.resolve();
  let stopped = false;
  const stopWorker = () => {
    stopped = true;
    worker?.terminate();
    worker = undefined;
  };
  try {
    const plan = planZipEntries(entries, { maxSourceBytes });
    zipCompressionFor("", profile);
    if (typeof password !== "string" || !password.length || password.length > 1024) {
      throw new Error("Enter a ZIP password (up to 1024 characters).");
    }
    abortIfRequested(signal);
    ({ worker, release } = workerFactory());
    await new Promise((resolve, reject) => {
      const abort = () => reject(new DOMException("ZIP packing canceled.", "AbortError"));
      let timer;
      const resetTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => reject(new Error("ZIP AES writer timed out.")), 60_000);
      };
      cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      };
      signal?.addEventListener("abort", abort, { once: true });
      resetTimer();
      let expectedSeq = 1;
      let writing = false;
      worker.onmessage = ({ data }) => {
        if (stopped) return;
        resetTimer();
        if (data?.kind === "chunk") {
          if (writing || data.seq !== expectedSeq || !(data.bytes instanceof Uint8Array)
            || outputBytes + data.bytes.byteLength > maxOutputBytes) {
            reject(new Error("ZIP exceeds output size limit or received invalid data."));
            return;
          }
          writing = true;
          outputBytes += data.bytes.byteLength;
          pendingWrite = Promise.resolve().then(() => sink.write(data.bytes));
          pendingWrite.then(() => {
            writing = false;
            if (stopped || signal?.aborted) return;
            try {
              worker.postMessage({ kind: "ack", seq: expectedSeq++ });
              resetTimer();
            } catch (error) { reject(error); }
          }, reject);
        } else if (data?.kind === "progress") {
          if (!Number.isFinite(data.bytesDone) || data.bytesDone < 0 || data.bytesDone > plan.totalBytes
            || !Number.isInteger(data.filesDone) || data.filesDone < 0 || data.filesDone > plan.items.length) {
            reject(new Error("Invalid ZIP AES progress."));
            return;
          }
          try {
            onProgress({ filesDone: data.filesDone, filesTotal: plan.items.length,
              bytesDone: data.bytesDone, bytesTotal: plan.totalBytes });
          } catch (error) { reject(error); }
        } else if (data?.kind === "done" && !writing && outputBytes > 0) {
          resolve();
        } else {
          reject(new Error("ZIP AES writer failed."));
        }
      };
      worker.onerror = () => reject(new Error("ZIP AES worker failed."));
      worker.onmessageerror = () => reject(new Error("Invalid ZIP AES worker response."));
      worker.postMessage({
        kind: "pack", password,
        items: plan.items.map((item) => ({
          path: item.path, file: item.file, size: item.size, directory: Boolean(item.directory),
          level: zipCompressionFor(item.path, item.directory ? "store" : profile).level ?? 0,
          lastModDate: zipMtime(item.file),
        })),
      });
    });
    abortIfRequested(signal);
    stopped = true;
    onProgress({ phase: "committing", filesDone: plan.items.length, filesTotal: plan.items.length,
      bytesDone: plan.totalBytes, bytesTotal: plan.totalBytes });
    const output = await sink.close();
    return { output, outputBytes, sourceBytes: plan.totalBytes, files: plan.items.length };
  } catch (error) {
    stopWorker();
    // Do not abort the sink while its final write is still in flight.
    try { await pendingWrite; } catch { /* Preserve original error. */ }
    try { await sink.abort(); } catch { /* Preserve original error. */ }
    throw error;
  } finally {
    cleanup?.();
    stopWorker();
    release?.();
  }
}
