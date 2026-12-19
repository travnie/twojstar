import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Runs the vendored browser build exactly as the runtime loader would:
// a classic script that exposes globalThis.smolToml.
const context = {};
context.globalThis = context;
vm.runInNewContext(
  readFileSync(new URL("../public/vendor/smol-toml.js", import.meta.url), "utf8"),
  context,
);

const toml = context.smolToml;
assert.ok(toml?.parse, "vendored smol-toml global missing");

const parsed = toml.parse(
  'title = "Workshop"\nports = [8000, 8001]\n\n[owner]\nname = "Bartek"\ndob = 1979-05-27T07:32:00Z\n',
);
assert.equal(parsed.title, "Workshop");
assert.equal(parsed.owner.name, "Bartek");
// Cross-realm safe: the parser runs in a vm context with its own Date.
assert.equal(typeof parsed.owner.dob?.toISOString, "function", "TOML dates parse as Date-like");
assert.equal(parsed.owner.dob.toISOString(), "1979-05-27T07:32:00.000Z");
assert.equal(JSON.stringify(parsed.ports), "[8000,8001]");

// TOML integers are int64; unsafe values must not fail validation.
// Call sites pass integersAsBigInt: "asNeeded" so they parse losslessly.
const big = toml.parse("big = 9007199254740993", { integersAsBigInt: "asNeeded" });
assert.equal(typeof big.big, "bigint");
assert.equal(big.big.toString(), "9007199254740993");
const safe = toml.parse("small = 42", { integersAsBigInt: "asNeeded" });
assert.equal(typeof safe.small, "number");

assert.throws(
  () => toml.parse("key = "),
  (error) => {
    // Cross-realm safe: check shape, not instanceof.
    assert.equal(typeof error?.message, "string");
    assert.ok(Number.isFinite(error.line) && error.line >= 1, "TomlError carries a line number");
    assert.ok(Number.isFinite(error.column) && error.column >= 1, "TomlError carries a column");
    return true;
  },
);

console.log("Doc Bench TOML runtime tests passed.");
