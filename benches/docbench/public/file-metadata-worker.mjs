import { inspectAudioSignal, normalizeSignalScan } from "./audio-signal.mjs";
import { readNativeFlacStreamInfo } from "./framed-audio-integrity.mjs";
import { audioIntegrityFields } from "./audio-integrity.mjs";
import { videoDiagnosticFields } from "./video-diagnostics.mjs";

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

function positive(value, suffix = "") {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? `${value}${suffix}` : "";
}

function position(number, total) {
  return positive(number) && `${number}${positive(total) ? "/" + total : ""}`;
}

function durationField(seconds) {
  return Number.isFinite(seconds) && seconds >= 0 ? `${seconds.toFixed(2)} s` : "";
}

function bitrateField(bits) {
  return Number.isFinite(bits) && bits > 0 ? `${(bits / 1000).toFixed(1)} kb/s` : "";
}

function gainField(gain) {
  return Number.isFinite(gain?.dB) ? `${gain.dB} dB` : "";
}

function pickCover(images) {
  const covers = images.filter(({ data, mimeType }) =>
    data instanceof Uint8Array && data.byteLength <= MAX_COVER_BYTES && COVER_TYPES.has(mimeType));
  const cover = covers.find(({ kind }) => kind === "coverFront") || covers[0];
  return cover ? new Blob([cover.data], { type: cover.mimeType }) : null;
}

function readMediaRange(file, budget = MAX_MEDIA_READ_BYTES) {
  let remaining = budget;
  return (start, end) => {
    const length = end - start;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start < 0 || end < start || end > file.size) throw new Error("Invalid media read range.");
    if (length > remaining || length > MAX_MEDIA_READ_BYTES) throw new Error("Media read budget exceeded.");
    remaining -= length;
    return file.slice(start, end);
  };
}

async function readAudioDetails(file, range, includeCover, duration = false) {
  const { musicMetadataReader } = await import("/vendor/metadata-music.mjs");
  const source = new Blob([file], { type: file.type });
  // parseBlob's random-access tokenizer reads via Blob.slice. Charge every
  // requested range to the SAME budget as Mediabunny, without copying the file.
  Object.defineProperty(source, "slice", { value: range });
  return musicMetadataReader.parseBlob(source, {
    duration,
    skipCovers: !includeCover,
    maxMemoryAllocation: MAX_COVER_BYTES,
    maxMetadataEntries: 256,
  });
}

function audioDetailFields(audio) {
  const { format, common } = audio;
  return fields([
    ["Audio profile", format.codecProfile],
    ["Audio bitrate (reported)", bitrateField(format.bitrate)],
    // Lossy codecs may report a nominal decoded/sample-entry bit depth.
    ["Audio bit depth", format.lossless === true ? positive(format.bitsPerSample, " bit") : ""],
    ["Audio encoding", typeof format.lossless === "boolean" ? (format.lossless ? "Lossless" : "Lossy") : ""],
    ["Tag format", format.tagTypes?.slice(0, 8).join(" · ")],
    ["Composer", common.composers?.slice(0, 4).map(cleanValue).join(" · ")],
    ["ReplayGain track", gainField(common.replayGainTrackGain)],
    ["ReplayGain album", gainField(common.replayGainAlbumGain)],
  ]);
}

async function wavpackChannels(file, range) {
  // WavPack 4/5: first sample group, one or two output channels per block.
  // https://www.wavpack.com/WavPack5FileFormat.pdf (block header, flags).
  // Only report a complete group; omit unsupported or ambiguous layouts.
  let offset = 0;
  let channels = 0;
  let samples;
  for (let block = 0; block < 16 && offset + 32 <= file.size; block++) {
    const header = new DataView(await range(offset, offset + 32).arrayBuffer());
    if (header.getUint32(0) !== 0x7776706b) return undefined; // wvpk
    const blockSize = header.getUint32(4, true) + 8;
    const blockSamples = header.getUint32(20, true);
    const flags = header.getUint32(24, true);
    if (block === 0) samples = blockSamples;
    if (blockSize < 32 || blockSize > file.size - offset || !blockSamples
        || blockSamples !== samples || header.getUint8(10) !== 0
        || header.getUint32(16, true) !== 0
        || Boolean(flags & 0x800) !== (block === 0)) return undefined;
    channels += flags & 0x4 ? 1 : 2;
    if (flags & 0x1000) return channels;
    offset += blockSize;
  }
  return undefined;
}

async function readMedia(file) {
  const range = readMediaRange(file);
  const marker = new TextDecoder("ascii").decode(await range(0, Math.min(file.size, 12)).arrayBuffer());
  let integrity = [];
  try {
    integrity = fields(await audioIntegrityFields(file, marker));
  } catch {
    // Diagnostic failure must not block existing metadata.
  }
  try {
    const result = await readMediaDetails(file, range, marker);
    return { ...result, fields: [...result.fields, ...integrity] };
  } catch (error) {
    if (!integrity.length) throw error;
    return {
      fields: [["Metadata", "Unavailable (parser or read limit)"], ...integrity],
      cover: null,
      truncated: false,
    };
  }
}

async function readMediaDetails(file, range, marker) {
  const aiff = marker.startsWith("FORM") && ["AIFF", "AIFC"].includes(marker.slice(8, 12));
  const wavpack = marker.startsWith("wvpk");
  // These containers have no Mediabunny input parser. Only route confirmed
  // signatures to the additional reader, not arbitrary renamed files.
  if (aiff || wavpack) {
    const wavpackChannelCount = wavpack ? await wavpackChannels(file, range) : undefined;
    const audio = await readAudioDetails(file, range, true);
    const { format, common } = audio;
    // AIFF legacy text chunks have no reliable encoding signal. Do not
    // expose mojibake as verified tags (technical PCM metadata still works).
    const tags = aiff ? {} : common;
    if (!format.hasAudio || !format.codec || !positive(format.sampleRate) || (!wavpack && !positive(format.numberOfChannels))) {
      throw new Error("No supported audio track found.");
    }
    const tracks = format.trackInfo || [];
    return {
      fields: [
        ...fields([
          ["Container", format.container],
          ["Duration", durationField(format.duration)],
          ["Title", tags.title], ["Artist", tags.artist],
          ["Album", tags.album], ["Album artist", tags.albumArtist],
          ["Track number", position(tags.trackNumber, tags.trackTotal)],
          ["Disc number", position(tags.discNumber, tags.discTotal)],
          ["Genre", tags.genres?.slice(0, 4).map(cleanValue).join(" · ")],
          ["Date", tags.date],
          ["AIFF text tags", aiff ? "Omitted (ambiguous encoding)" : ""], ["Tracks", tracks.length || 1],
          ["Audio 1", [wavpack ? "WavPack" : format.codec, positive(wavpack ? wavpackChannelCount : format.numberOfChannels, " ch"), positive(format.sampleRate, " Hz")].filter(Boolean).join(" · ")],
        ]),
        ...audioDetailFields({ format, common: tags }),
      ],
      cover: pickCover((common.picture || []).map(picture => ({
        data: picture.data, mimeType: picture.format, kind: picture.type === "Cover (front)" ? "coverFront" : "",
      }))),
      truncated: tracks.length > MAX_TRACKS,
    };
  }

  const { Input, ALL_FORMATS, CustomSource, EncodedPacketSink } = await import("/vendor/metadata-mediabunny.mjs");
  const source = new CustomSource({
    getSize: () => file.size,
    read: async (start, end) => new Uint8Array(await range(start, end).arrayBuffer()),
  });
  const input = new Input({ source, formats: ALL_FORMATS });
  try {
    const [container, metadata, tracks] = await Promise.all([
      input.getFormat(), input.getMetadataTags(), input.getTracks(),
    ]);
    let duration = await input.getDurationFromMetadata();
    const trackFields = await Promise.all(tracks.slice(0, MAX_TRACKS).map(async (track) => {
      const language = await track.getLanguageCode();
      const codec = await track.getCodec();
      const codecId = await track.getInternalCodecId();
      const codecParameters = await track.getCodecParameterString();
      const info = [codec || cleanValue(codecId), codecParameters !== codec ? codecParameters : "", await track.getName(), language === "und" ? "" : language];
      if (track.isVideoTrack()) {
        const width = await track.getDisplayWidth();
        const height = await track.getDisplayHeight();
        const rotation = await track.getRotation();
        if (width && height) info.push(`${width} × ${height}`);
        if (rotation) info.push(`${rotation}°`);
        const color = await track.getColorSpace();
        info.push([color.primaries, color.transfer, color.matrix,
          typeof color.fullRange === "boolean" ? (color.fullRange ? "full range" : "limited range") : ""]
          .map(cleanValue).filter(Boolean).join(" / "));
      } else if (track.isAudioTrack()) {
        info.push(positive(await track.getNumberOfChannels(), " ch"), positive(await track.getSampleRate(), " Hz"));
      }
      const average = bitrateField(await track.getAverageBitrate());
      const peak = bitrateField(await track.getBitrate());
      if (average) info.push(`avg ${average}`);
      if (peak && peak !== average) info.push(`peak ${peak}`);
      const disposition = await track.getDisposition();
      if (disposition.default) info.push("default");
      if (disposition.forced) info.push("forced");
      const name = track.type.charAt(0).toUpperCase() + track.type.slice(1);
      return [`${name} ${track.number}`, info.map(cleanValue).filter(Boolean).join(" · ")];
    }));
    // Only supplement single-audio-track files: a container-level audio
    // summary must not be attributed to an arbitrary track in mixed media.
    let additional = [];
    if (tracks.length === 1 && tracks[0].isAudioTrack()) {
      try {
        // Ogg duration needs the final granule position; use the bounded tail
        // lookup only when the primary reader did not report a duration.
        const needsOggDuration = marker.startsWith("OggS") && !Number.isFinite(duration);
        const audio = await readAudioDetails(file, range, false, needsOggDuration);
        if (!audio.format.hasAudio) throw new Error("No audio details.");
        if (!Number.isFinite(duration)) duration = audio.format.duration;
        additional = audioDetailFields(audio);
      } catch {
        additional = [["Additional audio details", "Unavailable (parser or read limit)"]];
      }
    }
    const videoDetails = fields(await videoDiagnosticFields(tracks.slice(0, MAX_TRACKS), EncodedPacketSink));
    return {
      fields: [
        ...fields([
          ["Container", container.name],
          ["Duration", durationField(duration)],
          ["Title", metadata.title],
          ["Artist", metadata.artist],
          ["Album", metadata.album],
          ["Album artist", metadata.albumArtist],
          ["Track number", position(metadata.trackNumber, metadata.tracksTotal)],
          ["Disc number", position(metadata.discNumber, metadata.discsTotal)],
          ["BPM", positive(metadata.beatsPerMinute)],
          ["Genre", metadata.genre],
          ["Date", metadata.date],
          ["Tracks", tracks.length],
          ...trackFields,
        ]),
        ...additional,
        ...videoDetails,
      ],
      cover: pickCover(metadata.images || []),
      truncated: tracks.length > MAX_TRACKS,
    };
  } finally {
    input.dispose();
  }
}

async function readSignal(file, options, reportProgress) {
  const scan = normalizeSignalScan(options);
  const extended = scan.mode !== "prefix";
  const deadline = performance.now() + (extended ? 45_000 : 5000);
  const { Input, ALL_FORMATS, CustomSource, AudioSampleSink } = await import("/vendor/metadata-mediabunny.mjs");
  const range = readMediaRange(file, extended ? 256 * 1024 * 1024 : MAX_MEDIA_READ_BYTES);
  let flacCheck;
  if (scan.mode === "full") {
    let streamInfo;
    try {
      const source = { size: file.size, slice: (start, end) => range(start, Math.min(end, file.size)) };
      streamInfo = await readNativeFlacStreamInfo(source, deadline);
    } catch {
      streamInfo = { error: "Cannot read native FLAC STREAMINFO." };
    }
    let spark;
    if (streamInfo && !streamInfo.error) {
      try {
        await import("/vendor/spark-md5.min.js");
        spark = globalThis.SparkMD5;
      } catch { /* Optional checksum must not hide signal diagnostics. */ }
    }
    flacCheck = { streamInfo, spark };
  }
  const input = new Input({
    source: new CustomSource({
      getSize: () => file.size,
      read: async (start, end) => new Uint8Array(await range(start, end).arrayBuffer()),
    }),
    formats: ALL_FORMATS,
  });
  try {
    return await inspectAudioSignal(input, AudioSampleSink, deadline, scan, reportProgress, flacCheck);
  } finally {
    input.dispose();
  }
}

async function handleInspection(worker, data) {
  try {
    const { file, kind, options } = data ?? {};
    if (!(file instanceof Blob) || !["image", "media", "audio-signal"].includes(kind)) {
      throw new TypeError("Unsupported metadata request.");
    }
    const result = kind === "image" ? await readImage(file)
      : kind === "audio-signal" ? await readSignal(file, options, progress => worker.postMessage({ progress })) : await readMedia(file);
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
