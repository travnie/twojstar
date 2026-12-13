// PAR2 verify: per-slice CRC32 + MD5-16k and full-file MD5 against the index.
// The spark-md5 global (SparkMD5, UMD) is injected so the browser can pass the
// vendored global and tests can pass the npm module.
import { updateCrc } from "./zip-extract.mjs";

export const PAR2_VERIFY_LIMITS = Object.freeze({
  maxFileBytes: 512 * 1024 * 1024,
  chunkBytes: 64 * 1024,
});

function toBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

export async function verifyPar2File(index, file, blob, { spark, signal, limits = PAR2_VERIFY_LIMITS } = {}) {
  if (!spark?.ArrayBuffer?.hash) {
    throw new TypeError("spark-md5 (SparkMD5.ArrayBuffer) is required.");
  }
  if (!(blob instanceof Blob) || !Number.isSafeInteger(blob.size)) throw new TypeError("Expected a local file Blob.");
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new TypeError("Invalid PAR2 file entry.");
  if (file.size > limits.maxFileBytes) throw new Error("PAR2 verify supports files up to 512 MiB.");
  const blockSize = index.blockSize;
  if (!Number.isSafeInteger(blockSize) || blockSize <= 0 || blockSize > limits.maxFileBytes) {
    throw new Error("PAR2 block size exceeds the verify limit.");
  }
  const expectedSlices = Math.ceil(file.size / blockSize);
  const complete = blob.size >= file.size;
  const damagedSlices = [];
  let checkedBytes = 0;

  for (let i = 0; i < expectedSlices; i++) {
    signal?.throwIfAborted();
    const start = i * blockSize;
    const end = Math.min(start + blockSize, file.size, blob.size);
    if (end <= start) {
      damagedSlices.push(i);
      continue;
    }
    const bytes = new Uint8Array(await blob.slice(start, end).arrayBuffer());
    checkedBytes += bytes.length;
    // PAR2 hashes every slice zero-padded to the full block size.
    let hashed = bytes;
    if (bytes.length !== blockSize) {
      hashed = new Uint8Array(blockSize);
      hashed.set(bytes);
    }
    const crc = (updateCrc(0xffffffff, hashed) ^ 0xffffffff) >>> 0;
    const digest = spark.ArrayBuffer.hash(toBuffer(hashed));
    const expected = file.slices?.[i];
    if (!expected || expected.md5 !== digest || expected.crc32 !== crc) damagedSlices.push(i);
  }

  let fullHashOk = false;
  if (complete) {
    const full = new spark.ArrayBuffer();
    for (let offset = 0; offset < file.size; offset += limits.chunkBytes) {
      signal?.throwIfAborted();
      const end = Math.min(offset + limits.chunkBytes, file.size);
      full.append(toBuffer(new Uint8Array(await blob.slice(offset, end).arrayBuffer())));
    }
    fullHashOk = full.end() === file.md5;
  }

  return {
    name: file.name,
    size: file.size,
    expectedSlices,
    damagedSlices,
    fullHashOk,
    complete,
    checkedBytes,
    ok: complete && damagedSlices.length === 0 && fullHashOk,
  };
}
