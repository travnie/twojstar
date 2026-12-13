// PAR2 v2 repair: reconstruct damaged/missing source slices from recovery
// slices using GF(2^16) Vandermonde inversion (par2cmdline-compatible).
// Never overwrites the damaged original — repaired files are returned as new
// Blobs and re-verified against the index before being reported as ok.
import { gf16Mul, invertMatrix16, recoveryCoefficient } from "./gf16.mjs";
import { verifyPar2File } from "./par2-verify.mjs";

export const PAR2_REPAIR_LIMITS = Object.freeze({
  maxDamagedBlocks: 512, // d^3 Gauss-Jordan + d x d matrix budget stays sane
  maxRecoveryBytes: 256 * 1024 * 1024,
  maxBlockBytes: 512 * 1024 * 1024,
  maxTotalSourceBytes: 512 * 1024 * 1024, // present source blocks held as GF16 words
});

function wordsOf(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Uint16Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = view.getUint16(i * 2, true);
  return out;
}

function bytesOfWords(words) {
  const out = new Uint8Array(words.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < words.length; i++) view.setUint16(i * 2, words[i], true);
  return out;
}

/**
 * @param index result of readPar2Index
 * @param files Map<name, Blob | null | undefined> current file contents (null = missing)
 * @param volumes PAR2 volume Blobs (same array passed to readPar2Index)
 */
export async function repairPar2(index, files, volumes, { spark, signal, limits = PAR2_REPAIR_LIMITS } = {}) {
  const blockSize = index.blockSize;
  if (!Number.isSafeInteger(blockSize) || blockSize <= 0 || blockSize > limits.maxBlockBytes) {
    throw new Error("PAR2 block size exceeds the repair limit.");
  }
  if (blockSize % 2 !== 0) throw new Error("PAR2 repair requires an even block size.");
  const wordsPerBlock = blockSize >> 1;

  // Global source-block layout: files in Main packet order, slices per file.
  const fileOffsets = new Map();
  let totalBlocks = 0;
  let totalSourceBytes = 0;
  for (const file of index.files) {
    fileOffsets.set(file.id, totalBlocks);
    totalBlocks += Math.ceil(file.size / blockSize);
    totalSourceBytes += file.size;
  }
  if (totalSourceBytes > limits.maxTotalSourceBytes) {
    return { canRepair: false, reason: "Source data exceeds the 512 MiB repair budget.", files: [] };
  }

  // Verify every present file, collect damaged blocks, and load intact blocks
  // as GF16 words (present blocks move to the right-hand side of the system).
  const perFile = [];
  const damaged = []; // { file, slice, blockIndex }
  const presentWords = new Map(); // blockIndex -> Uint16Array
  for (const file of index.files) {
    const blob = files?.get(file.name);
    const sliceCount = Math.ceil(file.size / blockSize);
    let damagedSlices;
    let verify = null;
    if (blob && blob.size >= file.size) {
      verify = await verifyPar2File(index, file, blob, { spark, signal });
      damagedSlices = verify.damagedSlices;
    } else {
      // Missing or truncated (a truncation inside trailing zero bytes can
      // verify clean per slice, so treat short input as fully damaged).
      damagedSlices = Array.from({ length: sliceCount }, (_, i) => i);
    }
    perFile.push({ file, damagedSlices, blob: blob || null, verify });
    const base = fileOffsets.get(file.id);
    for (const slice of damagedSlices) damaged.push({ file, slice, blockIndex: base + slice });
    if (blob) {
      const damagedSet = new Set(damagedSlices);
      for (let s = 0; s < sliceCount; s++) {
        if (damagedSet.has(s)) continue;
        signal?.throwIfAborted();
        const start = s * blockSize;
        const end = Math.min(start + blockSize, file.size, blob.size);
        const bytes = new Uint8Array(await blob.slice(start, end).arrayBuffer());
        let padded = bytes;
        if (bytes.length !== blockSize) {
          padded = new Uint8Array(blockSize);
          padded.set(bytes);
        }
        presentWords.set(base + s, wordsOf(padded));
      }
    }
  }
  if (!damaged.length) {
    return {
      canRepair: true,
      repaired: 0,
      files: perFile.map((entry) => ({ name: entry.file.name, ok: entry.verify ? entry.verify.ok : false, repaired: false })),
    };
  }
  if (damaged.length > limits.maxDamagedBlocks) {
    return { canRepair: false, reason: `Too many damaged blocks (${damaged.length} > ${limits.maxDamagedBlocks}).`, files: [] };
  }

  // Deduplicate recovery exponents so repeated packets cannot select the
  // same equation twice.
  const seenExponents = new Set();
  const recovery = [...index.recoverySlices]
    .sort((a, b) => a.exponent - b.exponent)
    .filter((slice) => (seenExponents.has(slice.exponent) ? false : (seenExponents.add(slice.exponent), true)));
  if (recovery.length < damaged.length) {
    return {
      canRepair: false,
      reason: `Insufficient recovery slices: ${recovery.length} available, ${damaged.length} damaged blocks.`,
      files: [],
    };
  }
  const used = recovery.slice(0, damaged.length);
  let recoveryBytes = 0;
  for (const slice of used) recoveryBytes += slice.length;
  if (recoveryBytes > limits.maxRecoveryBytes) {
    return { canRepair: false, reason: "Recovery data exceeds the 256 MiB budget.", files: [] };
  }

  // Load recovery payloads (padded blockSize each) as GF16 words.
  const recoveryWords = [];
  for (const slice of used) {
    signal?.throwIfAborted();
    const blob = volumes[slice.volume];
    if (!blob) throw new Error("PAR2 volume Blob missing for a recovery slice.");
    const payload = new Uint8Array(await blob.slice(slice.offset, slice.offset + slice.length).arrayBuffer());
    if (payload.length !== blockSize) throw new Error("Recovery slice has unexpected length.");
    recoveryWords.push(wordsOf(payload));
  }

  // Build the d x d coefficient matrix M[a][b] = recoveryCoefficient(blockIndex_b, exponent_a),
  // invert it, move present blocks to the right-hand side, then reconstruct
  // each damaged block word by word.
  const d = damaged.length;
  const matrix = new Uint16Array(d * d);
  for (let a = 0; a < d; a++) {
    for (let b = 0; b < d; b++) {
      matrix[a * d + b] = recoveryCoefficient(damaged[b].blockIndex, used[a].exponent);
    }
  }
  const inverse = invertMatrix16(matrix, d);
  if (!inverse) {
    return { canRepair: false, reason: "Recovery matrix is singular; these slices cannot be combined.", files: [] };
  }

  // r'_a = r_a XOR sum over present blocks i of coeff(i, e_a) * s_i
  const adjusted = used.map((slice, a) => recoveryWords[a].slice());
  for (const [blockIndex, words] of presentWords) {
    signal?.throwIfAborted();
    for (let a = 0; a < d; a++) {
      const coeff = recoveryCoefficient(blockIndex, used[a].exponent);
      if (coeff === 0) continue;
      const target = adjusted[a];
      for (let w = 0; w < wordsPerBlock; w++) target[w] ^= gf16Mul(coeff, words[w]);
    }
  }

  const repairedBlocks = new Map(); // blockIndex -> Uint8Array (padded)
  for (let b = 0; b < d; b++) {
    signal?.throwIfAborted();
    const out = new Uint16Array(wordsPerBlock);
    for (let a = 0; a < d; a++) {
      const coeff = inverse[b * d + a];
      if (coeff === 0) continue;
      const rec = adjusted[a];
      for (let w = 0; w < wordsPerBlock; w++) out[w] ^= gf16Mul(coeff, rec[w]);
    }
    repairedBlocks.set(damaged[b].blockIndex, bytesOfWords(out));
  }

  // Reassemble repaired files and re-verify them fully against the index.
  const results = [];
  const filesById = new Map(perFile.map((entry) => [entry.file.id, entry]));
  for (const entry of perFile) {
    if (!entry.damagedSlices.length) {
      results.push({ name: entry.file.name, ok: true, repaired: false, damagedSlices: [], repairedSlices: [] });
      continue;
    }
    signal?.throwIfAborted();
    const base = fileOffsets.get(entry.file.id);
    const sliceCount = Math.ceil(entry.file.size / blockSize);
    const parts = [];
    for (let s = 0; s < sliceCount; s++) {
      const blockIndex = base + s;
      if (repairedBlocks.has(blockIndex)) {
        const padded = repairedBlocks.get(blockIndex);
        const start = s * blockSize;
        const end = Math.min(start + blockSize, entry.file.size);
        parts.push(padded.subarray(0, end - start));
      } else if (entry.blob) {
        const start = s * blockSize;
        const end = Math.min(start + blockSize, entry.file.size);
        parts.push(new Uint8Array(await entry.blob.slice(start, end).arrayBuffer()));
      } else {
        parts.push(new Uint8Array(blockSize));
      }
    }
    const repairedBlob = new Blob(parts, { type: entry.blob?.type });
    const verify = await verifyPar2File(index, entry.file, repairedBlob, { spark, signal });
    results.push({
      name: entry.file.name,
      ok: verify.ok,
      repaired: true,
      blob: verify.ok ? repairedBlob : null,
      damagedSlices: entry.damagedSlices,
      repairedSlices: verify.ok ? entry.damagedSlices : [],
      fullHashOk: verify.fullHashOk,
    });
  }

  const allOk = results.every((result) => result.ok);
  return {
    canRepair: true,
    repaired: results.filter((result) => result.repaired && result.ok).length,
    allOk,
    files: results,
  };
}
