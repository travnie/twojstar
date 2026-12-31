// Bounded, read-only file signature inspection. No uploads or full-file reads.
const HEAD_LIMIT = 4096;
// ISO 9660 / UDF volume descriptors live at sector 16 (byte 32769), past the
// head window; inspect a bounded run of sectors there when the file is large
// enough. 8 sectors covers the primary descriptor plus UDF recognition
// sequences and bridge-disc layouts.
const DESCRIPTOR_OFFSET = 0x8000;
const DESCRIPTOR_SECTOR_SIZE = 2048;
const DESCRIPTOR_SECTORS = 8;
const DESCRIPTOR_LIMIT = DESCRIPTOR_SECTORS * DESCRIPTOR_SECTOR_SIZE;

const formats = Object.freeze({
  zip: ["archive", "ZIP"], sevenz: ["archive", "7z"], rar: ["archive", "RAR"],
  tar: ["archive", "TAR"], gzip: ["archive", "gzip"], bzip2: ["archive", "bzip2"],
  xz: ["archive", "XZ"], zstd: ["archive", "Zstandard"],
  jpeg: ["image", "JPEG"], png: ["image", "PNG"], gif: ["image", "GIF"],
  webp: ["image", "WebP"], avif: ["image", "AVIF"], heic: ["image", "HEIC"],
  heif: ["image", "HEIF"],
  jxl: ["image", "JPEG XL"], qoi: ["image", "QOI"], bmp: ["image", "BMP"],
  tiff: ["image", "TIFF"], ico: ["image", "ICO"], svg: ["image", "SVG"],
  opus: ["audio", "Opus"], vorbis: ["audio", "Vorbis"],
  flac: ["audio", "FLAC"], mp3: ["audio", "MP3"], aac: ["audio", "AAC (ADTS)"], wav: ["audio", "WAV"],
  aiff: ["audio", "AIFF"], wavpack: ["audio", "WavPack"], m4a: ["media", "M4A/MP4"],
  ogg: ["media", "Ogg"], webm: ["media", "WebM"], matroska: ["media", "Matroska"],
  ebml: ["media", "EBML"], mp4: ["media", "MP4"],
  mov: ["media", "QuickTime"], isobmff: ["media", "ISO-BMFF"],
  pdf: ["document", "PDF"], docx: ["document", "DOCX"],
  txt: ["document", "Text"], json: ["document", "JSON"],
  iso: ["disk", "ISO 9660"], udf: ["disk", "UDF"], img: ["disk", "Disk image"],
  qcow2: ["disk", "QCOW2"], vdi: ["disk", "VDI"],
  vhd: ["disk", "VHD"], vhdx: ["disk", "VHDX"],
});

const extensionHints = Object.freeze({
  zip: "zip", cbz: "zip", jar: "zip", apk: "zip", epub: "zip",
  "7z": "sevenz", rar: "rar", tar: "tar", tgz: "gzip", gz: "gzip",
  bz2: "bzip2", tbz2: "bzip2", xz: "xz", txz: "xz", zst: "zstd",
  zstd: "zstd", jpeg: "jpeg", jpg: "jpeg", jpe: "jpeg",
  png: "png", apng: "png", gif: "gif", webp: "webp", avif: "avif",
  heic: "heic", heif: "heif", jxl: "jxl", qoi: "qoi",
  bmp: "bmp", tif: "tiff", tiff: "tiff", ico: "ico", svg: "svg",
  opus: "opus", oga: "ogg", ogg: "ogg", flac: "flac",
  mp3: "mp3", aac: "aac", adts: "aac", wav: "wav", wave: "wav", aif: "aiff", aiff: "aiff", wv: "wavpack",
  m4a: "m4a", m4b: "m4a", mp4: "mp4", mov: "mov", webm: "webm",
  mkv: "matroska", mka: "matroska", mk3d: "matroska",
  pdf: "pdf", docx: "docx", txt: "txt", json: "json",
  iso: "iso", img: "img", udf: "udf",
  qcow2: "qcow2", qcow: "qcow2", vdi: "vdi", vhd: "vhd", vhdx: "vhdx",
});

function starts(bytes, values, offset = 0) {
  return offset + values.length <= bytes.length
    && values.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes, start, length) {
  if (start + length > bytes.length) return "";
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function oggFormat(bytes) {
  if (bytes.length < 28 || bytes[4] !== 0) return "ogg";
  const segmentCount = bytes[26];
  const packetOffset = 27 + segmentCount;
  if (!segmentCount || packetOffset > bytes.length) return "ogg";
  if (ascii(bytes, packetOffset, 8) === "OpusHead") return "opus";
  if (starts(bytes, [1, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73], packetOffset)) return "vorbis";
  return "ogg";
}

function ebmlSize(bytes, offset) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let mask = 0x80;
  let length = 1;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > bytes.length) return null;
  let value = first & (mask - 1);
  for (let index = 1; index < length; index += 1) value = value * 256 + bytes[offset + index];
  return Number.isSafeInteger(value) ? { value, length } : null;
}

function ebmlFormat(bytes) {
  const root = ebmlSize(bytes, 4);
  if (!root) return "ebml";
  let cursor = 4 + root.length;
  const end = Math.min(bytes.length, cursor + root.value, 512);
  while (cursor < end) {
    const first = bytes[cursor];
    const idLength = first & 0x80 ? 1 : first & 0x40 ? 2 : first & 0x20 ? 3 : first & 0x10 ? 4 : 0;
    if (!idLength || cursor + idLength > end) break;
    const isDocType = idLength === 2 && starts(bytes, [0x42, 0x82], cursor);
    const size = ebmlSize(bytes, cursor + idLength);
    if (!size) break;
    const valueOffset = cursor + idLength + size.length;
    if (valueOffset + size.value > end) break;
    if (isDocType) {
      const type = ascii(bytes, valueOffset, size.value);
      if (type === "webm") return "webm";
      if (type === "matroska") return "matroska";
      return "ebml";
    }
    cursor = valueOffset + size.value;
  }
  return "ebml";
}

function id3AudioFrame(bytes) {
  if (bytes.length < 10) return null;
  const sizes = [...bytes.subarray(6, 10)];
  if (sizes.some((part) => part & 0x80)) return null;
  const payloadSize = sizes.reduce((size, part) => size * 128 + part, 0);
  const footerSize = bytes[3] === 4 && bytes[5] & 0x10 ? 10 : 0;
  const frameOffset = 10 + payloadSize + footerSize;
  const frame = bytes.subarray(frameOffset);
  return mp3Frame(frame) ? "mp3" : adtsFrame(frame) ? "aac" : null;
}

function mp3Frame(bytes) {
  if (bytes.length < 4) return false;
  const layer = (bytes[1] >>> 1) & 3;
  const bitrateIndex = (bytes[2] >>> 4) & 15;
  const sampleRateIndex = (bytes[2] >>> 2) & 3;
  return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
    && (bytes[1] & 0x18) !== 0x08 && layer !== 0
    && bitrateIndex !== 15 && sampleRateIndex !== 3;
}

function adtsFrame(bytes) {
  if (bytes.length < 7 || bytes[0] !== 255 || (bytes[1] & 0xf6) !== 0xf0 || ((bytes[2] >> 2) & 15) > 12) return false;
  const length = ((bytes[3] & 3) << 11) | (bytes[4] << 3) | (bytes[5] >> 5);
  const minHeader = 7 + (bytes[1] & 1 ? 0 : 2 * ((bytes[6] & 3) + 1));
  return length > minHeader;
}

export function signatureFormat(input, descriptors = null) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (starts(bytes, [0x50, 0x4b, 3, 4]) || starts(bytes, [0x50, 0x4b, 5, 6])
    || starts(bytes, [0x50, 0x4b, 6, 6]) || starts(bytes, [0x50, 0x4b, 7, 8])) return "zip";
  if (starts(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "sevenz";
  if (starts(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 7, 0])) return "rar";
  if (starts(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 7, 1, 0])) return "rar";
  if (ascii(bytes, 257, 5) === "ustar") return "tar";
  if (starts(bytes, [0x1f, 0x8b, 8])) return "gzip";
  if (ascii(bytes, 0, 3) === "BZh" && bytes[3] >= 0x31 && bytes[3] <= 0x39) return "bzip2";
  if (starts(bytes, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0])) return "xz";
  if (starts(bytes, [0x28, 0xb5, 0x2f, 0xfd])) return "zstd";
  if (starts(bytes, [0x51, 0x46, 0x49, 0xfb])) return "qcow2";
  if (ascii(bytes, 0, 8) === "vhdxfile") return "vhdx";
  // VDI: u32 signature 0xBEDA107F at 0x40, or the full file-info marker at 0.
  const vdiMarker = "<<< Oracle VM VirtualBox Disk Image >>>";
  if (starts(bytes, [0x7f, 0x10, 0xda, 0xbe], 0x40)
    || ascii(bytes, 0, vdiMarker.length) === vdiMarker) return "vdi";
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])) return "png";
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (starts(bytes, [0xff, 0x0a])) return "jxl";
  if (starts(bytes, [0, 0, 0, 12, 0x4a, 0x58, 0x4c, 0x20, 13, 10, 0x87, 10])) return "jxl";
  if (ascii(bytes, 0, 4) === "qoif") return "qoi";
  if (ascii(bytes, 0, 2) === "BM" && bytes.length >= 18) {
    const dibSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(14, true);
    if ([12, 40, 52, 56, 64, 108, 124].includes(dibSize)) return "bmp";
  }
  if (starts(bytes, [0x49, 0x49, 0x2a, 0]) || starts(bytes, [0x4d, 0x4d, 0, 0x2a])
    || starts(bytes, [0x49, 0x49, 0x2b, 0]) || starts(bytes, [0x4d, 0x4d, 0, 0x2b])) return "tiff";
  if (starts(bytes, [0, 0, 1, 0])) return "ico";
  if (bytes.length >= 16 && ascii(bytes, 4, 4) === "ftyp") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const declaredSize = view.getUint32(0, false);
    let brandOffset = 8;
    let boxSize = declaredSize;
    if (declaredSize === 1) {
      if (bytes.length < 24) return "mp4";
      const extendedSize = view.getBigUint64(8, false);
      if (extendedSize > BigInt(Number.MAX_SAFE_INTEGER)) return "mp4";
      boxSize = Number(extendedSize);
      brandOffset = 16;
    }
    if (boxSize !== 0 && boxSize < brandOffset + 8) return "mp4";
    const boxEnd = Math.min(bytes.length, boxSize || bytes.length, 512);
    const brands = [];
    for (let index = brandOffset; index + 4 <= boxEnd; index += 4) {
      if (index !== brandOffset + 4) brands.push(ascii(bytes, index, 4));
    }
    if (brands.some((brand) => brand === "avif" || brand === "avis")) return "avif";
    if (brands.some((brand) => ["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(brand))) return "heic";
    if (brands.some((brand) => ["mif1", "msf1", "hevm", "hevs"].includes(brand))) return "heif";
    if (brands.some((brand) => brand === "M4A " || brand === "M4B ")) return "m4a";
    if (brands.includes("qt  ")) return "mov";
    if (brands.some((brand) => ["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "dash", "M4V "].includes(brand))) return "mp4";
    return "isobmff";
  }
  if (ascii(bytes, 0, 4) === "OggS") return oggFormat(bytes);
  if (ascii(bytes, 0, 4) === "fLaC") return "flac";
  if (ascii(bytes, 0, 4) === "wvpk") return "wavpack";
  if (ascii(bytes, 0, 3) === "ID3") return id3AudioFrame(bytes);
  if (mp3Frame(bytes)) return "mp3";
  if (adtsFrame(bytes)) return "aac";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return "wav";
  if (ascii(bytes, 0, 4) === "FORM" && ["AIFF", "AIFC"].includes(ascii(bytes, 8, 4))) return "aiff";
  if (starts(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return ebmlFormat(bytes);
  if (ascii(bytes, 0, 5) === "%PDF-") return "pdf";
  const encoding = starts(bytes, [0xfe, 0xff]) ? "utf-16be"
    : starts(bytes, [0xff, 0xfe]) ? "utf-16le" : "utf-8";
  const text = new TextDecoder(encoding).decode(bytes.subarray(0, 512)).replace(/^\uFEFF/u, "").trimStart();
  if (/^(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/iu.test(text)) return "svg";
  if (descriptors) {
    // Volume descriptors at 2048-byte sector boundaries; UDF recognition
    // sequences win over ISO 9660 on bridge discs that carry both.
    let iso = false;
    for (let offset = 0; offset + 8 <= descriptors.length; offset += DESCRIPTOR_SECTOR_SIZE) {
      const id = ascii(descriptors, offset + 1, 5);
      if (id === "CD001") iso = true;
      if (id === "BEA01" || id === "NSR02" || id === "NSR03" || id === "TEA01") return "udf";
    }
    if (iso) return "iso";
  }
  return null;
}

function filenameHint(filename) {
  const name = String(filename || "").replaceAll("\\", "/").split("/").at(-1).toLowerCase();
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : "";
  return Object.hasOwn(extensionHints, extension) ? extensionHints[extension] : null;
}

const mimeHints = Object.freeze({
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/x-7z-compressed": "sevenz",
  "application/vnd.rar": "rar",
  "application/x-rar-compressed": "rar",
  "image/jpeg": "jpeg", "image/png": "png", "image/gif": "gif",
  "image/webp": "webp", "image/avif": "avif", "image/heic": "heic",
  "image/heif": "heif", "image/jxl": "jxl", "image/svg+xml": "svg",
  "audio/mpeg": "mp3", "audio/aac": "aac", "audio/aacp": "aac", "audio/flac": "flac", "audio/x-flac": "flac",
  "audio/aiff": "aiff", "audio/x-aiff": "aiff", "audio/wavpack": "wavpack", "audio/x-wavpack": "wavpack",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg",
  "application/ogg": "ogg", "audio/opus": "opus", "audio/webm": "webm",
  "video/webm": "webm", "video/x-matroska": "matroska",
  "audio/x-matroska": "matroska", "video/mp4": "mp4", "audio/mp4": "m4a",
  "application/x-iso9660-image": "iso",
});

function compatibleFormat(signature, hint) {
  if (!signature || !hint || signature === hint) return true;
  if (signature === "zip" && hint === "docx") return true;
  if (["opus", "vorbis"].includes(signature) && hint === "ogg") return true;
  if (signature === "ogg" && ["opus", "vorbis"].includes(hint)) return true;
  if (["mp4", "m4a"].includes(signature) && ["mp4", "m4a"].includes(hint)) return true;
  if (["heic", "heif"].includes(signature) && ["heic", "heif"].includes(hint)) return true;
  if (signature === "isobmff" && ["mp4", "m4a", "mov", "heic", "heif", "avif"].includes(hint)) return true;
  if (signature === "ebml" && ["webm", "matroska"].includes(hint)) return true;
  if (signature === "udf" && hint === "iso") return true;
  if (signature === "iso" && hint === "udf") return true;
  // A raw .img can carry any filesystem; a concrete ISO/UDF signature inside
  // it is compatible with the generic disk-image hint.
  if (["iso", "udf"].includes(signature) && hint === "img") return true;
  return false;
}

export function inspectHeader(input, { name = "", type = "" } = {}, descriptors = null) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const signature = signatureFormat(bytes, descriptors);
  const hint = filenameHint(name);
  const selected = signature || hint || null;
  const declaredMime = String(type || "");
  const normalizedMime = declaredMime.split(";", 1)[0].trim().toLowerCase();
  const mimeHint = Object.hasOwn(mimeHints, normalizedMime) ? mimeHints[normalizedMime] : null;
  return {
    format: selected,
    family: selected ? formats[selected][0] : "unknown",
    label: selected ? formats[selected][1] : "Unknown",
    evidence: signature ? "signature" : hint ? "extension" : "unknown",
    signature,
    extensionHint: hint,
    declaredMime,
    mimeHint,
    mismatch: Boolean(signature && (!compatibleFormat(signature, hint)
      || !compatibleFormat(signature, mimeHint))),
    bytesInspected: bytes.length + (descriptors?.length ?? 0),
  };
}

export async function inspectLocalFile(file) {
  if (!file || typeof file.slice !== "function") {
    throw new TypeError("Expected a File or Blob with slice()");
  }
  const head = new Uint8Array(await file.slice(0, HEAD_LIMIT).arrayBuffer());
  // Volume descriptors live past the head and signatureFormat only consults
  // them when the head recognized nothing, so recognized formats skip the
  // second read entirely.
  const descriptors = file.size > DESCRIPTOR_OFFSET && !signatureFormat(head)
    ? new Uint8Array(await file.slice(DESCRIPTOR_OFFSET, DESCRIPTOR_OFFSET + DESCRIPTOR_LIMIT).arrayBuffer())
    : null;
  return {
    ...inspectHeader(head, { name: file.name, type: file.type }, descriptors),
    name: String(file.name || ""),
    size: Number(file.size),
    lastModified: Number.isFinite(file.lastModified) ? file.lastModified : null,
  };
}

export const FILE_SIGNATURE_READ_LIMIT = HEAD_LIMIT + DESCRIPTOR_LIMIT;
