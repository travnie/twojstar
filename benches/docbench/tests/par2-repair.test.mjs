import assert from "node:assert/strict";
import test from "node:test";
import { readPar2Index } from "../public/par2-index.mjs";
import { verifyPar2File } from "../public/par2-verify.mjs";
import { repairPar2 } from "../public/par2-repair.mjs";
import { gf16Mul, gf16Inv, invertMatrix16, recoveryCoefficient } from "../public/gf16.mjs";
import { par2Fixture2Blobs } from "./par2-fixture.mjs";

const spark = (await import("spark-md5")).default;

async function fixture2Index() {
  const files = par2Fixture2Blobs();
  const index = await readPar2Index([files["base2.par2"], files["base2.vol0_4.par2"]]);
  return { index, files };
}

function damagedCopy(blob, flips) {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    for (const offset of flips) bytes[offset] ^= 0xff;
    return new Blob([bytes]);
  });
}

test("GF16 tables: inverse, matrix inversion and PAR2 recovery coefficients", () => {
  for (const a of [1, 2, 3, 0x1234, 0xffff]) {
    assert.equal(gf16Mul(a, gf16Inv(a)), 1);
  }
  // 2x2 matrix inversion in GF16
  const m = new Uint16Array([2, 3, 5, 7]);
  const inv = invertMatrix16(m, 2);
  assert.ok(inv);
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      let acc = 0;
      for (let k = 0; k < 2; k++) acc ^= gf16Mul(m[i * 2 + k], inv[k * 2 + j]);
      assert.equal(acc, i === j ? 1 : 0);
    }
  }
  // exponent 0 slice is the plain XOR of all source blocks (coefficient 1)
  assert.equal(recoveryCoefficient(0, 0), 1);
  assert.equal(recoveryCoefficient(12345, 0), 1);
  // singular matrix is rejected
  assert.equal(invertMatrix16(new Uint16Array([1, 1, 1, 1]), 2), null);
});

test("PAR2 repair reconstructs two damaged slices byte-exact (CLI fixture)", async () => {
  const { index, files } = await fixture2Index();
  // beta.txt has 3 slices (block 2048), alpha.bin 5 slices -> alpha offset 3.
  const damagedFiles = new Map([
    ["beta.txt", await damagedCopy(files["beta.txt"], [100])],       // beta slice 0 -> block 0
    ["alpha.bin", await damagedCopy(files["alpha.bin"], [3 * 2048 + 7])], // alpha slice 3 -> block 6
  ]);
  const result = await repairPar2(index, damagedFiles, [files["base2.par2"], files["base2.vol0_4.par2"]], { spark });
  assert.equal(result.canRepair, true);
  assert.equal(result.allOk, true);
  assert.equal(result.repaired, 2);
  for (const entry of result.files) {
    if (!entry.repaired) continue;
    assert.ok(entry.blob);
    const original = files[entry.name];
    assert.equal(entry.blob.size, original.size);
    assert.deepEqual(new Uint8Array(await entry.blob.arrayBuffer()), new Uint8Array(await original.arrayBuffer()));
    const verify = await verifyPar2File(index, index.files.find((f) => f.name === entry.name), entry.blob, { spark });
    assert.equal(verify.ok, true);
  }
});

test("PAR2 repair fails closed when recovery slices are insufficient", async () => {
  const files = par2Fixture2Blobs();
  // index without the volume file: zero recovery slices available
  const index = await readPar2Index([files["base2.par2"]]);
  assert.equal(index.recoverySlices.length, 0);
  const damagedFiles = new Map([
    ["beta.txt", await damagedCopy(files["beta.txt"], [100, 2500])],
    ["alpha.bin", await damagedCopy(files["alpha.bin"], [10, 5000])],
  ]);
  const result = await repairPar2(index, damagedFiles, [files["base2.par2"]], { spark });
  assert.equal(result.canRepair, false);
  assert.match(result.reason, /Insufficient recovery slices/u);
});

test("PAR2 repair reports intact files without touching them", async () => {
  const { index, files } = await fixture2Index();
  const intact = new Map([
    ["beta.txt", files["beta.txt"]],
    ["alpha.bin", files["alpha.bin"]],
  ]);
  const result = await repairPar2(index, intact, [files["base2.par2"], files["base2.vol0_4.par2"]], { spark });
  assert.equal(result.canRepair, true);
  assert.equal(result.repaired, 0);
  assert.ok(result.files.every((entry) => entry.ok && !entry.repaired));
});
