import assert from "node:assert/strict";
import test from "node:test";
import { createPar2 } from "../public/par2-create.mjs";
import { readPar2Index } from "../public/par2-index.mjs";
import { verifyPar2File } from "../public/par2-verify.mjs";
import { repairPar2 } from "../public/par2-repair.mjs";
import { par2Fixture2Blobs } from "./par2-fixture.mjs";

const spark = (await import("spark-md5")).default;

async function makeSet() {
  const files = par2Fixture2Blobs();
  const created = await createPar2(
    [
      { name: "beta.txt", blob: files["beta.txt"] },
      { name: "empty.txt", blob: new Blob([]) },
      { name: "alpha.bin", blob: files["alpha.bin"] },
    ],
    { blockSize: 2048, redundancy: 0.5, baseName: "gen", spark },
  );
  const volumes = [created.base, ...created.volumes.map((volume) => volume.blob)];
  const index = await readPar2Index(volumes);
  return { created, index, files };
}

function fileIdOf(index, name) {
  return index.files.find((file) => file.name === name)?.id;
}

function deriveFileId(md5First16kHex, size, name) {
  const md = new spark.ArrayBuffer();
  md.append(Uint8Array.from(md5First16kHex.match(/../gu).map((pair) => Number.parseInt(pair, 16))).buffer);
  const sizeBytes = new Uint8Array(8);
  new DataView(sizeBytes.buffer).setBigUint64(0, BigInt(size), true);
  md.append(sizeBytes.buffer);
  md.append(new TextEncoder().encode(name).buffer);
  return md.end();
}

test("PAR2 create emits a parseable, verifiable set (round-trip with own reader)", async () => {
  const { created, index } = await makeSet();
  assert.equal(created.baseName, "gen.par2");
  assert.equal(created.report.sourceBlocks, 8);
  assert.equal(created.report.recoverySlices, 4);
  assert.equal(created.volumes.length, 1);
  assert.equal(created.volumes[0].name, "gen.vol0+4.par2");
  assert.equal(index.blockSize, 2048);
  assert.deepEqual(index.files.map((file) => file.name), ["beta.txt", "empty.txt", "alpha.bin"]);
  assert.equal(index.recoverySlices.length, 4);
  // Empty files have zero slices per the PAR2 v2 spec.
  assert.equal(index.files.find((file) => file.name === "empty.txt").slices.length, 0);
  // File IDs follow the spec derivation MD5(md5-16k || size u64 LE || name).
  const originals = par2Fixture2Blobs();
  for (const file of index.files) {
    const blob = file.name === "empty.txt" ? new Blob([]) : originals[file.name];
    const md = new spark.ArrayBuffer();
    md.append(new Uint8Array(await blob.slice(0, Math.min(16384, blob.size)).arrayBuffer()).buffer);
    assert.equal(fileIdOf(index, file.name), deriveFileId(md.end(), file.size, file.name), file.name);
    const result = await verifyPar2File(index, file, blob, { spark });
    assert.equal(result.ok, true, file.name);
  }
});

test("PAR2 create output repairs damaged slices byte-exact", async () => {
  const { created, index, files } = await makeSet();
  const damaged = new Map();
  for (const [name, flips] of [["beta.txt", [100]], ["alpha.bin", [3 * 2048 + 7]]]) {
    const bytes = new Uint8Array(await files[name].arrayBuffer());
    for (const offset of flips) bytes[offset] ^= 0xff;
    damaged.set(name, new Blob([bytes]));
  }
  const volumes = [created.base, ...created.volumes.map((volume) => volume.blob)];
  const result = await repairPar2(index, damaged, volumes, { spark });
  assert.equal(result.canRepair, true);
  assert.equal(result.allOk, true);
  for (const entry of result.files) {
    if (!entry.repaired) continue;
    assert.deepEqual(
      new Uint8Array(await entry.blob.arrayBuffer()),
      new Uint8Array(await files[entry.name].arrayBuffer()),
    );
  }
});

test("PAR2 create reports progress phases", async () => {
  const files = par2Fixture2Blobs();
  const phases = [];
  await createPar2(
    [
      { name: "beta.txt", blob: files["beta.txt"] },
      { name: "alpha.bin", blob: files["alpha.bin"] },
    ],
    {
      blockSize: 2048, redundancy: 0.5, baseName: "gen", spark,
      onProgress: (event) => phases.push(event),
    },
  );
  assert.ok(phases.some((event) => event.phase === "hash" && event.done === 2 && event.total === 2));
  assert.ok(phases.some((event) => event.phase === "recovery" && event.done === 8 && event.total === 8));
  assert.ok(phases.some((event) => event.phase === "packets"));
});

test("PAR2 create validates inputs and budgets", async () => {
  const files = par2Fixture2Blobs();
  const one = [{ name: "a.txt", blob: files["beta.txt"] }];
  await assert.rejects(createPar2(one, { blockSize: 2047, spark }), /multiple of 4/u);
  await assert.rejects(createPar2([{ name: "../evil.txt", blob: files["beta.txt"] }], { spark }), /Unsafe/u);
  await assert.rejects(createPar2(one, { redundancy: 2, spark }), /between 0 and 1/u);
  await assert.rejects(createPar2([], { spark }), /non-empty/u);
  // Over the file-count limit.
  const many = Array.from({ length: 40000 }, (_, i) => ({ name: `f${i}.txt`, blob: new Blob([new Uint8Array(1)]) }));
  await assert.rejects(createPar2(many, { blockSize: 16, spark }), /2000 files/u);
  // Within the file/byte budgets but over the source-block limit: 2000 files
  // x 257 bytes at a 16-byte block size = 17 blocks each = 34000 > 32768.
  const blocky = Array.from({ length: 2000 }, (_, i) => ({ name: `f${i}.txt`, blob: new Blob([new Uint8Array(257)]) }));
  await assert.rejects(createPar2(blocky, { blockSize: 16, spark }), /source blocks/u);
});
