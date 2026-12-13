// PAR2 v2.0 index reader (read-only). Walks packet headers of the main .par2
// and any .volNN+MM.par2 volumes without loading recovery payloads, and
// collects FileDesc/IFSC metadata plus recovery-slice locations for verify.
const PAR2_MAGIC = [0x50, 0x41, 0x52, 0x32, 0x00, 0x50, 0x4b, 0x54]; // "PAR2\0PKT"
const PAR2_HEADER_BYTES = 64;
const PAR2_TYPE_OFFSET = 48;
const PAR2_MAX_NAME_BYTES = 4096;
const KNOWN_TYPES = new Set([
  "PAR 2.0\0Main",
  "PAR 2.0\0FileDesc",
  "PAR 2.0\0IFSC",
  "PAR 2.0\0FVIF",
  "PAR 2.0\0RecvSlic",
  "PAR 2.0\0Creator",
]);

export const PAR2_LIMITS = Object.freeze({
  maxVolumeBytes: 512 * 1024 * 1024,
  maxPackets: 100_000,
  maxFiles: 2000,
  maxSourceBlocks: 32_768, // PAR2 v2 permits at most 32,768 source blocks per set
  maxNameBytes: PAR2_MAX_NAME_BYTES,
});

const textDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function invalidPar2(reason) {
  throw new Error(`PAR2 index unavailable: ${reason}`);
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

function u64(view, offset) {
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) invalidPar2("64-bit field exceeds safe integer range");
  return Number(value);
}

async function readHeader(blob, offset, signal) {
  if (offset + PAR2_HEADER_BYTES > blob.size) return null;
  const header = new Uint8Array(await blob.slice(offset, offset + PAR2_HEADER_BYTES).arrayBuffer());
  signal?.throwIfAborted();
  for (let i = 0; i < PAR2_MAGIC.length; i++) {
    if (header[i] !== PAR2_MAGIC[i]) invalidPar2("bad packet magic");
  }
  const length = u64(new DataView(header.buffer), 8);
  if (length < PAR2_HEADER_BYTES || offset + length > blob.size) invalidPar2("packet length out of bounds");
  const type = textDecoder.decode(header.subarray(PAR2_TYPE_OFFSET, PAR2_TYPE_OFFSET + 16)).replace(/\0+$/u, "");
  if (!KNOWN_TYPES.has(type)) invalidPar2(`unknown packet type "${type}"`);
  return { header, length, type, recoverySetId: hex(header.subarray(32, 48)) };
}

/**
 * @param {Blob[]} volumes main .par2 first, then .volNN+MM.par2 files
 */
export async function readPar2Index(volumes, { limits = PAR2_LIMITS, signal } = {}) {
  if (!Array.isArray(volumes) || !volumes.length) throw new TypeError("Expected PAR2 volume Blobs.");
  let recoverySetId = null;
  let blockSize = 0;
  let declaredFiles = 0;
  const mainFileIds = []; // recovery/source-block order comes from Main
  const files = new Map(); // file id hex -> entry
  const recoverySlices = [];
  let packets = 0;
  let headerReads = 0;

  for (const [volumeIndex, blob] of volumes.entries()) {
    if (!(blob instanceof Blob) || !Number.isSafeInteger(blob.size)) throw new TypeError("Expected a local PAR2 Blob.");
    if (blob.size > limits.maxVolumeBytes) invalidPar2("volume exceeds the 512 MiB header-walk limit");
    let offset = 0;
    while (offset < blob.size) {
      if (++packets > limits.maxPackets) invalidPar2("packet limit exceeded");
      const packet = await readHeader(blob, offset, signal);
      if (!packet) invalidPar2("truncated packet header");
      headerReads++;
      if (offset + PAR2_HEADER_BYTES > blob.size) invalidPar2("truncated packet header");
      if (recoverySetId === null) recoverySetId = packet.recoverySetId;
      else if (packet.recoverySetId !== recoverySetId) invalidPar2("recovery set ID mismatch across volumes");

      const bodyLength = packet.length - PAR2_HEADER_BYTES;
      const body = packet.type === "PAR 2.0\0RecvSlic"
        ? null
        : new Uint8Array(await blob.slice(offset + PAR2_HEADER_BYTES, offset + packet.length).arrayBuffer());
      if (body) {
        signal?.throwIfAborted();
        const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
        if (packet.type === "PAR 2.0\0Main") {
          if (bodyLength < 28) invalidPar2("short Main packet");
          const mainBlockSize = u64(view, 0);
          const mainFiles = view.getUint32(8, true);
          if (mainBlockSize <= 0 || mainBlockSize > 2 ** 32) invalidPar2("invalid block size");
          if (blockSize === 0) {
            blockSize = mainBlockSize;
            declaredFiles = mainFiles;
            if (bodyLength >= 12 + mainFiles * 16) {
              for (let i = 0; i < mainFiles; i++) mainFileIds.push(hex(body.subarray(12 + i * 16, 12 + (i + 1) * 16)));
            }
          } else if (blockSize !== mainBlockSize || declaredFiles !== mainFiles) {
            invalidPar2("conflicting Main packet across volumes");
          }
        } else if (packet.type === "PAR 2.0\0FileDesc") {
          if (bodyLength < 56) invalidPar2("short FileDesc packet");
          const id = hex(body.subarray(0, 16));
          const size = u64(view, 48);
          const nameBytes = body.subarray(56);
          if (nameBytes.length > limits.maxNameBytes) invalidPar2("file name too long");
          let name;
          try {
            name = textDecoder.decode(nameBytes).replace(/\0+$/u, "");
          } catch {
            invalidPar2("file name is not valid UTF-8");
          }
          if (!name || name.includes("\0")) invalidPar2("invalid file name");
          const entry = {
            id, name, size,
            md5: hex(body.subarray(16, 32)),
            md5FirstSlice: hex(body.subarray(32, 48)),
            slices: null,
          };
          const existing = files.get(id);
          if (existing) {
            // Volumes repeat Main/FileDesc/IFSC packets; they must agree.
            if (existing.name !== name || existing.size !== size || existing.md5 !== entry.md5) {
              invalidPar2("conflicting duplicate file description");
            }
          } else {
            if (files.size >= limits.maxFiles) invalidPar2("file limit exceeded");
            files.set(id, entry);
          }
        } else if (packet.type === "PAR 2.0\0IFSC" || packet.type === "PAR 2.0\0FVIF") {
          if (bodyLength < 16) invalidPar2("short checksum packet");
          const id = hex(body.subarray(0, 16));
          const file = files.get(id);
          if (!file) invalidPar2("checksum packet for unknown file");
          const entriesBytes = bodyLength - 16;
          if (entriesBytes % 20 !== 0) invalidPar2("misaligned slice checksum entries");
          const slices = [];
          for (let i = 0; i < entriesBytes / 20; i++) {
            const entry = body.subarray(16 + i * 20, 16 + (i + 1) * 20);
            slices.push({
              md5: hex(entry.subarray(0, 16)),
              crc32: new DataView(entry.buffer, entry.byteOffset + 16).getUint32(0, true),
            });
          }
          if (packet.type === "PAR 2.0\0IFSC") {
            if (!file.slices) {
              file.slices = slices;
            } else if (slices.length !== file.slices.length
              || slices.some((slice, i) => slice.md5 !== file.slices[i].md5 || slice.crc32 !== file.slices[i].crc32)) {
              invalidPar2("conflicting duplicate slice checksums");
            }
          }
        }
        // Creator and FVIF bodies are not needed for verify.
      } else {
        // Recovery slice: exponent u32, then payload (not read here).
        if (bodyLength < 4) invalidPar2("short recovery slice packet");
        const exponentBytes = new Uint8Array(await blob.slice(offset + PAR2_HEADER_BYTES, offset + PAR2_HEADER_BYTES + 4).arrayBuffer());
        signal?.throwIfAborted();
        recoverySlices.push({
          volume: volumeIndex,
          offset: offset + PAR2_HEADER_BYTES + 4,
          length: bodyLength - 4,
          exponent: new DataView(exponentBytes.buffer).getUint32(0, true),
        });
      }
      offset += packet.length;
    }
  }

  if (!packets) invalidPar2("no packets found");
  if (!blockSize) invalidPar2("missing Main packet");
  if (declaredFiles !== files.size) invalidPar2("file count mismatch");
  let orderedFiles = [...files.values()];
  if (mainFileIds.length) {
    if (mainFileIds.length !== files.size) invalidPar2("Main file list mismatch");
    orderedFiles = mainFileIds.map((id) => {
      const file = files.get(id);
      if (!file) invalidPar2("Main references unknown file ID");
      return file;
    });
  }
  let sourceBlocks = 0;
  for (const file of orderedFiles) {
    const expected = Math.ceil(file.size / blockSize);
    if (file.slices && file.slices.length !== expected) invalidPar2(`slice count mismatch for ${file.name}`);
    sourceBlocks += expected;
    if (sourceBlocks > limits.maxSourceBlocks) invalidPar2("source block limit exceeded (32,768)");
  }
  if (recoverySlices.length > limits.maxSourceBlocks) invalidPar2("recovery slice limit exceeded");

  return {
    recoverySetId,
    blockSize,
    files: orderedFiles,
    recoverySlices,
    packets,
    headerReads,
  };
}
