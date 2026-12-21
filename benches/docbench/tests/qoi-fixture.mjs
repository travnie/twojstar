export function qoiFixture(width, height, chunks, channels = 4, colorSpace = 0) {
  const bytes = new Uint8Array(14 + chunks.length + 8);
  bytes.set([113, 111, 105, 102]);
  const header = new DataView(bytes.buffer);
  header.setUint32(4, width);
  header.setUint32(8, height);
  bytes.set([channels, colorSpace], 12);
  bytes.set(chunks, 14);
  bytes[bytes.length - 1] = 1;
  return bytes;
}

const first = [255, 0, 254, 255];
const slot = (255 * 3 + 254 * 7 + 255 * 11) & 63;
export const qoiAllOps = qoiFixture(8, 1, [
  0xc0, 0xfe, ...first.slice(0, 3), 0x77, 0xa1, 0x68,
  0xff, 17, 34, 51, 0, 0xc1, slot,
]);
export const qoiAllOpsRgba = [
  0, 0, 0, 255, ...first, 0, 255, 255, 255, 255, 0, 0, 255,
  17, 34, 51, 0, 17, 34, 51, 0, 17, 34, 51, 0, ...first,
];
