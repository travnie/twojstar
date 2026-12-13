// PAR2 v2 parity generation (encoder side), CLI-compatible with
// par2cmdline-turbo: base .par2 (Main + FileDesc* + IFSC*) plus
// .volNN+MM.par2 volumes (RecvSlic* + repeated index packets).
// Packet MD5 covers bytes 32..end of the packet (recovery set ID + type + body).
import { gf16Mul, recoveryCoefficient } from "./gf16.mjs";
import { updateCrc } from "./zip-extract.mjs";

export const PAR2_CREATE_LIMITS = Object.freeze({
  maxFiles: 2000,
  maxSourceBlocks: 32768,
  maxRecoverySlices: 32768,
  maxRecoveryBytes: 256 * 1024 * 1024,
  maxTotalSourceBytes: 512 * 1024 * 1024,
  minBlockBytes: 16,
  maxBlockBytes: 16 * 1024 * 1024,
  chunkBytes: 64 * 1024,
});

const MAGIC = [0x50, 0x41, 0x52, 0x32, 0x00, 0x50, 0x4b, 0x54]; // "PAR2\0PKT"
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

function typeField(type) {
  const bytes = new Uint8Array(16);
  bytes.set(textEncoder.encode(type));
  return bytes;
}

function pad4(length) {
  return (length + 3) & ~3;
}

function toBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function safePar2Name(name) {
  if (typeof name !== "string" || !name || name.length > 4096) return false;
  if (name.includes("\0") || name.startsWith("/") || /^[A-Za-z]:/u.test(name)) return false;
  if (/(?:^|\/)\.{1,2}(?:\/|$)/u.test(name) || name.includes("//") || /[\\\u0000-\u001f\u007f]/u.test(name)) return false;
  return true;
}

function packet(type, recoverySetId, body, spark) {
  const padded = pad4(body.length);
  const pkt = new Uint8Array(64 + padded);
  pkt.set(MAGIC, 0);
  new DataView(pkt.buffer).setBigUint64(8, BigInt(pkt.length), true);
  pkt.set(recoverySetId, 32);
  pkt.set(typeField(type), 48);
  pkt.set(body, 64);
  const digest = spark.ArrayBuffer.hash(toBuffer(pkt.subarray(32)));
  pkt.set(hexToBytes(digest), 16);
  return pkt;
}

function hexToBytes(hex) {
  return Uint8Array.from(hex.match(/../gu).map((pair) => Number.parseInt(pair, 16)));
}

// PAR2 file ID: MD5(md5-16k raw || file size u64 LE || UTF-8 name), as in
// par2cmdline's DescriptionPacket::ComputeFileId.
function deriveFileId(md5First16kHex, size, name, spark) {
  const md = new spark.ArrayBuffer();
  md.append(toBuffer(hexToBytes(md5First16kHex)));
  const sizeBytes = new Uint8Array(8);
  new DataView(sizeBytes.buffer).setBigUint64(0, BigInt(size), true);
  md.append(sizeBytes.buffer);
  md.append(textEncoder.encode(name).buffer);
  return hexToBytes(md.end());
}

async function sliceHashes(blob, sliceCount, blockSize, spark) {
  const slices = [];
  for (let i = 0; i < sliceCount; i++) {
    const start = i * blockSize;
    const end = Math.min(start + blockSize, blob.size);
    const bytes = new Uint8Array(await blob.slice(start, end).arrayBuffer());
    let hashed = bytes;
    if (bytes.length !== blockSize) {
      hashed = new Uint8Array(blockSize);
      hashed.set(bytes);
    }
    const crc = (updateCrc(0xffffffff, hashed) ^ 0xffffffff) >>> 0;
    slices.push({ md5: spark.ArrayBuffer.hash(toBuffer(hashed)), crc32: crc, padded: hashed });
  }
  return slices;
}

async function fullMd5(blob, spark, limits) {
  const md5 = new spark.ArrayBuffer();
  for (let offset = 0; offset < blob.size; offset += limits.chunkBytes) {
    md5.append(toBuffer(new Uint8Array(await blob.slice(offset, Math.min(offset + limits.chunkBytes, blob.size)).arrayBuffer())));
  }
  return md5.end();
}

async function md5Prefix(blob, bytes, spark) {
  return spark.ArrayBuffer.hash(toBuffer(new Uint8Array(await blob.slice(0, Math.min(bytes, blob.size)).arrayBuffer())));
}

/**
 * @param files Array<{ name: string, blob: Blob }>
 * @returns {Promise<{ base: Blob, baseName: string, volumes: Array<{ name: string, blob: Blob }>, report: object }>}
 */
export async function createPar2(files, {
  blockSize = 16 * 1024,
  redundancy = 0.10,
  baseName = "par2",
  volumeSlices = 0, // 0 = all recovery slices in one volume
  spark,
  signal,
  onProgress,
  limits = PAR2_CREATE_LIMITS,
} = {}) {
  if (!spark?.ArrayBuffer?.hash) throw new TypeError("spark-md5 (SparkMD5.ArrayBuffer) is required.");
  if (!Array.isArray(files) || !files.length) throw new TypeError("Expected a non-empty file list.");
  if (files.length > limits.maxFiles) throw new Error(`PAR2 supports up to ${limits.maxFiles} files per set.`);
  if (!Number.isSafeInteger(blockSize) || blockSize < limits.minBlockBytes
    || blockSize > limits.maxBlockBytes || blockSize % 4 !== 0) {
    throw new Error("PAR2 block size must be a multiple of 4 between 16 B and 16 MiB.");
  }
  if (!(redundancy >= 0 && redundancy <= 1)) throw new Error("Redundancy must be between 0 and 1.");
  let totalBytes = 0;
  for (const file of files) {
    if (!file?.blob || !(file.blob instanceof Blob) || !Number.isSafeInteger(file.blob.size)) {
      throw new TypeError("Each PAR2 input needs a local Blob.");
    }
    if (!safePar2Name(file.name)) throw new Error(`Unsafe PAR2 file name: ${file?.name}`);
    totalBytes += file.blob.size;
  }
  if (totalBytes > limits.maxTotalSourceBytes) throw new Error("PAR2 source data exceeds the 512 MiB budget.");

  const recoverySetId = crypto.getRandomValues(new Uint8Array(16));
  // Check the source-block budget up front: slice hashing below would
  // otherwise read and retain every slice before the limit is applied.
  let plannedBlocks = 0;
  for (const file of files) plannedBlocks += Math.ceil(file.blob.size / blockSize);
  if (plannedBlocks > limits.maxSourceBlocks) {
    throw new Error(`PAR2 v2 supports at most ${limits.maxSourceBlocks} source blocks per set.`);
  }

  const entries = [];
  let blockOffset = 0;
  for (const [fileIndex, file] of files.entries()) {
    // Empty files have zero slices per the PAR2 v2 spec (ceil(0 / blockSize)).
    const sliceCount = Math.ceil(file.blob.size / blockSize);
    const slices = await sliceHashes(file.blob, sliceCount, blockSize, spark);
    const md5First16k = await md5Prefix(file.blob, 16384, spark);
    const entry = {
      name: file.name,
      blob: file.blob,
      size: file.blob.size,
      id: deriveFileId(md5First16k, file.blob.size, file.name, spark),
      md5: await fullMd5(file.blob, spark, limits),
      md5First16k,
      slices,
      blockOffset,
    };
    blockOffset += sliceCount;
    entries.push(entry);
    onProgress?.({ phase: "hash", done: fileIndex + 1, total: files.length });
  }
  const sourceBlocks = blockOffset;
  let recoveryCount = redundancy > 0 ? Math.max(1, Math.ceil(sourceBlocks * redundancy)) : 0;
  if (recoveryCount > limits.maxRecoverySlices) recoveryCount = limits.maxRecoverySlices;
  const recoveryBytes = recoveryCount * blockSize;
  if (recoveryBytes > limits.maxRecoveryBytes) {
    throw new Error("PAR2 recovery data exceeds the 256 MiB budget.");
  }

  // Recovery slices: r_e[w] = XOR over source blocks i of coeff(i, e) * s_i[w]
  const wordsPerBlock = blockSize >> 1;
  const recovery = Array.from({ length: recoveryCount }, () => new Uint16Array(wordsPerBlock));
  let globalBlock = 0;
  for (const entry of entries) {
    for (const slice of entry.slices) {
      signal?.throwIfAborted();
      const words = new Uint16Array(wordsPerBlock);
      const view = new DataView(slice.padded.buffer);
      for (let w = 0; w < wordsPerBlock; w++) words[w] = view.getUint16(w * 2, true);
      slice.padded = null; // release the padded copy; IFSC only needs md5/crc32
      for (let e = 0; e < recoveryCount; e++) {
        const coeff = recoveryCoefficient(globalBlock, e);
        if (coeff === 0) continue;
        const acc = recovery[e];
        for (let w = 0; w < wordsPerBlock; w++) acc[w] ^= gf16Mul(coeff, words[w]);
      }
      globalBlock++;
      onProgress?.({ phase: "recovery", done: globalBlock, total: sourceBlocks });
    }
  }

  // Assemble packets.
  onProgress?.({ phase: "packets", done: 0, total: 1 });
  const mainBody = new Uint8Array(12 + entries.length * 16);
  const mainView = new DataView(mainBody.buffer);
  mainView.setBigUint64(0, BigInt(blockSize), true);
  mainView.setUint32(8, entries.length, true);
  entries.forEach((entry, i) => mainBody.set(entry.id, 12 + i * 16));
  const indexPackets = [packet("PAR 2.0\0Main", recoverySetId, mainBody, spark)];
  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    const body = new Uint8Array(56 + pad4(nameBytes.length));
    const view = new DataView(body.buffer);
    body.set(entry.id, 0);
    body.set(hexToBytes(entry.md5), 16);
    body.set(hexToBytes(entry.md5First16k), 32);
    view.setBigUint64(48, BigInt(entry.size), true);
    body.set(nameBytes, 56);
    indexPackets.push(packet("PAR 2.0\0FileDesc", recoverySetId, body, spark));
    const ifsc = new Uint8Array(16 + entry.slices.length * 20);
    const ifscView = new DataView(ifsc.buffer);
    ifsc.set(entry.id, 0);
    entry.slices.forEach((slice, i) => {
      ifsc.set(hexToBytes(slice.md5), 16 + i * 20);
      ifscView.setUint32(16 + i * 20 + 16, slice.crc32, true);
    });
    indexPackets.push(packet("PAR 2.0\0IFSC", recoverySetId, ifsc, spark));
  }

  const volumes = [];
  const perVolume = volumeSlices > 0 ? Math.min(volumeSlices, recoveryCount || 1) : (recoveryCount || 1);
  for (let start = 0; start < recoveryCount; start += perVolume) {
    signal?.throwIfAborted();
    const count = Math.min(perVolume, recoveryCount - start);
    const parts = [];
    for (let i = 0; i < count; i++) {
      const exponent = start + i;
      const words = recovery[exponent];
      const payload = new Uint8Array(blockSize);
      const view = new DataView(payload.buffer);
      for (let w = 0; w < wordsPerBlock; w++) view.setUint16(w * 2, words[w], true);
      const body = new Uint8Array(4 + blockSize);
      new DataView(body.buffer).setUint32(0, exponent, true);
      body.set(payload, 4);
      parts.push(packet("PAR 2.0\0RecvSlic", recoverySetId, body, spark));
      recovery[exponent] = null; // release each recovery row once emitted
    }
    parts.push(...indexPackets);
    const name = `${baseName}.vol${start}+${count}.par2`;
    volumes.push({ name, blob: new Blob(parts) });
  }

  const base = new Blob([...indexPackets]);
  return {
    base,
    baseName: `${baseName}.par2`,
    volumes,
    report: {
      blockSize,
      sourceBlocks,
      recoverySlices: recoveryCount,
      recoveryBytes,
      files: entries.map((entry) => ({ name: entry.name, size: entry.size, slices: entry.slices.length, md5: entry.md5 })),
    },
  };
}
