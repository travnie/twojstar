const IMAGE_METADATA_FORMATS = new Set(["jpeg", "tiff", "png", "heic", "heif", "avif"]);
const MEDIA_METADATA_FORMATS = new Set(["mp3", "opus", "vorbis", "flac", "wav", "aiff", "wavpack", "ogg", "m4a", "mp4", "mov", "webm", "matroska"]);
const MAX_METADATA_IMAGE_BYTES = 48 * 1024 * 1024;

export function metadataKind(signature) {
  if (IMAGE_METADATA_FORMATS.has(signature)) return "image";
  if (MEDIA_METADATA_FORMATS.has(signature)) return "media";
  return "";
}

export async function inspectEmbeddedMetadata(file, kind, signal) {
  if (signal?.aborted) throw signal.reason;
  if (kind === "image" && file.size > MAX_METADATA_IMAGE_BYTES) {
    throw new Error("Image metadata inspection supports up to 48 MiB.");
  }
  const portableSource = globalThis.__docbenchMetadataWorkers?.[kind];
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
      timer = setTimeout(() => reject(new Error("Metadata inspection timed out.")), 10_000);
      worker.onmessage = ({ data }) => {
        if (data?.ok) resolve(data.result);
        else reject(new Error(data?.error || "Could not read embedded metadata."));
      };
      worker.onerror = () => reject(new Error("Metadata reader is unavailable."));
      worker.onmessageerror = () => reject(new Error("Could not read the metadata result."));
      worker.postMessage({ file, kind });
    });
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
    worker?.terminate();
    if (workerUrl) URL.revokeObjectURL(workerUrl);
  }
}
