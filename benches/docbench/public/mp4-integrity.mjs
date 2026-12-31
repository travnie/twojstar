// ISO BMFF: bounded box extents and classic sample tables. No payload reads.
const MP4_BOX_LIMIT = 256;
const MP4_READ_LIMIT = 2 * 1024 * 1024;
const MP4_ENTRY_LIMIT = 100_000;
const mp4Limited = Symbol("MP4 scan limit");

function mp4Type(view, offset) {
  return String.fromCharCode(...Array.from({ length: 4 }, (_, i) => view.getUint8(offset + i)));
}

function mp4Fail(box, reason) {
  throw new Error(`${box.type} at byte ${box.start}: ${reason}`);
}

function mp4Scanner(file, deadline) {
  let readBytes = 0;
  let boxes = 0;
  const guard = () => {
    if (performance.now() >= deadline) throw mp4Limited;
  };
  const read = async (start, size) => {
    guard();
    if (size > MP4_READ_LIMIT - readBytes) throw mp4Limited;
    const view = new DataView(await file.slice(start, start + size).arrayBuffer());
    if (view.byteLength !== size) throw new Error(`Incomplete MP4 read at byte ${start}`);
    readBytes += size;
    guard();
    return view;
  };
  const boxAt = async (start, parentEnd) => {
    guard();
    if (boxes >= MP4_BOX_LIMIT) throw mp4Limited;
    if (parentEnd - start < 8) throw new Error(`Incomplete box header at byte ${start}`);
    const head = await read(start, 8);
    const type = mp4Type(head, 4);
    let size = BigInt(head.getUint32(0));
    let header = 8;
    const box = { type, start };
    if (size === 1n) {
      if (parentEnd - start < 16) mp4Fail(box, "incomplete extended size");
      size = (await read(start + 8, 8)).getBigUint64(0);
      header = 16;
    } else if (size === 0n) {
      size = BigInt(file.size - start);
    }
    if (type === "uuid") header += 16;
    if (size < BigInt(header) || size > BigInt(parentEnd - start)) mp4Fail(box, "box extent exceeds parent/file or is shorter than header");
    boxes++;
    return { ...box, data: start + header, end: start + Number(size) };
  };
  return { read, boxAt, guard, get boxes() { return boxes; }, get readBytes() { return readBytes; } };
}

async function mp4FullHeader(scan, box, length, versions = [0]) {
  if (box.end - box.data < length) mp4Fail(box, "incomplete table header");
  const head = await scan.read(box.data, length);
  if (!versions.includes(head.getUint8(0))) return null;
  return head;
}

async function mp4Table(scan, box) {
  const sizeTable = box.type === "stsz" || box.type === "stz2";
  const length = sizeTable ? 12 : 8;
  const head = await mp4FullHeader(scan, box, length, box.type === "ctts" ? [0, 1] : [0]);
  if (!head) return null;
  const count = head.getUint32(length - 4);
  const fixed = box.type === "stsz" ? head.getUint32(4) : 0;
  let width = { stsz: fixed ? 0 : 4, stsc: 12, stco: 4, co64: 8, stts: 8, ctts: 8, stss: 4 }[box.type];
  if (box.type === "stz2") {
    const bits = head.getUint8(7);
    if (![4, 8, 16].includes(bits)) mp4Fail(box, "invalid compact sample size width");
    width = bits / 8;
  }
  const bytes = Math.ceil(count * width);
  if (bytes > box.end - box.data - length) mp4Fail(box, "declared entries exceed box");
  if (width && count > MP4_ENTRY_LIMIT) throw mp4Limited;
  const view = bytes ? await scan.read(box.data + length, bytes) : null;
  return { box, count, fixed, width, view };
}

async function mp4Entries(scan, box, references) {
  const head = await mp4FullHeader(scan, box, 8);
  if (!head) return null;
  const count = head.getUint32(4);
  if (count > Math.floor((box.end - box.data - 8) / 8)) mp4Fail(box, "declared entries exceed box");
  let offset = box.data + 8;
  let local = true;
  const indices = [];
  for (let i = 0; i < count; i++) {
    const entry = await scan.boxAt(offset, box.end);
    if (references) {
      // Only a self-contained URL entry proves a local data reference.
      const flags = entry.type === "url " ? await mp4FullHeader(scan, entry, 4) : null;
      local &&= flags?.getUint32(0) === 1;
    } else {
      if (entry.end - entry.data < 8) mp4Fail(entry, "incomplete sample entry");
      indices.push((await scan.read(entry.data, 8)).getUint16(6));
    }
    offset = entry.end;
  }
  return { count, local, indices };
}

function mp4SampleSize(table, index) {
  if (table.fixed) return table.fixed;
  if (table.width === 0.5) return (table.view.getUint8(index >> 1) >> (index % 2 ? 0 : 4)) & 15;
  if (table.width === 1) return table.view.getUint8(index);
  if (table.width === 2) return table.view.getUint16(index * 2);
  return table.view.getUint32(index * 4);
}

function mp4CountTiming(scan, table) {
  let samples = 0n;
  for (let i = 0; i < table.count; i++) {
    if (!(i & 255)) scan.guard();
    samples += BigInt(table.view.getUint32(i * 8));
  }
  return samples;
}

async function mp4TrackTables(scan, track, mdats, fragmented) {
  const tables = new Map();
  let descriptions = null;
  let references = null;
  for (const box of track.tables) {
    if (tables.has(box.type)) mp4Fail(box, "duplicate sample table");
    if (box.type === "stsd" || box.type === "dref") {
      const entries = await mp4Entries(scan, box, box.type === "dref");
      if (box.type === "stsd") descriptions = entries;
      else references = entries;
      tables.set(box.type, entries);
    } else {
      tables.set(box.type, await mp4Table(scan, box));
    }
  }
  for (const [a, b] of [["stsz", "stz2"], ["stco", "co64"]]) {
    if (tables.has(a) && tables.has(b)) throw new Error(`Conflicting ${a}/${b} tables`);
  }
  const sizes = tables.get("stsz") || tables.get("stz2");
  const offsets = tables.get("stco") || tables.get("co64");
  const mapping = tables.get("stsc");
  const timing = tables.get("stts");
  if (!sizes || !offsets || !mapping || !timing || !descriptions) {
    return "Classic sample tables incomplete or unsupported; chunk ranges not checked";
  }
  const sampleCount = BigInt(sizes.count);
  for (const type of ["stts", "ctts"]) {
    if (type === "ctts" && !tables.has(type)) continue;
    const table = tables.get(type);
    if (!table) return `Unsupported ${type} version; chunk ranges not checked`;
    if (mp4CountTiming(scan, table) !== sampleCount) mp4Fail(table.box, `sample count disagrees with ${sizes.box.type}`);
  }
  const sync = tables.get("stss");
  if (tables.has("stss") && !sync) return "Unsupported stss version; chunk ranges not checked";
  if (sync) {
    let previous = 0;
    for (let i = 0; i < sync.count; i++) {
      if (!(i & 255)) scan.guard();
      const sample = sync.view.getUint32(i * 4);
      if (sample <= previous || sample > sizes.count) mp4Fail(sync.box, "invalid sync sample number/order");
      previous = sample;
    }
  }
  if (Boolean(mapping.count) !== Boolean(offsets.count)) mp4Fail(mapping.box, "mapping and chunk count disagree");
  let mapped = 0n;
  let previousFirst = 0;
  for (let i = 0; i < mapping.count; i++) {
    if (!(i & 255)) scan.guard();
    const first = mapping.view.getUint32(i * 12);
    const perChunk = mapping.view.getUint32(i * 12 + 4);
    const description = mapping.view.getUint32(i * 12 + 8);
    const next = i + 1 < mapping.count ? mapping.view.getUint32(i * 12 + 12) : offsets.count + 1;
    if ((!i && first !== 1) || first <= previousFirst || next <= first || next > offsets.count + 1
        || !perChunk || !description || description > descriptions.count) mp4Fail(mapping.box, "invalid chunk run or sample description");
    mapped += BigInt(next - first) * BigInt(perChunk);
    previousFirst = first;
  }
  if (mapped !== sampleCount) mp4Fail(mapping.box, `mapped sample count disagrees with ${sizes.box.type}`);
  const summary = `${sizes.count} declared samples · ${offsets.count} chunks · table counts agree`;
  if (!offsets.count) return summary + (fragmented ? "; fragment samples not checked" : "; no chunk ranges");
  // Never apply local mdat bounds to external or unknown data references.
  if (!references?.local || !descriptions.indices.every(index => index > 0 && index <= references.count)) {
    return summary + "; chunk ranges not checked (data references not proven local)";
  }
  const ranges = mdats.map(box => [BigInt(box.data), BigInt(box.end)]);
  let run = 0;
  let sample = 0;
  for (let chunk = 1; chunk <= offsets.count; chunk++) {
    if (!(chunk & 127)) scan.guard();
    if (run + 1 < mapping.count && chunk === mapping.view.getUint32((run + 1) * 12)) run++;
    const count = mapping.view.getUint32(run * 12 + 4);
    let bytes = 0n;
    if (sizes.fixed) {
      bytes = BigInt(count) * BigInt(sizes.fixed);
      sample += count;
    } else {
      // Nonconstant sizes are already count-limited by the table reader.
      for (let i = 0; i < count; i++) {
        if (!(i & 255)) scan.guard();
        bytes += BigInt(mp4SampleSize(sizes, sample++));
      }
    }
    const start = offsets.width === 8 ? offsets.view.getBigUint64((chunk - 1) * 8) : BigInt(offsets.view.getUint32((chunk - 1) * 4));
    if (bytes && !ranges.some(([from, to]) => start >= from && start + bytes <= to)) {
      mp4Fail(offsets.box, `chunk ${chunk} at byte ${start} (${bytes} bytes) outside local mdat payloads`);
    }
  }
  return summary + "; nonempty chunk ranges within mdat";
}

const MP4_CHILDREN = {
  root: ["moov", "moof"], moov: ["trak"], trak: ["mdia"], mdia: ["minf"],
  minf: ["stbl", "dinf"], moof: ["traf"],
};
const MP4_TABLE_TYPES = new Set(["stsd", "stsz", "stz2", "stco", "co64", "stsc", "stts", "ctts", "stss"]);

export async function inspectMp4Integrity(file, deadline) {
  const scan = mp4Scanner(file, deadline);
  const tracks = [];
  const mdats = [];
  let topBytes = 0;
  let fragmented = false;
  const result = [];
  let status = "end reached";
  let walkComplete = false;
  const walk = async (start, end, parent, track) => {
    for (let offset = start; offset < end;) {
      const box = await scan.boxAt(offset, end);
      if (parent === "root" && box.type === "ftyp" && (box.end - box.data < 8 || (box.end - box.data - 8) % 4)) {
        mp4Fail(box, "invalid file type/compatible brand extent");
      }
      if (parent === "root" && box.type === "mdat") mdats.push(box);
      if ((parent === "root" && box.type === "moof") || (parent === "moov" && box.type === "mvex")) fragmented = true;
      if ((parent === "stbl" && MP4_TABLE_TYPES.has(box.type)) || (parent === "dinf" && box.type === "dref")) track.tables.push(box);
      if (MP4_CHILDREN[parent]?.includes(box.type)) {
        let childTrack = track;
        if (box.type === "trak") {
          childTrack = { tables: [] };
          tracks.push(childTrack);
        }
        await walk(box.data, box.end, box.type, childTrack);
      }
      offset = box.end;
      if (parent === "root") topBytes = offset;
    }
  };
  try {
    await walk(0, file.size, "root", null);
    walkComplete = true;
    for (const [i, track] of tracks.entries()) {
      try {
        result.push([`MP4 track ${i + 1} tables`, await mp4TrackTables(scan, track, mdats, fragmented)]);
      } catch (error) {
        if (error === mp4Limited) throw error;
        status = "complete with warnings";
        result.push([`MP4 track ${i + 1} warning`, error.message]);
      }
    }
  } catch (error) {
    status = error === mp4Limited ? "partial (limit)" : "stopped";
    if (error !== mp4Limited) result.push(["MP4 boundary warning", error.message]);
  }
  return [
    ["MP4 box scan", `${scan.boxes} box headers · ${topBytes} of ${file.size} top-level extent bytes · ${walkComplete ? "box walk complete" : status} · ${scan.readBytes} bytes read`],
    ["MP4 sample table scan", `${result.filter(([label]) => label.startsWith("MP4 track")).length} of ${tracks.length} tracks reported · ${status} · classic tables only${fragmented ? "; fragment samples not checked" : ""}`],
    ["MP4 payload check", "Media payload and codec syntax not checked"],
    ...result,
  ];
}
