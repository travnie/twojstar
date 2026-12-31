const IMAGE_METADATA_FORMATS = new Set(["jpeg", "tiff", "png", "heic", "heif", "avif"]);
const MEDIA_METADATA_FORMATS = new Set(["mp3", "aac", "opus", "vorbis", "flac", "wav", "aiff", "wavpack", "ogg", "m4a", "mp4", "mov", "webm", "matroska"]);
const MAX_METADATA_IMAGE_BYTES = 48 * 1024 * 1024;

export function metadataKind(signature) {
  if (IMAGE_METADATA_FORMATS.has(signature)) return "image";
  if (MEDIA_METADATA_FORMATS.has(signature)) return "media";
  return "";
}

export async function inspectEmbeddedMetadata(file, kind, signal, options, onProgress) {
  if (signal?.aborted) throw signal.reason;
  if (kind === "image" && file.size > MAX_METADATA_IMAGE_BYTES) {
    throw new Error("Image metadata inspection supports up to 48 MiB.");
  }
  const audioSignal = kind === "audio-signal";
  const extended = audioSignal && ["window", "full"].includes(options?.mode);
  const portableSource = globalThis.__docbenchMetadataWorkers?.[audioSignal ? "media" : kind];
  const workerUrl = portableSource
    ? URL.createObjectURL(new Blob([portableSource], { type: "text/javascript" }))
    : "";
  let worker;
  let timer;
  let abort;
  try {
    worker = workerUrl ? new Worker(workerUrl) : new Worker("/file-metadata-worker.mjs", { type: "module" });
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => reject(new Error(audioSignal ? "Audio signal analysis timed out." : "Metadata inspection timed out.")), extended ? 60_000 : 10_000);
      worker.onmessage = ({ data }) => {
        if (data?.progress) {
          if (!signal?.aborted) onProgress?.(data.progress);
          return;
        }
        if (data?.ok) resolve(data.result);
        else reject(new Error(data?.error || (audioSignal ? "Could not analyze audio signal." : "Could not read embedded metadata.")));
      };
      worker.onerror = () => reject(new Error(audioSignal ? "Audio decoder is unavailable." : "Metadata reader is unavailable."));
      worker.onmessageerror = () => reject(new Error("Could not read the inspection result."));
      worker.postMessage({ file, kind, options });
    });
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
    worker?.terminate();
    if (workerUrl) URL.revokeObjectURL(workerUrl);
  }
}

export async function inspectAudioSignalFile(file, signal, options, onProgress) {
  return inspectEmbeddedMetadata(file, "audio-signal", signal, options, onProgress);
}
