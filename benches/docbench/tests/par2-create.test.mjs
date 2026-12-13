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
      { name: "alpha.bin", blob: files["alpha.bin"] },
    ],
    { blockSize: 2048, redundancy: 0.5, baseName: "gen", spark },
  );
  const volumes = [created.base, ...created.volumes.map((volume) => volume.blob)];
  const index = await readPar2Index(volumes);
  return { created, index, files };
}

test("PAR2 create emits a parseable, verifiable set (round-trip with own reader)", async () => {
  const { created, index } = await makeSet();
  assert.equal(created.baseName, "gen.par2");
  assert.equal(created.report.sourceBlocks, 8);
  assert.equal(created.report.recoverySlices, 4);
  assert.equal(created.volumes.length, 1);
  assert.equal(created.volumes[0].name, "gen.vol0+4.par2");
  assert.equal(index.blockSize, 2048);
  assert.deepEqual(index.files.map((file) => file.name), ["beta.txt", "alpha.bin"]);
  assert.equal(index.recoverySlices.length, 4);
  const originals = par2Fixture2Blobs();
  for (const file of index.files) {
    const result = await verifyPar2File(index, file, originals[file.name], { spark });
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

test("PAR2 create validates inputs and budgets", async () => {
  const files = par2Fixture2Blobs();
  const one = [{ name: "a.txt", blob: files["beta.txt"] }];
  await assert.rejects(createPar2(one, { blockSize: 2047, spark }), /multiple of 4/u);
  await assert.rejects(createPar2([{ name: "../evil.txt", blob: files["beta.txt"] }], { spark }), /Unsafe/u);
  await assert.rejects(createPar2(one, { redundancy: 2, spark }), /between 0 and 1/u);
  await assert.rejects(createPar2([], { spark }), /non-empty/u);
  // 32769 one-byte files would exceed the source block limit
  const many = Array.from({ length: 40000 }, (_, i) => ({ name: `f${i}.txt`, blob: new Blob([new Uint8Array(1)]) }));
  await assert.rejects(createPar2(many, { blockSize: 16, spark }), /2000 files|source blocks/u);
});
