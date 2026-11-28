// Local-only SHA-256 hashing and exact-duplicate grouping in bounded chunks. No uploads.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (value, bits) => (value >>> bits) | (value << (32 - bits));

export function createSha256() {
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const block = new Uint8Array(64);
  const words = new Uint32Array(64);
  let buffered = 0;
  let totalBytes = 0;
  let finalized = null;

  function compress() {
    const view = new DataView(block.buffer);
    for (let index = 0; index < 16; index += 1) words[index] = view.getUint32(index * 4);
    for (let index = 16; index < 64; index += 1) {
      const previous15 = words[index - 15];
      const previous2 = words[index - 2];
      const s0 = rotr(previous15, 7) ^ rotr(previous15, 18) ^ (previous15 >>> 3);
      const s1 = rotr(previous2, 17) ^ rotr(previous2, 19) ^ (previous2 >>> 10);
      words[index] = (words[index - 16] + s0 + words[index - 7] + s1) >>> 0;
    }
    let a = state[0];
    let b = state[1];
    let c = state[2];
    let d = state[3];
    let e = state[4];
    let f = state[5];
    let g = state[6];
    let h = state[7];
    for (let index = 0; index < 64; index += 1) {
      const bigS1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = (h + bigS1 + choose + K[index] + words[index]) >>> 0;
      const bigS0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (bigS0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
    state[4] = (state[4] + e) >>> 0;
    state[5] = (state[5] + f) >>> 0;
    state[6] = (state[6] + g) >>> 0;
    state[7] = (state[7] + h) >>> 0;
  }

  function update(input) {
    if (finalized) throw new Error("SHA-256 hasher is already finalized.");
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    totalBytes += bytes.length;
    let offset = 0;
    while (offset < bytes.length) {
      const take = Math.min(64 - buffered, bytes.length - offset);
      block.set(bytes.subarray(offset, offset + take), buffered);
      buffered += take;
      offset += take;
      if (buffered === 64) {
        compress();
        buffered = 0;
      }
    }
  }

  function digest() {
    if (finalized) return finalized;
    // High 32 bits of the bit count; bitwise shifts would truncate large byte counts.
    const bitHigh = Math.floor(totalBytes / 0x20000000);
    const bitLow = ((totalBytes % 0x20000000) * 8) >>> 0;
    block[buffered] = 0x80;
    buffered += 1;
    if (buffered > 56) {
      block.fill(0, buffered, 64);
      compress();
      buffered = 0;
    }
    block.fill(0, buffered, 56);
    const view = new DataView(block.buffer);
    view.setUint32(56, bitHigh);
    view.setUint32(60, bitLow);
    compress();
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let index = 0; index < 8; index += 1) outView.setUint32(index * 4, state[index]);
    finalized = out;
    return out;
  }

  return { update, digest };
}

export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const SHA256_CHUNK_BYTES = 4 * 1024 * 1024;

function yieldHashWork() {
  return globalThis.scheduler?.yield?.() ?? new Promise((resolve) => setTimeout(resolve, 0));
}

export async function sha256File(file, { signal, chunkBytes = SHA256_CHUNK_BYTES, onProgress } = {}) {
  if (!file || typeof file.slice !== "function" || !Number.isSafeInteger(file.size) || file.size < 0) {
    throw new TypeError("Expected a File or Blob with slice() and a non-negative integer size.");
  }
  const size = file.size;
  const chunk = Math.max(1, Math.min(Math.floor(chunkBytes) || SHA256_CHUNK_BYTES, Math.max(size, 1)));
  signal?.throwIfAborted();
  const subtle = globalThis.crypto?.subtle;
  if (size > 0 && size <= SHA256_CHUNK_BYTES && size <= chunk && subtle) {
    const bytes = await file.slice(0, size).arrayBuffer();
    signal?.throwIfAborted();
    const digest = await subtle.digest("SHA-256", bytes);
    signal?.throwIfAborted();
    onProgress?.(size, size);
    signal?.throwIfAborted();
    return toHex(new Uint8Array(digest));
  }

  const hasher = createSha256();
  for (let offset = 0; offset < size; offset += chunk) {
    signal?.throwIfAborted();
    const end = Math.min(size, offset + chunk);
    const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
    signal?.throwIfAborted();
    // Keep synchronous compression bursts short, including in portable builds.
    const workBytes = 256 * 1024;
    for (let position = 0; position < bytes.length; position += workBytes) {
      signal?.throwIfAborted();
      hasher.update(bytes.subarray(position, position + workBytes));
      if (position + workBytes < bytes.length) await yieldHashWork();
    }
    signal?.throwIfAborted();
    onProgress?.(end, size);
    if (end < size) await yieldHashWork();
  }
  signal?.throwIfAborted();
  return toHex(hasher.digest());
}

export async function findDuplicateGroups(items, { signal, chunkBytes, onProgress } = {}) {
  signal?.throwIfAborted();
  const list = Array.from(items || []);
  for (const item of list) {
    if (!item || typeof item !== "object" || !item.file) {
      throw new TypeError("Expected entries with an id and a file Blob.");
    }
  }
  const bySize = new Map();
  for (const item of list) {
    const size = Number(item.size);
    if (!Number.isSafeInteger(size) || size < 0 || size !== item.file.size) {
      throw new TypeError("Expected entry size to match its File or Blob.");
    }
    const bucket = bySize.get(size);
    if (bucket) bucket.push(item);
    else bySize.set(size, [item]);
  }
  const candidates = [...bySize.values()].filter((bucket) => bucket.length > 1);
  const total = candidates.reduce((sum, bucket) => sum + bucket.length, 0);
  const groups = [];
  let hashed = 0;
  let hashedBytes = 0;
  let index = 0;
  for (const bucket of candidates) {
    const byHash = new Map();
    for (const item of bucket) {
      signal?.throwIfAborted();
      index += 1;
      const hash = await sha256File(item.file, {
        signal,
        chunkBytes,
        onProgress: (done, size) => onProgress?.(index, total, done, size),
      });
      hashed += 1;
      hashedBytes += Number(item.size);
      const members = byHash.get(hash);
      if (members) members.push(item);
      else byHash.set(hash, [item]);
    }
    for (const [hash, members] of byHash) {
      if (members.length > 1) {
        groups.push({
          hash,
          size: Number(bucket[0].size),
          members: members.map((member) => ({
            id: member.id, name: member.name, path: member.path, size: Number(member.size),
          })),
        });
      }
    }
  }
  groups.sort((a, b) => b.members.length - a.members.length
    || b.size - a.size || a.hash.localeCompare(b.hash));
  return { groups, scanned: list.length, hashed, hashedBytes };
}
