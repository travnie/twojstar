import assert from "node:assert/strict";
import test from "node:test";
import { readPar2Index } from "../public/par2-index.mjs";
import { verifyPar2File } from "../public/par2-verify.mjs";
import { par2FixtureBlobs, par2Fixture2Blobs } from "./par2-fixture.mjs";

const spark = (await import("spark-md5")).default;

function fixtureIndex() {
  const files = par2FixtureBlobs();
  return readPar2Index([files["base.par2"], files["base.vol0_1.par2"]]);
}

test("PAR2 index parses CLI-generated volumes (par2cmdline-turbo v1.5.0)", async () => {
  const index = await fixtureIndex();
  assert.equal(index.blockSize, 2048);
  assert.equal(index.files.length, 2);
  assert.match(index.recoverySetId, /^[0-9a-f]{32}$/u);
  const sample = index.files.find((file) => file.name === "sample.bin");
  const notes = index.files.find((file) => file.name === "notes.txt");
  assert.equal(sample.size, 10000);
  assert.equal(sample.slices.length, 5);
  assert.equal(notes.size, 1200);
  assert.equal(notes.slices.length, 1);
  assert.equal(index.recoverySlices.length, 1);
  assert.equal(index.recoverySlices[0].exponent, 0);
  assert.equal(index.recoverySlices[0].length, 2048);
  assert.equal(index.recoverySlices[0].volume, 1);
});

test("PAR2 verify accepts intact CLI fixture files", async () => {
  const index = await fixtureIndex();
  const files = par2FixtureBlobs();
  for (const file of index.files) {
    const result = await verifyPar2File(index, file, files[file.name], { spark });
    assert.equal(result.ok, true, file.name);
    assert.equal(result.fullHashOk, true);
    assert.deepEqual(result.damagedSlices, []);
    assert.equal(result.checkedBytes, file.size);
  }
});

test("PAR2 verify detects a flipped byte in the matching slice and full hash", async () => {
  const index = await fixtureIndex();
  const files = par2FixtureBlobs();
  const sample = index.files.find((file) => file.name === "sample.bin");
  const bytes = new Uint8Array(await files["sample.bin"].arrayBuffer());
  bytes[5000] ^= 0xff; // slice index 2 (block size 2048)
  const damaged = new Blob([bytes]);
  const result = await verifyPar2File(index, sample, damaged, { spark });
  assert.equal(result.ok, false);
  assert.deepEqual(result.damagedSlices, [2]);
  assert.equal(result.fullHashOk, false);
  assert.equal(result.complete, true);
});

test("PAR2 verify reports truncated input as incomplete and damaged", async () => {
  const index = await fixtureIndex();
  const files = par2FixtureBlobs();
  const sample = index.files.find((file) => file.name === "sample.bin");
  const truncated = files["sample.bin"].slice(0, 6000);
  const result = await verifyPar2File(index, sample, truncated, { spark });
  assert.equal(result.complete, false);
  assert.equal(result.ok, false);
  assert.ok(result.damagedSlices.length >= 1);
});

test("PAR2 verify rejects an oversized block size before allocating", async () => {
  const index = await fixtureIndex();
  const files = par2FixtureBlobs();
  const sample = index.files.find((file) => file.name === "sample.bin");
  await assert.rejects(
    verifyPar2File({ ...index, blockSize: 4 * 2 ** 30 }, sample, files["sample.bin"], { spark }),
    /block size exceeds/u,
  );
});

test("PAR2 source-block order comes from the Main packet, not FileDesc order", async () => {
  const files = par2Fixture2Blobs();
  const bytes = new Uint8Array(await files["base2.par2"].arrayBuffer());
  // rebuild with the two FileDesc packets swapped (offsets 108 len 128, 236 len 132)
  const reordered = new Uint8Array(bytes.length);
  reordered.set(bytes.subarray(0, 108), 0); // Main
  reordered.set(bytes.subarray(236, 368), 108); // second FileDesc first
  reordered.set(bytes.subarray(108, 236), 240);
  reordered.set(bytes.subarray(368), 368);
  const index = await readPar2Index([new Blob([reordered]), files["base2.vol0_4.par2"]]);
  assert.deepEqual(index.files.map((file) => file.name), ["beta.txt", "alpha.bin"]);
});

test("PAR2 index rejects corrupted packet framing", async () => {
  const files = par2FixtureBlobs();
  const bytes = new Uint8Array(await files["base.par2"].arrayBuffer());
  bytes[9] ^= 0xff; // corrupt first packet length
  await assert.rejects(readPar2Index([new Blob([bytes])]), /PAR2 index unavailable/u);
  const badMagic = new Uint8Array(await files["base.par2"].arrayBuffer());
  badMagic[0] ^= 0xff;
  await assert.rejects(readPar2Index([new Blob([badMagic])]), /bad packet magic/u);
});
