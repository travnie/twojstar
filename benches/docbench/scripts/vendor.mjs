import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { build } from "esbuild";
import { dependencyFile } from "../../scripts/dependency-file.mjs";

const dep = (relativePath) => dependencyFile(import.meta.url, relativePath);

await mkdir("public/vendor", { recursive: true });
await cp(
  dep("js-yaml/dist/browser/js-yaml.umd.min.js"),
  "public/vendor/js-yaml.min.js",
);
await cp(
  dep("marked/lib/marked.umd.js"),
  "public/vendor/marked.umd.js",
);
await cp(
  dep("json5/dist/index.min.js"),
  "public/vendor/json5.min.js",
);
await cp(
  dep("jsonrepair/lib/umd/jsonrepair.min.js"),
  "public/vendor/jsonrepair.min.js",
);
await cp(
  dep("@cantoo/pdf-lib/dist/pdf-lib.min.js"),
  "public/vendor/pdf-lib.min.js",
);
await cp(dep("fflate/umd/index.js"), "public/vendor/fflate.min.js");
await cp(dep("@zip.js/zip.js/dist/zip-native.min.js"), "public/vendor/zip-aes.js");
await cp(dep("@zip.js/zip.js/LICENSE"), "public/vendor/zip-aes-LICENSE.txt");
await cp(dep("exifr/dist/full.esm.mjs"), "public/vendor/metadata-exifr.mjs");
await cp(dep("mediabunny/dist/bundles/mediabunny.min.mjs"), "public/vendor/metadata-mediabunny.mjs");
await cp(dep("exifr/LICENSE"), "public/vendor/metadata-exifr-LICENSE.txt");
await cp(dep("mediabunny/LICENSE"), "public/vendor/metadata-mediabunny-LICENSE.txt");
// Bundle only the browser reader; no writer APIs or Node polyfills. The
// portable build embeds this same IIFE behind a lazy factory.
const musicBundle = await build({
  stdin: { contents: 'export { parseBlob } from "music-metadata";', resolveDir: process.cwd() },
  bundle: true, minify: true, platform: "browser", format: "iife",
  globalName: "musicMetadataReader", write: false, metafile: true,
});
await writeFile("public/vendor/metadata-music.mjs",
  musicBundle.outputFiles[0].text + "\nexport { musicMetadataReader };\n");
// Use the last node_modules segment, so nested versions retain their own
// notices. Inputs come exclusively from the local esbuild dependency graph.
const musicPackages = new Set();
for (const input of Object.keys(musicBundle.metafile.inputs)) {
  if (input === "<stdin>") continue;
  const segments = resolve(input).split(sep);
  const index = segments.lastIndexOf("node_modules") + 1;
  const nameLength = segments.at(index)?.startsWith("@") ? 2 : 1;
  if (!index || segments.length <= index + nameLength) {
    throw new Error("Unexpected bundled music metadata input: " + input);
  }
  musicPackages.add(segments.slice(0, index + nameLength).join(sep));
}
const musicNotices = [];
for (const directory of [...musicPackages].sort()) {
  // Build-time package directory derived from esbuild, not an uploaded file.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const manifest = JSON.parse(await readFile(resolve(directory, "package.json"), "utf8"));
  let license;
  for (const filename of ["LICENSE", "LICENSE.txt", "LICENSE.md"]) {
    // Fixed license basenames within the same local package directory.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    try { license = await readFile(resolve(directory, filename), "utf8"); break; } catch {}
  }
  if (!license) throw new Error("Missing bundled music metadata license: " + manifest.name);
  musicNotices.push(manifest.name + " " + manifest.version + " (" + manifest.license + ")\n" + license);
}
await writeFile("public/vendor/metadata-music-LICENSE.txt", musicNotices.join("\n\n"));

await cp(dep("spark-md5/spark-md5.min.js"), "public/vendor/spark-md5.min.js");
await cp(dep("spark-md5/LICENSE"), "public/vendor/spark-md5-LICENSE.txt");

// smol-toml ships ESM and CJS only; wrap the dependency-free CJS build in an
// IIFE so the classic-script runtime loader can expose it as a global.
const smolToml = await readFile(dep("smol-toml/dist/index.cjs"), "utf8");
if (smolToml.includes("require(")) {
  throw new Error("smol-toml CJS build gained a require() call; wrap differently.");
}
await writeFile(
  "public/vendor/smol-toml.js",
  `(function(){var module={exports:{}};var exports=module.exports;\n${smolToml}\nglobalThis.smolToml=module.exports;})();\n`,
);
await cp(dep("smol-toml/LICENSE"), "public/vendor/smol-toml-LICENSE.txt");

// Single-file ESM bundle, zero dependencies. The package ships no LICENSE
// file; MIT is declared in its package.json (TooTallNate/switch-tools).
await cp(
  dep("@tootallnate/iso9660/dist/index.js"),
  "public/vendor/iso9660.mjs",
);

await mkdir("public/vendor/docx-to-pdf", { recursive: true });
for (const file of ["index.js", "convert.js"]) {
  await cp(
    dep(`docx-to-pdf-wasm/build/${file}`),
    `public/vendor/docx-to-pdf/${file}`,
  );
}
await cp(
  dep("docx-to-pdf-wasm/build/docx-to-pdf.wasm"),
  "public/vendor/docx-to-pdf/docx-to-pdf.wasm",
);

await mkdir("public/vendor/jsonc-parser/impl", { recursive: true });
await cp(
  dep("jsonc-parser/lib/esm/impl/scanner.js"),
  "public/vendor/jsonc-parser/impl/scanner.js",
);
const jsonParser = await readFile(
  dep("jsonc-parser/lib/esm/impl/parser.js"),
  "utf8",
);
await writeFile(
  "public/vendor/jsonc-parser/impl/parser.js",
  jsonParser.replaceAll("from './scanner'", "from './scanner.js'"),
);

await mkdir("public/vendor/js-tiktoken/ranks", { recursive: true });
await cp(
  dep("js-tiktoken/dist/lite.js"),
  "public/vendor/js-tiktoken/lite.js",
);
const tiktokenChunkSource = await readFile(
  dep("js-tiktoken/dist/chunk-VL2OQCWN.js"),
  "utf8",
);
if (!tiktokenChunkSource.includes("base64-js")) {
  throw new Error("js-tiktoken lite dependency layout changed.");
}
await writeFile(
  "public/vendor/js-tiktoken/chunk-VL2OQCWN.js",
  tiktokenChunkSource
    .replaceAll('"base64-js"', '"./base64-js.mjs"')
    .replaceAll("'base64-js'", "'./base64-js.mjs'"),
);
await cp(
  dep("js-tiktoken/dist/ranks/o200k_base.js"),
  "public/vendor/js-tiktoken/ranks/o200k_base.js",
);
const base64Source = await readFile(dep("base64-js/index.js"), "utf8");
const base64Module = `${base64Source
  .replace("'use strict'\n\n", "")
  .replace("exports.byteLength = byteLength\n", "")
  .replace("exports.toByteArray = toByteArray\n", "")
  .replace("exports.fromByteArray = fromByteArray\n", "")}
const base64 = { byteLength, toByteArray, fromByteArray };
export { byteLength, toByteArray, fromByteArray };
export default base64;
`;
if (base64Module.includes("exports.")) {
  throw new Error("base64-js CommonJS layout changed.");
}
await writeFile("public/vendor/js-tiktoken/base64-js.mjs", base64Module);

await mkdir("public/fonts", { recursive: true });
for (const [source, target] of [
  ["@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2", "space-grotesk-latin.woff2"],
  ["@fontsource-variable/space-grotesk/files/space-grotesk-latin-ext-wght-normal.woff2", "space-grotesk-latin-ext.woff2"],
  ["@fontsource/space-mono/files/space-mono-latin-400-normal.woff2", "space-mono-latin-400.woff2"],
  ["@fontsource/space-mono/files/space-mono-latin-ext-400-normal.woff2", "space-mono-latin-ext-400.woff2"],
  ["@fontsource/space-mono/files/space-mono-latin-700-normal.woff2", "space-mono-latin-700.woff2"],
  ["@fontsource/space-mono/files/space-mono-latin-ext-700-normal.woff2", "space-mono-latin-ext-700.woff2"],
]) {
  await cp(dep(source), `public/fonts/${target}`);
}

await mkdir("public/vendor/pdfjs", { recursive: true });
await cp(dep("pdfjs-dist/build/pdf.mjs"), "public/vendor/pdfjs/pdf.mjs");
await cp(
  dep("pdfjs-dist/build/pdf.worker.mjs"),
  "public/vendor/pdfjs/pdf.worker.mjs",
);

await mkdir("public/vendor/qpdf-run", { recursive: true });
for (const file of ["index.js", "browserRunner.js", "bytes.js", "worker.js"]) {
  await cp(dep(`qpdf-run/src/${file}`), `public/vendor/qpdf-run/${file}`);
}
await mkdir("public/vendor/qpdf/lib", { recursive: true });
await cp(
  dep("qpdf-run/vendor/qpdf/lib/qpdf.js"),
  "public/vendor/qpdf/lib/qpdf.js",
);
await cp(
  dep("qpdf-run/vendor/qpdf/lib/qpdf.wasm"),
  "public/vendor/qpdf/lib/qpdf.wasm",
);

await mkdir("public/vendor/sevenzip", { recursive: true });
const sevenZipGlue = await readFile(dep("sevenzip-wasm/sevenzip-wasm.js"), "utf8");
await writeFile("public/vendor/sevenzip/sevenzip-wasm.mjs", sevenZipGlue + "\nexport default SevenZipWasm;\n");
await cp(dep("sevenzip-wasm/sevenzip-wasm.wasm"), "public/vendor/sevenzip/sevenzip-wasm.wasm");
await cp(dep("sevenzip-wasm/LICENSE"), "public/vendor/sevenzip/LICENSE");
for (const name of ["7zip-LGPL.txt", "7zip-unRAR.txt"]) {
  await cp("licenses/" + name, "public/vendor/sevenzip/" + name);
}
