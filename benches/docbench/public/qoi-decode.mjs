// QOI 1.0: https://qoiformat.org/qoi-specification.pdf
export const QOI_LIMITS = Object.freeze({
  maxInputBytes: 48 * 1024 * 1024,
  maxPixels: 16 * 1024 * 1024,
  maxSide: 8192,
});

export function readQoiHeader(bytes, inputSize = bytes.byteLength) {
  if (bytes.length < 14 || inputSize < 22 || inputSize > QOI_LIMITS.maxInputBytes
    || bytes[0] !== 113 || bytes[1] !== 111 || bytes[2] !== 105 || bytes[3] !== 102) {
    throw new Error("Invalid QOI header or input size.");
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset, 14);
  const width = header.getUint32(4);
  const height = header.getUint32(8);
  const channels = bytes[12];
  const colorSpace = bytes[13];
  if (!width || !height || width > QOI_LIMITS.maxSide || height > QOI_LIMITS.maxSide
    || width > Math.floor(QOI_LIMITS.maxPixels / height)) {
    throw new Error("QOI image exceeds the preview pixel limit.");
  }
  if ((channels !== 3 && channels !== 4) || colorSpace > 1) {
    throw new Error("Invalid QOI metadata.");
  }
  return { width, height, channels, colorSpace };
}

export function decodeQoi(bytes) {
  const { width, height, colorSpace } = readQoiHeader(bytes);
  const end = bytes.length - 8;
  for (let i = 0; i < 8; i++) {
    if (bytes[end + i] !== (i === 7 ? 1 : 0)) throw new Error("Invalid QOI end marker.");
  }
  const pixels = width * height;
  const data = new Uint8ClampedArray(pixels * 4);
  const output = new DataView(data.buffer);
  const index = new DataView(new ArrayBuffer(64 * 4));
  let r = 0, g = 0, b = 0, a = 255, offset = 14, pixel = 0;
  const need = (n) => {
    if (offset + n > end) throw new Error("Truncated QOI chunk.");
  };
  while (pixel < pixels) {
    need(1);
    const op = bytes[offset++];
    let run = 1;
    if (op === 254 || op === 255) {
      need(op === 254 ? 3 : 4);
      r = bytes[offset++];
      g = bytes[offset++];
      b = bytes[offset++];
      if (op === 255) a = bytes[offset++];
    } else {
      switch (op & 192) {
        case 0: {
          const rgba = index.getUint32(op * 4);
          r = rgba >>> 24; g = (rgba >>> 16) & 255; b = (rgba >>> 8) & 255; a = rgba & 255;
          break;
        }
        case 64:
          r = (r + ((op >> 4) & 3) - 2) & 255;
          g = (g + ((op >> 2) & 3) - 2) & 255;
          b = (b + (op & 3) - 2) & 255;
          break;
        case 128: {
          need(1);
          const dg = (op & 63) - 32;
          const diff = bytes[offset++];
          r = (r + dg + (diff >> 4) - 8) & 255;
          g = (g + dg) & 255;
          b = (b + dg + (diff & 15) - 8) & 255;
          break;
        }
        case 192: run = (op & 63) + 1; break;
      }
    }
    if (run > pixels - pixel) throw new Error("QOI run exceeds dimensions.");
    const slot = ((r * 3 + g * 5 + b * 7 + a * 11) & 63) * 4;
    const rgba = (r << 24) | (g << 16) | (b << 8) | a;
    index.setUint32(slot, rgba);
    const stop = pixel + run;
    for (; pixel < stop; pixel++) output.setUint32(pixel * 4, rgba);
  }
  if (offset !== end) throw new Error("Excess QOI chunks.");
  return { width, height, colorSpace, data };
}

// Canvas ImageData defaults to sRGB; QOI color space 1 stores linear RGB.
export function qoiDisplayPixels({ data, colorSpace }) {
  if (colorSpace !== 1) return data;
  const lut = new DataView(new ArrayBuffer(256));
  const output = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < lut.byteLength; i++) {
    const linear = i / 255;
    const srgb = 255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055);
    lut.setUint8(i, Math.round(srgb));
  }
  for (let i = 0; i < output.byteLength; i += 4) {
    output.setUint8(i, lut.getUint8(output.getUint8(i)));
    output.setUint8(i + 1, lut.getUint8(output.getUint8(i + 1)));
    output.setUint8(i + 2, lut.getUint8(output.getUint8(i + 2)));
  }
  return data;
}
