import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Capture what i18n.js hands to the shared runtime, then exercise it without a DOM.
let options;
const context = vm.createContext({ createBenchI18n: (value) => ((options = value), {}) });
context.globalThis = context;
vm.runInContext(await readFile(new URL("../public/i18n.js", import.meta.url), "utf8"), context);

function translate(value, target) {
  const pair = options.pairs.find((entry) => entry.includes(value));
  if (pair) return pair[target === "en" ? 0 : 1];
  const match = options.patterns[target].find(([pattern]) => pattern.test(value));
  return match ? value.replace(match[0], match[1]) : value;
}

// [English, Polish]; Polish is the source language, so both directions must round-trip.
const cases = [
  ["Built-in", "Wbudowane"],
  ["Manual", "Własna"],
  ["Custom", "Własne"],
  ["Local", "Lokalna"],
  ["File", "Plik"],
  ["Catalog", "Katalog"],
  ["File · HD", "Plik · HD"],
  ["Pasted text: 220 items", "Wklejony tekst: 220 pozycji"],
  ["Pasted XMLTV: 3 programs", "Wklejony XMLTV: 3 audycji"],
  ["Pasted text: loaded 2 items locally.", "Wklejony tekst: wczytano 2 pozycji lokalnie."],
  ["Free-TV Lite: loaded 64 items from the public catalog.", "Free-TV Lite: wczytano 64 pozycji z publicznego katalogu."],
  ["Favorites: exported 4 items", "Ulubione: wyeksportowano 4 pozycji"],
  ["Recent: nothing to export", "Ostatnie: brak pozycji do eksportu"],
  ["Hidden: nothing to copy", "Ukryte: brak pozycji do skopiowania"],
  ["Exported 5 items", "Wyeksportowano 5 pozycji"],
  ["live · 3 variants · 720p", "live · 3 wariantów · 720p"],
];

for (const [en, pl] of cases) {
  assert.equal(translate(pl, "en"), en, `PL -> EN: ${pl}`);
  assert.equal(translate(en, "pl"), pl, `EN -> PL: ${en}`);
}

// One English string for two Polish ones would make the way back ambiguous.
const english = new Map();
for (const [en, pl] of options.pairs) {
  assert.ok(!english.has(en) || english.get(en) === pl, `ambiguous English source: ${en}`);
  english.set(en, pl);
}

console.log(`i18n: ${cases.length} round-trips OK, ${options.pairs.length} pairs`);
