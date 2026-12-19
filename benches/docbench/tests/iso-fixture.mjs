// Programmatic ISO 9660 fixtures: primary volume descriptor at sector 16,
// directory records with both-endian fields, payload extents.
const SECTOR = 2048;

const ascii = (value) => Array.from(value, (char) => char.charCodeAt(0));

function writeBoth16(bytes, offset, value) {
  new DataView(bytes.buffer, bytes.byteOffset + offset, 4).setUint16(0, value, true);
  new DataView(bytes.buffer, bytes.byteOffset + offset, 4).setUint16(2, value, false);
}

function writeBoth32(bytes, offset, value) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  view.setUint32(0, value, true);
  view.setUint32(4, value, false);
}

export function isoDirectoryRecord({ extent, size, flags = 0, name, unitSize = 0, gapSize = 0, extAttrLength = 0 }) {
  const nameBytes = typeof name === "string" ? ascii(name) : name;
  const length = 33 + nameBytes.length + (nameBytes.length % 2 === 0 ? 1 : 0);
  const record = new Uint8Array(length);
  record[0] = length;
  record[1] = extAttrLength;
  writeBoth32(record, 2, extent);
  writeBoth32(record, 10, size);
  record.set([124, 93, 16, 12, 0, 0, 0], 18); // recording date placeholder
  record[25] = flags;
  record[26] = unitSize;
  record[27] = gapSize;
  writeBoth16(record, 28, 1);
  record[32] = nameBytes.length;
  record.set(nameBytes, 33);
  return record;
}

export function isoDirectory(...records) {
  const sector = new Uint8Array(SECTOR);
  let offset = 0;
  for (const record of records) {
    sector.set(record, offset);
    offset += record.length;
  }
  return sector;
}

export function isoFixture({
  volumeId = "TESTVOL",
  rootRecords = [],
  files = new Map(),
  sectors = 64,
  mutate = null,
} = {}) {
  const image = new Uint8Array(sectors * SECTOR);
  const pvd = new Uint8Array(SECTOR);
  pvd[0] = 1;
  pvd.set(ascii("CD001"), 1);
  pvd[6] = 1;
  pvd.set(ascii("ISOFIXTURE".padEnd(32, " ")), 8);
  pvd.set(ascii(volumeId.padEnd(32, " ")), 40);
  writeBoth32(pvd, 80, sectors);
  writeBoth16(pvd, 120, 1);
  writeBoth16(pvd, 124, 1);
  writeBoth16(pvd, 128, SECTOR);
  writeBoth32(pvd, 132, SECTOR);
  new DataView(pvd.buffer).setUint32(140, 18, true);
  new DataView(pvd.buffer).setUint32(148, 18, false);
  const root = isoDirectoryRecord({ extent: 20, size: SECTOR, flags: 0x02, name: [0] });
  pvd.set(root, 156);
  image.set(pvd, 16 * SECTOR);
  const terminator = new Uint8Array(SECTOR);
  terminator[0] = 255;
  terminator.set(ascii("CD001"), 1);
  terminator[6] = 1;
  image.set(terminator, 17 * SECTOR);
  image.set(isoDirectory(
    isoDirectoryRecord({ extent: 20, size: SECTOR, flags: 0x02, name: [0] }),
    isoDirectoryRecord({ extent: 20, size: SECTOR, flags: 0x02, name: [1] }),
    ...rootRecords,
  ), 20 * SECTOR);
  for (const [sector, payload] of files) {
    image.set(payload, sector * SECTOR);
  }
  if (mutate) mutate(image);
  return image;
}

export const isoText = (value) => new Uint8Array(ascii(value));
