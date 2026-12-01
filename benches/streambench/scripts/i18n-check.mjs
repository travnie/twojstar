import assert from "node:assert/strict";

// Capture what i18n.js hands to the shared runtime, then exercise it without a DOM.
const captured = [];
globalThis.createBenchI18n = (value) => {
  captured.push(value);
  return {};
};
await import("../public/i18n.js");
const [options] = captured;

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
  ["3 variants", "3 wariantów"],
  ["Added: Alpha", "Dodano: Alpha"],
  ["Metadata", "Metadane"],
  ["Selected item", "Wybrana pozycja"],
];

for (const [en, pl] of cases) {
  assert.equal(translate(pl, "en"), en, `PL -> EN: ${pl}`);
  assert.equal(translate(en, "pl"), pl, `EN -> PL: ${en}`);
}

// A string paired twice with different partners makes one direction depend on pair order.
for (const [from, to] of [[0, 1], [1, 0]]) {
  const seen = new Map();
  for (const pair of options.pairs) {
    const partner = seen.get(pair[from]) ?? pair[to];
    assert.equal(pair[to], partner, `ambiguous pair source: ${pair[from]}`);
    seen.set(pair[from], pair[to]);
  }
}

console.log(`i18n: ${cases.length} round-trips OK, ${options.pairs.length} pairs`);
