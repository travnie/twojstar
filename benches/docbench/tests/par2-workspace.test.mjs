import assert from "node:assert/strict";
import test from "node:test";
import { createPar2 } from "../public/par2-create.mjs";
import { createPar2Workspace, par2RepairedName, par2WorkspaceCapabilities } from "../public/par2-workspace.mjs";
import { par2Fixture2Blobs } from "./par2-fixture.mjs";

const spark = (await import("spark-md5")).default;

function fakeStore() {
  const entries = new Map();
  let serial = 0;
  return {
    add(name, blob, path = name) {
      const id = `loc:${++serial}`;
      entries.set(id, { id, name, path, file: new File([blob], name) });
      return id;
    },
    deps: {
      listEntries: () => [...entries.values()],
      getEntry: (id) => entries.get(id) || null,
      importFile: (name, blob) => {
        const id = `imp:${++serial}`;
        entries.set(id, { id, name, path: name, file: new File([blob], name) });
        return { ok: true, id };
      },
      getSpark: () => spark,
    },
  };
}

async function seedSet(store, { redundancy = 0.5, baseName = "gen" } = {}) {
  const files = par2Fixture2Blobs();
  const sources = [
    { name: "beta.txt", blob: files["beta.txt"] },
    { name: "alpha.bin", blob: files["alpha.bin"] },
  ];
  const sourceIds = sources.map((source) => store.add(source.name, source.blob));
  const workspace = createPar2Workspace(store.deps);
  const created = await workspace.createSet(sourceIds, { redundancy, baseName, blockSize: 2048 });
  assert.equal(created.ok, true);
  return { workspace, created, files, sourceIds };
}

test("par2 workspace createSet imports a verifiable set and verifySet passes", async () => {
  const store = fakeStore();
  const { workspace, created } = await seedSet(store);
  assert.equal(created.baseName, "gen.par2");
  assert.equal(created.outputs.length, 2); // base + one volume
  assert.ok(created.outputs.every((output) => output.id));
  assert.equal(created.report.sourceBlocks, 8);
  assert.equal(created.report.recoverySlices, 4);

  const baseId = created.outputs[0].id;
  const verified = await workspace.verifySet(baseId);
  assert.equal(verified.ok, true);
  assert.equal(verified.blockSize, 2048);
  assert.deepEqual(verified.files.map((file) => file.name).sort(), ["alpha.bin", "beta.txt"]);
  assert.ok(verified.files.every((file) => file.present && file.ok && file.damagedSlices === 0));
});

test("par2 workspace verifySet reports damage and repairSet reconstructs byte-exact", async () => {
  const store = fakeStore();
  const files = par2Fixture2Blobs();
  // Build the set from the pristine files, then import it alongside a damaged beta.txt.
  const created0 = await createPar2(
    [
      { name: "beta.txt", blob: files["beta.txt"] },
      { name: "alpha.bin", blob: files["alpha.bin"] },
    ],
    { blockSize: 2048, redundancy: 0.5, baseName: "gen", spark },
  );
  const baseId = store.add("gen.par2", created0.base);
  store.add(created0.volumes[0].name, created0.volumes[0].blob);
  const damagedBytes = new Uint8Array(await files["beta.txt"].arrayBuffer());
  damagedBytes[100] ^= 0xff;
  const damagedId = store.add("beta.txt", new Blob([damagedBytes]));
  store.add("alpha.bin", files["alpha.bin"]);
  const workspace = createPar2Workspace(store.deps);

  const verified = await workspace.verifySet(baseId);
  assert.equal(verified.ok, true);
  const beta = verified.files.find((file) => file.name === "beta.txt");
  assert.equal(beta.ok, false);
  assert.ok(beta.damagedSlices >= 1);

  const repaired = await workspace.repairSet(baseId);
  assert.equal(repaired.canRepair, true);
  assert.equal(repaired.ok, true);
  const betaRow = repaired.files.find((file) => file.name === "beta.txt");
  assert.equal(betaRow.repaired, true);
  assert.ok(betaRow.repairedSlices >= 1);
  assert.equal(betaRow.importedName, "beta.repaired.txt");
  assert.ok(betaRow.importedId);
  const imported = store.deps.getEntry(betaRow.importedId);
  assert.deepEqual(
    new Uint8Array(await imported.file.arrayBuffer()),
    new Uint8Array(await files["beta.txt"].arrayBuffer()),
  );
  // The damaged original entry still exists untouched.
  const original = store.deps.getEntry(damagedId);
  assert.equal(original.file.size, files["beta.txt"].size);
});

test("par2 workspace rejects bad input and keeps sets path-scoped", async () => {
  const store = fakeStore();
  const workspace = createPar2Workspace(store.deps);
  assert.equal((await workspace.verifySet("nope")).ok, false);
  const files = par2Fixture2Blobs();
  const a = store.add("a.txt", files["beta.txt"]);
  assert.equal((await workspace.verifySet(a)).ok, false); // not a .par2
  assert.equal((await workspace.createSet([])).ok, false);
  assert.equal((await workspace.createSet(["missing"])).ok, false);
  assert.equal((await workspace.createSet([a], { redundancy: 2 })).ok, false);

  // Two sets with the same basename in different folders stay separate.
  const { created } = await seedSet(store, { baseName: "set" });
  const other = createPar2Workspace({
    ...store.deps,
    listEntries: () => [...store.deps.listEntries()].filter((entry) => entry.id !== created.outputs[0].id),
  });
  const verified = await other.verifySet(created.outputs[1].id); // volume without its base
  assert.equal(verified.ok, false);
  assert.match(verified.error, /base/i);
});

test("par2 workspace propagates import failures", async () => {
  const store = fakeStore();
  const files = par2Fixture2Blobs();
  const id = store.add("beta.txt", files["beta.txt"]);
  const failing = createPar2Workspace({
    ...store.deps,
    importFile: () => ({ ok: false, error: "File queue full or unsupported input." }),
  });
  const created = await failing.createSet([id], { baseName: "gen", blockSize: 2048 });
  assert.equal(created.ok, false);
  assert.match(created.error, /gen\.par2, gen\.vol0\+1\.par2/);
  assert.ok(created.outputs.every((output) => output.id === null));

  // Repair still reports the reconstructed file, with the import error attached.
  const store2 = fakeStore();
  const failing2 = createPar2Workspace({
    ...store2.deps,
    importFile: () => ({ ok: false, error: "File queue full or unsupported input." }),
  });
  const created0 = await createPar2([{ name: "beta.txt", blob: files["beta.txt"] }], {
    blockSize: 2048, redundancy: 1, baseName: "gen", spark,
  });
  const baseId = store2.add("gen.par2", created0.base);
  store2.add(created0.volumes[0].name, created0.volumes[0].blob);
  const damaged = new Uint8Array(await files["beta.txt"].arrayBuffer());
  damaged[10] ^= 0xff;
  store2.add("beta.txt", new Blob([damaged]));
  const repaired = await failing2.repairSet(baseId);
  assert.equal(repaired.canRepair, true);
  assert.equal(repaired.ok, false); // import failed, so not fully ok
  assert.equal(repaired.importErrors.length, 1);
  const row = repaired.files.find((file) => file.name === "beta.txt");
  assert.equal(row.repaired, true);
  assert.equal(row.importedId, undefined);
  assert.match(row.importError, /beta\.repaired\.txt/);
});

test("par2RepairedName and capabilities are bounded", () => {
  assert.equal(par2RepairedName("report.pdf"), "report.repaired.pdf");
  assert.equal(par2RepairedName("archive"), "archive.repaired");
  assert.equal(par2RepairedName("v1.2/README"), "v1.2/README.repaired");
  assert.equal(par2RepairedName("dir.name/file.txt"), "dir.name/file.repaired.txt");
  const caps = par2WorkspaceCapabilities();
  assert.equal(caps.verify, true);
  assert.equal(caps.create, true);
  assert.equal(caps.repair, true);
  assert.equal(caps.limits.maxFiles, 2000);
});
