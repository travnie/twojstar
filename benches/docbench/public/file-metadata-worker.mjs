const MAX_MEDIA_READ_BYTES = 24 * 1024 * 1024;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const MAX_TRACKS = 16;
const COVER_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const ORIENTATIONS = [
  "Normal", "Mirrored horizontally", "180°", "Mirrored vertically",
  "Transposed", "90° clockwise", "Transverse", "90° counterclockwise",
];

function cleanValue(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string") return value.slice(0, 250).replace(/[\u0000-\u001f\u007f]/gu, " ").trim();
  return "";
}

function fields(values) {
  return values.map(([label, value]) => [label, cleanValue(value)]).filter(([, value]) => value !== "");
}

function imageDimension(...values) {
  for (const value of values) {
    const first = Array.isArray(value) || ArrayBuffer.isView(value) ? value[0] : value;
    if (Number.isSafeInteger(first) && first > 0) return first;
  }
  return "";
}

async function pngColorProfile(file) {
  // iCCP and sRGB belong before image data. Read headers and the profile name only.
  const limit = Math.min(file.size, 1024 * 1024);
  const bytes = new Uint8Array(await file.slice(0, limit).arrayBuffer());
  const view = new DataView(bytes.buffer);
  const ascii = new TextDecoder("iso-8859-1");
  for (let offset = 8; offset + 12 <= limit;) {
    const length = view.getUint32(offset);
    const type = ascii.decode(bytes.subarray(offset + 4, offset + 8));
    if (type === "IDAT" || length > file.size - offset - 12) break;
    if (type === "sRGB" && length === 1) return { colorSpace: "sRGB" };
    if (type === "iCCP") {
      const name = bytes.subarray(offset + 8, Math.min(offset + 8 + length, offset + 89));
      const end = name.indexOf(0);
      if (end > 0 && end <= 79 && name[end + 1] === 0 && length > end + 2) {
        return { profile: ascii.decode(name.subarray(0, end)) };
      }
    }
    offset += length + 12;
  }
  return {};
}

async function readImage(file) {
  const { parse } = await import("/vendor/metadata-exifr.mjs");
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = header[0] === 137 && header[1] === 80 && header[2] === 78 && header[3] === 71;
  const data = await parse(file, {
    mergeOutput: false, translateValues: false, icc: !png,
    ifd0: true, ifd1: false, exif: { reviveValues: false }, gps: true, xmp: false, iptc: false, ihdr: png,
  }) || {};
  const { ifd0 = {}, exif = {}, gps = {}, icc = {}, ihdr = {} } = data;
  const orientation = ORIENTATIONS[ifd0.Orientation - 1];
  const color = png ? await pngColorProfile(file) : {
    profile: icc.ProfileDescription || icc.ProfileName || icc.ColorSpace,
    colorSpace: exif.ColorSpace === 1 ? "sRGB" : undefined,
  };
  const latitude = gps.latitude;
  const longitude = gps.longitude;
  const clock = cleanValue(exif.DateTimeOriginal);
  const offset = /^[+-]\d{2}:\d{2}$/u.test(exif.OffsetTimeOriginal) ? exif.OffsetTimeOriginal : "";
  const location = Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
    : "";
  return {
    fields: fields([
      ["Camera", [cleanValue(ifd0.Make), cleanValue(ifd0.Model)].filter(Boolean).join(" ")],
      ["Lens", exif.LensModel],
      ["Captured", clock && [clock, offset].filter(Boolean).join(" ")],
      ["Orientation", orientation],
      ["ICC profile", color.profile],
      ["Color space", color.colorSpace],
      ["Width", imageDimension(exif.ExifImageWidth, ifd0.ImageWidth, ihdr.ImageWidth)],
      ["Height", imageDimension(exif.ExifImageHeight, ifd0.ImageHeight, ihdr.ImageHeight)],
      ["GPS coordinates", location],
    ]),
    location: Boolean(location),
  };
}

async function readMedia(file) {
  const { Input, ALL_FORMATS, CustomSource } = await import("/vendor/metadata-mediabunny.mjs");
  let budget = MAX_MEDIA_READ_BYTES;
  const source = new CustomSource({
    getSize: () => file.size,
    read: async (start, end) => {
      const length = end - start;
      if (length > budget) throw new Error("Media metadata exceeds the 24 MiB read budget.");
      budget -= length;
      return new Uint8Array(await file.slice(start, end).arrayBuffer());
    },
  });
  const input = new Input({ source, formats: ALL_FORMATS });
  try {
    const [container, metadata, tracks] = await Promise.all([
      input.getFormat(), input.getMetadataTags(), input.getTracks(),
    ]);
    const duration = await input.getDurationFromMetadata();
    const trackFields = await Promise.all(tracks.slice(0, MAX_TRACKS).map(async (track) => {
      const language = await track.getLanguageCode();
      const info = [await track.getCodec(), await track.getName(), language === "und" ? "" : language];
      if (track.isVideoTrack()) {
        const width = await track.getDisplayWidth();
        const height = await track.getDisplayHeight();
        const rotation = await track.getRotation();
        if (width && height) info.push(`${width} × ${height}`);
        if (rotation) info.push(`${rotation}°`);
      } else if (track.isAudioTrack()) {
        info.push(`${await track.getNumberOfChannels()} ch`, `${await track.getSampleRate()} Hz`);
      }
      const name = track.type.charAt(0).toUpperCase() + track.type.slice(1);
      return [`${name} ${track.number}`, info.map(cleanValue).filter(Boolean).join(" · ")];
    }));
    const covers = (metadata.images || []).filter(({ data, mimeType }) =>
      data instanceof Uint8Array && data.byteLength <= MAX_COVER_BYTES && COVER_TYPES.has(mimeType));
    const cover = covers.find(({ kind }) => kind === "coverFront") || covers[0];
    return {
      fields: fields([
        ["Container", container.name],
        ["Duration", Number.isFinite(duration) ? `${duration.toFixed(2)} s` : ""],
        ["Title", metadata.title],
        ["Artist", metadata.artist],
        ["Album", metadata.album],
        ["Genre", metadata.genre],
        ["Date", metadata.date],
        ["Tracks", tracks.length],
        ...trackFields,
      ]),
      cover: cover ? new Blob([cover.data], { type: cover.mimeType }) : null,
      truncated: tracks.length > MAX_TRACKS,
    };
  } finally {
    input.dispose();
  }
}

async function handleInspection(worker, data) {
  try {
    const { file, kind } = data ?? {};
    if (!(file instanceof Blob) || (kind !== "image" && kind !== "media")) {
      throw new TypeError("Unsupported metadata request.");
    }
    const result = kind === "image" ? await readImage(file) : await readMedia(file);
    worker.postMessage({ ok: true, result });
  } catch (error) {
    worker.postMessage({ ok: false, error: cleanValue(error?.message) || "Could not read embedded metadata." });
  }
}

// Only accept messages on the dedicated worker port.
if (typeof DedicatedWorkerGlobalScope !== "undefined" && globalThis instanceof DedicatedWorkerGlobalScope) {
  const worker = globalThis;
  worker.addEventListener("message", (event) => {
    if (event.origin !== "" || event.source !== null) return;
    void handleInspection(worker, event.data);
  });
}
