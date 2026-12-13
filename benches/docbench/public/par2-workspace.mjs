// PAR2 workspace adapter: one implementation shared by the visible Files UI
// and the WebMCP tools. Works on store callbacks, never on a hidden second store.
// Results are typed and bounded: no raw file content crosses this boundary.
import { readPar2Index, PAR2_LIMITS } from "./par2-index.mjs";
import { verifyPar2File, PAR2_VERIFY_LIMITS } from "./par2-verify.mjs";
import { repairPar2, PAR2_REPAIR_LIMITS } from "./par2-repair.mjs";
import { createPar2, PAR2_CREATE_LIMITS } from "./par2-create.mjs";

export const isPar2FileName = (name) => /\.par2$/iu.test(String(name || ""));
export const par2BaseName = (name) => String(name).replace(/\.vol\d+\+\d+\.par2$/iu, ".par2");
const par2VolumeStart = (name) => {
  const match = /\.vol(\d+)\+\d+\.par2$/iu.exec(String(name));
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
};

// Repaired outputs are imported under a distinct name so the damaged original
// entry is never overwritten: report.pdf -> report.repaired.pdf. The suffix
// goes into the basename only, never into a directory segment (v1.2/README ->
// v1.2/README.repaired).
export function par2RepairedName(name) {
  const value = String(name);
  const slash = value.lastIndexOf("/");
  const dir = slash >= 0 ? value.slice(0, slash + 1) : "";
  const base = slash >= 0 ? value.slice(slash + 1) : value;
  const dot = base.lastIndexOf(".");
  return dir + (dot > 0 ? base.slice(0, dot) + ".repaired" + base.slice(dot) : base + ".repaired");
}

export function par2WorkspaceCapabilities() {
  return Object.freeze({
    kind: "par2",
    verify: true,
    create: true,
    repair: true,
    limits: Object.freeze({
      ...PAR2_CREATE_LIMITS,
      index: PAR2_LIMITS,
      verify: PAR2_VERIFY_LIMITS,
      repair: PAR2_REPAIR_LIMITS,
    }),
  });
}

/**
 * @param deps.listEntries () => Array<{id, name, path, file}>
 * @param deps.getEntry (id) => entry | null
 * @param deps.importFile (name, blob) => {ok, id?} — adds an entry to the same visible store
 * @param deps.getSpark () => spark-md5 (SparkMD5.ArrayBuffer) or falsy
 */
export function createPar2Workspace({ listEntries, getEntry, importFile, getSpark }) {
  if (typeof listEntries !== "function" || typeof getEntry !== "function"
    || typeof importFile !== "function" || typeof getSpark !== "function") {
    throw new TypeError("createPar2Workspace needs listEntries, getEntry, importFile and getSpark callbacks.");
  }
  const sparkOrThrow = () => {
    const spark = getSpark();
    if (!spark?.ArrayBuffer?.hash) throw new Error("spark-md5 (SparkMD5.ArrayBuffer) is unavailable.");
    return spark;
  };
  const allEntries = () => listEntries().map((entry) => getEntry(entry.id)).filter(Boolean);

  // Match by full virtual path so same-basename sets in different folders
  // (a/set.par2 vs b/set.par2) never mix.
  function collectSet(activeEntry) {
    const base = par2BaseName(activeEntry.path || activeEntry.name);
    const isVolume = (entry) => /\.vol\d+\+\d+\.par2$/iu.test(entry.name);
    const all = allEntries();
    const baseEntry = all.find((entry) => !isVolume(entry)
      && isPar2FileName(entry.name) && par2BaseName(entry.path || entry.name) === base) || null;
    const volumeEntries = all
      .filter((entry) => entry !== baseEntry && isPar2FileName(entry.name)
        && par2BaseName(entry.path || entry.name) === base)
      .sort((a, b) => par2VolumeStart(a.name) - par2VolumeStart(b.name));
    return { baseEntry, volumeEntries: baseEntry ? [baseEntry, ...volumeEntries] : volumeEntries };
  }

  function findSource(name) {
    const all = allEntries();
    const hit = all.find((entry) => (entry.path || entry.name) === name)
      || all.find((entry) => entry.name === name);
    return hit || null;
  }

  async function readSetIndex(id, signal) {
    const entry = getEntry(id);
    if (!entry || !isPar2FileName(entry.name)) {
      return { error: "Not a .par2 file ID in this workspace." };
    }
    const set = collectSet(entry);
    if (!set.baseEntry) return { error: "The base .par2 file is not in the workspace." };
    const volumeBlobs = set.volumeEntries.map((item) => item.file);
    const index = await readPar2Index(volumeBlobs, { signal });
    return { entry, index, volumeBlobs, volumeNames: set.volumeEntries.map((item) => item.name) };
  }

  async function verifySet(id, { signal } = {}) {
    try {
      const spark = sparkOrThrow();
      const loaded = await readSetIndex(id, signal);
      if (loaded.error) return { ok: false, error: loaded.error };
      const { entry, index, volumeNames } = loaded;
      const files = [];
      for (const file of index.files) {
        signal?.throwIfAborted();
        const source = findSource(file.name);
        const row = { name: file.name, size: file.size, present: Boolean(source) };
        if (source) {
          const result = await verifyPar2File(index, file, source.file, { spark, signal });
          row.ok = result.ok;
          row.damagedSlices = result.damagedSlices.length;
          row.fullHashOk = result.fullHashOk;
        } else {
          row.ok = false;
          row.damagedSlices = Math.ceil(file.size / index.blockSize);
          row.fullHashOk = false;
        }
        files.push(row);
      }
      return {
        ok: true,
        baseName: par2BaseName(entry.path || entry.name),
        blockSize: index.blockSize,
        recoverySlices: index.recoverySlices.length,
        volumes: volumeNames,
        files,
      };
    } catch (error) {
      if (error?.name === "AbortError") return { ok: false, error: "Canceled.", canceled: true };
      return { ok: false, error: error?.message || String(error) };
    }
  }

  async function repairSet(id, { signal } = {}) {
    try {
      const spark = sparkOrThrow();
      const loaded = await readSetIndex(id, signal);
      if (loaded.error) return { ok: false, canRepair: false, error: loaded.error };
      const { index, volumeBlobs } = loaded;
      const present = new Map();
      for (const file of index.files) {
        const source = findSource(file.name);
        if (source) present.set(file.name, source.file);
      }
      const result = await repairPar2(index, present, volumeBlobs, { spark, signal });
      if (!result.canRepair) return { ok: false, canRepair: false, reason: result.reason };
      const files = [];
      const importErrors = [];
      for (const entry of result.files) {
        const row = {
          name: entry.name,
          ok: entry.ok,
          repaired: entry.repaired,
          repairedSlices: entry.repairedSlices?.length ?? 0,
        };
        if (entry.repaired && entry.ok && entry.blob) {
          const importedName = par2RepairedName(entry.name);
          const imported = importFile(importedName, entry.blob);
          if (imported?.ok) {
            row.importedName = importedName;
            row.importedId = imported.id;
          } else {
            row.importError = `Repaired but not added to the workspace (queue full?): ${importedName}`;
            importErrors.push(row.importError);
          }
        }
        files.push(row);
      }
      return {
        ok: result.allOk && importErrors.length === 0,
        canRepair: true,
        repaired: result.repaired,
        importErrors,
        files,
      };
    } catch (error) {
      if (error?.name === "AbortError") return { ok: false, error: "Canceled.", canceled: true };
      return { ok: false, error: error?.message || String(error) };
    }
  }

  async function createSet(ids, { redundancy = 0.1, baseName, blockSize = 16 * 1024, signal } = {}) {
    try {
      if (!Array.isArray(ids) || !ids.length || ids.length > PAR2_CREATE_LIMITS.maxFiles
        || ids.some((id) => typeof id !== "string" || !id || id.length > 128)) {
        return { ok: false, error: "ids must be 1..2000 workspace file IDs." };
      }
      const entries = ids.map((id) => getEntry(id));
      if (entries.some((entry) => !entry)) return { ok: false, error: "Unknown or stale file ID." };
      const stem = entries[0].name.replace(/\.[^.]*$/u, "");
      const name = baseName || (entries.length === 1 && stem ? stem : "docbench-files");
      const created = await createPar2(
        entries.map((entry) => ({ name: entry.path || entry.name, blob: entry.file })),
        { baseName: name, blockSize, redundancy, spark: sparkOrThrow(), signal },
      );
      const outputs = [];
      const failed = [];
      for (const [outputName, blob] of [
        [created.baseName, created.base],
        ...created.volumes.map((volume) => [volume.name, volume.blob]),
      ]) {
        const imported = importFile(outputName, blob);
        if (imported?.ok) outputs.push({ name: outputName, id: imported.id });
        else {
          outputs.push({ name: outputName, id: null });
          failed.push(outputName);
        }
      }
      if (failed.length) {
        return { ok: false, error: `Could not add to the workspace (queue full?): ${failed.join(", ")}`, outputs };
      }
      return {
        ok: true,
        baseName: created.baseName,
        report: {
          blockSize: created.report.blockSize,
          sourceBlocks: created.report.sourceBlocks,
          recoverySlices: created.report.recoverySlices,
          recoveryBytes: created.report.recoveryBytes,
          files: created.report.files.map((file) => ({ name: file.name, size: file.size, slices: file.slices })),
        },
        outputs,
      };
    } catch (error) {
      if (error?.name === "AbortError") return { ok: false, error: "Canceled.", canceled: true };
      return { ok: false, error: error?.message || String(error) };
    }
  }

  return Object.freeze({ verifySet, repairSet, createSet });
}
