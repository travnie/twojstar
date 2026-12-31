import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectHeader, inspectLocalFile, signatureFormat, FILE_SIGNATURE_READ_LIMIT } from "../public/file-signatures.mjs";

const bytes = (...parts) => Uint8Array.from(parts.flat());
const fromText = (value) => new TextEncoder().encode(value);
const withAt = (length, offset, value) => {
  const buffer = new Uint8Array(length);
  buffer.set(value, offset);
  return buffer;
};

const oggPacket = (payload) => {
  const header = new Uint8Array(28 + payload.length);
  header.set(fromText("OggS"));
  header[26] = 1;
  header[27] = payload.length;
  header.set(payload, 28);
  return header;
};
const ebmlDocType = (name) => {
  const payload = fromText(name);
  return bytes(0x1a, 0x45, 0xdf, 0xa3, 0x80 | (3 + payload.length),
    0x42, 0x82, 0x80 | payload.length, ...payload);
};

for (const [label, head, format] of [
  ["ZIP", bytes(0x50, 0x4b, 3, 4), "zip"],
  ["empty ZIP", bytes(0x50, 0x4b, 5, 6), "zip"],
  ["7z", bytes(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c), "sevenz"],
  ["RAR4", bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 7, 0), "rar"],
  ["RAR5", bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 7, 1, 0), "rar"],
  ["TAR", withAt(266, 257, fromText("ustar")), "tar"],
  ["gzip", bytes(0x1f, 0x8b, 8), "gzip"],
  ["bzip2", fromText("BZh9"), "bzip2"],
  ["xz", bytes(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0), "xz"],
  ["zstd", bytes(0x28, 0xb5, 0x2f, 0xfd), "zstd"],
  ["PNG", bytes(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), "png"],
  ["JPEG", bytes(0xff, 0xd8, 0xff), "jpeg"],
  ["GIF", fromText("GIF89a"), "gif"],
  ["WebP", fromText("RIFF0000WEBP"), "webp"],
  ["raw JXL", bytes(0xff, 0x0a), "jxl"],
  ["container JXL", bytes(0, 0, 0, 12, 0x4a, 0x58, 0x4c, 0x20, 13, 10, 0x87, 10), "jxl"],
  ["AVIF", fromText("\0\0\0\u0018ftypavif\0\0\0\0avif"), "avif"],
  ["HEIC", fromText("\0\0\0\u0018ftypmif1\0\0\0\0heic"), "heic"],
  ["QOI", fromText("qoif"), "qoi"],
  ["TIFF", bytes(0x49, 0x49, 0x2a, 0), "tiff"],
  ["Ogg Opus", oggPacket(fromText("OpusHead")), "opus"],
  ["Ogg Vorbis", oggPacket(bytes(1, ...fromText("vorbis"))), "vorbis"],
  ["plain Ogg", fromText(`OggS${"\0".repeat(30)}`), "ogg"],
  ["FLAC", fromText("fLaC"), "flac"],
  ["MP3 with ID3", bytes(...fromText("ID3"), 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0), "mp3"],
  ["MP3 frame", bytes(0xff, 0xfb, 0x90, 0x00), "mp3"],
  ["WAV", fromText("RIFF0000WAVE"), "wav"],
  ["AIFF", fromText("FORM0000AIFF"), "aiff"],
  ["WavPack", fromText("wvpk"), "wavpack"],
  ["M4A", fromText("\0\0\0\u0018ftypM4A \0\0\0\0isom"), "m4a"],
  ["MP4", fromText("\0\0\0\u0018ftypisom\0\0\0\0mp42"), "mp4"],
  ["WebM", ebmlDocType("webm"), "webm"],
  ["PDF", fromText("%PDF-1.7"), "pdf"],
  ["SVG", fromText('<?xml version="1.0"?><svg width="2">'), "svg"],
]) {
  test(`signature: ${label}`, () => assert.equal(signatureFormat(head), format));
}

test("actual bytes win over a deceptive extension", () => {
  const item = inspectHeader(bytes(0x50, 0x4b, 3, 4), { name: "photo.jpg", type: "image/jpeg" });
  assert.equal(item.format, "zip");
  assert.equal(item.evidence, "signature");
  assert.equal(item.mismatch, true);
  assert.equal(item.declaredMime, "image/jpeg");
});

test("DOCX reports its ZIP container without a false mismatch", () => {
  const item = inspectHeader(bytes(0x50, 0x4b, 3, 4), { name: "report.docx" });
  assert.equal(item.format, "zip");
  assert.equal(item.mismatch, false);
});

test("Object prototype names are not treated as file format hints", () => {
  for (const name of ["constructor", "notes.constructor", "__proto__", "toString"]) {
    const item = inspectHeader(new Uint8Array(), { name });
    assert.equal(item.format, null, name);
    assert.equal(item.evidence, "unknown", name);
  }
});

test("ftyp-compatible brands never leak into following boxes", () => {
  const ftyp = fromText("\0\0\0\u0014ftypisom\0\0\0\0mp42");
  const freeBox = fromText("\0\0\0\u000cfreeavif");
  const combined = new Uint8Array(ftyp.length + freeBox.length);
  combined.set(ftyp);
  combined.set(freeBox, ftyp.length);
  assert.equal(signatureFormat(combined), "mp4");
});

test("an unknown signature is never invented from raw text", () => {
  const item = inspectHeader(fromText("just content"), { name: "file" });
  assert.equal(item.format, null);
  assert.equal(item.evidence, "unknown");
});

test("file suffix remains a low-confidence hint", () => {
  const item = inspectHeader(new Uint8Array(), { name: "photo.jxl" });
  assert.equal(item.format, "jxl");
  assert.equal(item.evidence, "extension");
});

test("a bare EBML header is reported as a WebM container", () => {
  const item = inspectHeader(bytes(0x1a, 0x45, 0xdf, 0xa3), { name: "talk.webm" });
  assert.equal(item.format, "ebml");
  assert.equal(item.family, "media");
});

test("recognized MIME conflicts are independent of filename extensions", () => {
  const png = bytes(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10);
  assert.equal(inspectHeader(png, { name: "picture.png", type: "image/jpeg" }).mismatch, true);
  assert.equal(inspectHeader(png, { name: "picture.jpg", type: "image/png" }).mismatch, true);
  assert.equal(inspectHeader(png, { name: "picture.png", type: "application/octet-stream" }).mismatch, false);
});

test("Ogg/Opus and MP4/M4A compatible containers do not conflict", () => {
  const opus = oggPacket(fromText("OpusHead"));
  assert.equal(inspectHeader(opus, { name: "voice.ogg", type: "audio/ogg" }).mismatch, false);
  const mp4 = fromText("\0\0\0\u0018ftypisom\0\0\0\0mp42");
  assert.equal(inspectHeader(mp4, { name: "voice.m4a", type: "audio/mp4" }).mismatch, false);
});

test("dotless filenames do not become extension hints", () => {
  for (const name of ["pdf", "mp3", ".jxl"]) {
    assert.equal(inspectHeader(new Uint8Array(), { name }).format, null, name);
  }
});

test("generic HEIF and QuickTime brands are not mislabeled MP4", () => {
  const heif = fromText("\0\0\0\u0018ftypmif1\0\0\0\0mif1");
  const quickTime = fromText("\0\0\0\u0018ftypqt  \0\0\0\0qt  ");
  const unknown = fromText("\0\0\0\u0018ftypzzzz\0\0\0\0zzzz");
  assert.equal(signatureFormat(heif), "heif");
  assert.equal(signatureFormat(quickTime), "mov");
  assert.equal(signatureFormat(unknown), "isobmff");
});

test("free-format MP3 frames remain detectable", () => {
  assert.equal(signatureFormat(bytes(0xff, 0xfb, 0x00, 0x00)), "mp3");
});

test("BMP detection needs a plausible DIB header, not just BM", () => {
  const bitmap = new Uint8Array(54);
  bitmap.set(fromText("BM"), 0);
  bitmap.set(bytes(40, 0, 0, 0), 14);
  assert.equal(signatureFormat(bitmap), "bmp");
  assert.equal(signatureFormat(fromText("BM is also a text prefix")), null);
});

test("EBML DocType distinguishes Matroska from WebM", () => {
  assert.equal(signatureFormat(ebmlDocType("matroska")), "matroska");
  assert.equal(signatureFormat(ebmlDocType("webm")), "webm");
  assert.equal(signatureFormat(bytes(0x1a, 0x45, 0xdf, 0xa3)), "ebml");
});

test("Ogg codec signatures must begin at the first packet", () => {
  assert.equal(signatureFormat(oggPacket(fromText("comment OpusHead"))), "ogg");
  assert.equal(signatureFormat(oggPacket(fromText("OpusHead"))), "opus");
  assert.equal(signatureFormat(oggPacket(bytes(1, ...fromText("vorbis")))), "vorbis");
});

test("ADTS AAC signature and extension routing, not MPEG Layer III", () => {
  const adts = bytes(255, 241, 0x50, 0x80, 2, 0x1f, 0xfc);
  assert.equal(signatureFormat(adts), "aac");
  assert.equal(signatureFormat(bytes(...fromText("ID3"), 4, 0, 0, 0, 0, 0, 0, ...adts)), "aac");
  assert.equal(signatureFormat(adts.subarray(0, 4)), null);
  const bad = adts.slice();
  bad[2] |= 0x3c;
  assert.equal(signatureFormat(bad), null);
});

test("ID3 metadata does not itself prove an MP3 codec", () => {
  assert.equal(signatureFormat(bytes(...fromText("ID3"), 4, 0, 0, 0, 0, 0, 0)), null);
});

test("UTF-16 SVG BOMs are inspected without depending on an extension", () => {
  const source = "<svg xmlns='http://www.w3.org/2000/svg'></svg>";
  for (const encoding of ["utf-16le", "utf-16be"]) {
    const bom = encoding === "utf-16le" ? bytes(0xff, 0xfe) : bytes(0xfe, 0xff);
    const encoded = new Uint8Array(source.length * 2 + 2);
    encoded.set(bom);
    for (let index = 0; index < source.length; index += 1) {
      const code = source.charCodeAt(index);
      encoded[2 + index * 2] = encoding === "utf-16le" ? code & 0xff : code >>> 8;
      encoded[3 + index * 2] = encoding === "utf-16le" ? code >>> 8 : code & 0xff;
    }
    assert.equal(signatureFormat(encoded), "svg");
  }
});

test("recognized files skip the volume-descriptor read", async () => {
  const requests = [];
  const file = {
    name: "recording.opus",
    type: "audio/ogg",
    size: 2 ** 33,
    lastModified: 1234,
    slice(start, end) {
      requests.push([start, end]);
      return new Blob([start === 0 ? oggPacket(fromText("OpusHead")) : new Uint8Array(end - start)]);
    },
  };
  const result = await inspectLocalFile(file);
  assert.deepEqual(requests, [[0, 4096]]);
  assert.equal(result.format, "opus");
  assert.equal(result.size, 2 ** 33);
  assert.equal(result.lastModified, 1234);
});

test("unrecognized heads still read capped descriptor prefixes", async () => {
  const requests = [];
  const file = {
    name: "unknown.bin",
    type: "",
    size: 2 ** 33,
    lastModified: 0,
    slice(start, end) {
      requests.push([start, end]);
      return new Blob([new Uint8Array(end - start)]);
    },
  };
  const result = await inspectLocalFile(file);
  assert.equal(FILE_SIGNATURE_READ_LIMIT, 4096 + 8 * 2048);
  assert.deepEqual(requests, [[0, 4096], [0x8000, 0x8000 + 8 * 2048]]);
  assert.equal(result.format, null);
});

test("small files skip the volume-descriptor read", async () => {
  const requests = [];
  const file = {
    name: "note.txt",
    type: "text/plain",
    size: 100,
    slice(start, end) {
      requests.push([start, end]);
      return new Blob([fromText("hello")]);
    },
  };
  const result = await inspectLocalFile(file);
  assert.deepEqual(requests, [[0, 4096]]);
  assert.equal(result.bytesInspected, 5);
});

const descriptorWindow = (entries) => {
  // Entries are [absoluteSector, id]; the window starts at sector 16.
  const window = new Uint8Array(8 * 2048);
  for (const [sector, id] of entries) {
    window.set(fromText(id), (sector - 16) * 2048 + 1);
  }
  return window;
};

test("ISO 9660 and UDF are detected from volume descriptors past the head", () => {
  const head = new Uint8Array(4096);
  assert.equal(signatureFormat(head, descriptorWindow([[16, "CD001"]])), "iso");
  assert.equal(signatureFormat(head, descriptorWindow([[16, "BEA01"], [17, "NSR03"], [18, "TEA01"]])), "udf");
  // Bridge discs carry both; UDF wins.
  assert.equal(signatureFormat(head, descriptorWindow([[16, "CD001"], [17, "BEA01"]])), "udf");
  assert.equal(signatureFormat(head, descriptorWindow([[16, "NOPE"]])), null);
  assert.equal(signatureFormat(head), null);
});

test("disk image head signatures", () => {
  assert.equal(signatureFormat(bytes(0x51, 0x46, 0x49, 0xfb)), "qcow2");
  assert.equal(signatureFormat(fromText("vhdxfile")), "vhdx");
  assert.equal(signatureFormat(withAt(0x44, 0x40, bytes(0x7f, 0x10, 0xda, 0xbe))), "vdi");
  assert.equal(signatureFormat(fromText("<<< Oracle VM VirtualBox Disk Image >>>")), "vdi");
  // Plain text that merely starts with a similar marker is not a VDI.
  assert.equal(signatureFormat(fromText("<<< Output >>>\nplain text")), null);
  assert.equal(inspectHeader(fromText("<<< Output >>>"), { name: "output.txt" }).format, "txt");
});

test("disk image extension hints and bridge compatibility", () => {
  for (const [name, format] of [
    ["disc.iso", "iso"], ["disk.img", "img"], ["volume.udf", "udf"],
    ["vm.qcow2", "qcow2"], ["vm.qcow", "qcow2"], ["vm.vdi", "vdi"],
    ["vm.vhd", "vhd"], ["vm.vhdx", "vhdx"],
  ]) {
    const item = inspectHeader(new Uint8Array(16), { name });
    assert.equal(item.format, format, name);
    assert.equal(item.evidence, "extension", name);
    assert.equal(item.family, "disk", name);
  }
  const bridge = inspectHeader(new Uint8Array(16), { name: "video.iso" }, descriptorWindow([[16, "BEA01"]]));
  assert.equal(bridge.format, "udf");
  assert.equal(bridge.mismatch, false);
  const isoNamed = inspectHeader(new Uint8Array(16), { name: "disc.iso" }, descriptorWindow([[16, "CD001"]]));
  assert.equal(isoNamed.format, "iso");
  assert.equal(isoNamed.mismatch, false);
  // A generic .img hint is compatible with the concrete filesystem inside.
  const rawImg = inspectHeader(new Uint8Array(16), { name: "disc.img" }, descriptorWindow([[16, "CD001"]]));
  assert.equal(rawImg.format, "iso");
  assert.equal(rawImg.mismatch, false);
  const rawUdf = inspectHeader(new Uint8Array(16), { name: "disc.img" }, descriptorWindow([[16, "BEA01"]]));
  assert.equal(rawUdf.format, "udf");
  assert.equal(rawUdf.mismatch, false);
  const mimeIso = inspectHeader(new Uint8Array(16), { name: "disc.bin", type: "application/x-iso9660-image" });
  assert.equal(mimeIso.mimeHint, "iso");
});
