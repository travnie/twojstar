import { decodeQoi, qoiDisplayPixels } from "./qoi-decode.mjs";

globalThis.addEventListener("message", (event) => {
  if (event.origin !== "") return;
  const input = event.data;
  try {
    const decoded = decodeQoi(new Uint8Array(input));
    const pixels = qoiDisplayPixels(decoded);
    globalThis.postMessage({ width: decoded.width, height: decoded.height, pixels }, [pixels.buffer]);
  } catch {
    globalThis.postMessage({ error: true });
  }
});
