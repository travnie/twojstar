import { readFile, writeFile } from "node:fs/promises";
import { Script } from "node:vm";
import { dependencyFile } from "../../scripts/dependency-file.mjs";

const [
  html,
  fonts,
  css,
  enhancementsCss,
  i18nRuntime,
  formatReference,
  i18n,
  yaml,
  marked,
  json5,
  jsonrepair,
  pdfLib,
  smolToml,
  documentRuntimes,
  fflate,
  sparkMd5,
  documentFormats,
  app,
  historyCore,
  historyUi,
  documentFind,
  documentMerge,
  documentJsonConvert,
  documentEnhancements,
  inspectorCore,
  repairCore,
  inspector,
  webmcpLifecycle,
  webmcp,
  tokenCounterCore,
  tokenCounter,
  tokenCounterWorker,
  tiktokenLite,
  tiktokenChunk,
  tiktokenRank,
  tiktokenBase64,
  jsonParser,
  jsonScanner,
  pdfCore,
  pdfToDocx,
  pdfApp,
  docxConverter,
  docxIndex,
  docxConvert,
  docxWasm,
  pdfJs,
  pdfWorker,
  qpdfBrowserRunner,
  qpdfBytes,
  qpdfWorker,
  qpdfJs,
  qpdfWasm,
] = await Promise.all([
  readFile("public/index.html", "utf8"),
  readFile("public/fonts.css", "utf8"),
  readFile("public/styles.css", "utf8"),
  readFile("public/document-enhancements.css", "utf8"),
  readFile("public/i18n-runtime.js", "utf8"),
  readFile("public/format-reference.js", "utf8"),
  readFile("public/i18n.js", "utf8"),
  readFile("public/vendor/js-yaml.min.js", "utf8"),
  readFile("public/vendor/marked.umd.js", "utf8"),
  readFile("public/vendor/json5.min.js", "utf8"),
  readFile("public/vendor/jsonrepair.min.js", "utf8"),
  readFile("public/vendor/pdf-lib.min.js", "utf8"),
  readFile("public/vendor/smol-toml.js", "utf8"),
  readFile("public/document-runtimes.js", "utf8"),
  readFile("public/vendor/fflate.min.js", "utf8"),
  readFile("public/vendor/spark-md5.min.js", "utf8"),
  readFile("public/document-formats.js", "utf8"),
  readFile("public/app.js", "utf8"),
  readFile("public/document-history-core.js", "utf8"),
  readFile("public/document-history.js", "utf8"),
  readFile("public/document-find.js", "utf8"),
  readFile("public/document-merge.mjs", "utf8"),
  readFile("public/document-json-convert.mjs", "utf8"),
  readFile("public/document-enhancements.mjs", "utf8"),
  readFile("public/text-inspector-core.js", "utf8"),
  readFile("public/text-repair-core.js", "utf8"),
  readFile("public/text-inspector.js", "utf8"),
  readFile("public/webmcp-lifecycle.js", "utf8"),
  readFile("public/webmcp.js", "utf8"),
  readFile("public/token-counter-core.mjs", "utf8"),
  readFile("public/token-counter.mjs", "utf8"),
  readFile("public/token-counter-worker.mjs", "utf8"),
  readFile("public/vendor/js-tiktoken/lite.js", "utf8"),
  readFile("public/vendor/js-tiktoken/chunk-VL2OQCWN.js", "utf8"),
  readFile("public/vendor/js-tiktoken/ranks/o200k_base.js", "utf8"),
  readFile("public/vendor/js-tiktoken/base64-js.mjs", "utf8"),
  readFile("public/vendor/jsonc-parser/impl/parser.js", "utf8"),
  readFile("public/vendor/jsonc-parser/impl/scanner.js", "utf8"),
  readFile("public/pdf-core.mjs", "utf8"),
  readFile("public/pdf-to-docx.mjs", "utf8"),
  readFile("public/pdf-app.mjs", "utf8"),
  readFile("public/docx-converter.mjs", "utf8"),
  readFile("public/vendor/docx-to-pdf/index.js", "utf8"),
  readFile("public/vendor/docx-to-pdf/convert.js", "utf8"),
  readFile("public/vendor/docx-to-pdf/docx-to-pdf.wasm"),
  readFile("public/vendor/pdfjs/pdf.mjs", "utf8"),
  readFile("public/vendor/pdfjs/pdf.worker.mjs", "utf8"),
  readFile("public/vendor/qpdf-run/browserRunner.js", "utf8"),
  readFile("public/vendor/qpdf-run/bytes.js", "utf8"),
  readFile("public/vendor/qpdf-run/worker.js", "utf8"),
  readFile("public/vendor/qpdf/lib/qpdf.js", "utf8"),
  readFile("public/vendor/qpdf/lib/qpdf.wasm"),
]);

const [localFileUi, filesCss, fileSignatures, archiveEngine, zipIndex, tarIndex, isoIndex, isoBrowser, iso9660Lib, zipTree, zipExtract,
  fileStore, fileRouting, zipPack, fileHash, filesWorkspace, gf16, par2Index, par2Verify, par2Repair, par2Create,
  par2Workspace, workspaceInspect, toolDispatch,
] = await Promise.all([
  readFile("public/local-files.js", "utf8"),
  readFile("public/files-workspace.css", "utf8"),
  readFile("public/file-signatures.mjs", "utf8"),
  readFile("public/archive-engine.mjs", "utf8"),
  readFile("public/zip-index.mjs", "utf8"),
  readFile("public/tar-index.mjs", "utf8"),
  readFile("public/iso-index.mjs", "utf8"),
  readFile("public/iso-browser.mjs", "utf8"),
  readFile("public/vendor/iso9660.mjs", "utf8"),
  readFile("public/zip-tree.mjs", "utf8"),
  readFile("public/zip-extract.mjs", "utf8"),
  readFile("public/file-store.mjs", "utf8"),
  readFile("public/file-routing.mjs", "utf8"),
  readFile("public/zip-pack.mjs", "utf8"),
  readFile("public/file-hash.mjs", "utf8"),
  readFile("public/files-workspace.mjs", "utf8"),
  readFile("public/gf16.mjs", "utf8"),
  readFile("public/par2-index.mjs", "utf8"),
  readFile("public/par2-verify.mjs", "utf8"),
  readFile("public/par2-repair.mjs", "utf8"),
  readFile("public/par2-create.mjs", "utf8"),
  readFile("public/par2-workspace.mjs", "utf8"),
  readFile("public/workspace-inspect.mjs", "utf8"),
  readFile("public/tool-dispatch.mjs", "utf8"),
]);

const safeScript = (value) => value.replaceAll("$", "$$$$").replaceAll("</script", "<\\/script");
const dataUrl = (mime, value) => {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
  return `data:${mime};base64,${bytes.toString("base64")}`;
};

// One inline classic script for portable Files. No data: module imports under CSP.
const withoutExports = (source) => source.replace(/^export (?=(?:async )?(?:function|const) )/gmu, "");
// Function declarations silently override each other in a shared bundle scope
// (const/let/class duplicates fail the Script parse instead). Fail the build
// on any duplicate top-level declaration; prefix per-module helpers instead.
// Covers generators, classes and export-prefixed declarations — worker
// assemblies keep their export statements (module workers), and a duplicate
// across export/non-export forms would still silently override.
const assertUniqueDeclarations = (source, label) => {
  const seen = new Set();
  for (const match of source.matchAll(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\b\s*\*?\s*([A-Za-z0-9_$]+)|^(?:export\s+)?class\s+([A-Za-z0-9_$]+)|^(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)/gm)) {
    const name = match[1] || match[2] || match[3];
    if (seen.has(name)) {
      throw new Error(`Duplicate top-level declaration "${name}" in ${label}; prefix per-module helpers like the par2 modules do.`);
    }
    seen.add(name);
  }
};
const [qoiDecoder, qoiWorker] = await Promise.all([
  readFile("public/qoi-decode.mjs", "utf8"),
  readFile("public/qoi-worker.mjs", "utf8"),
]);
const inlineQoiWorker = [withoutExports(qoiDecoder),
  qoiWorker.replace('import { decodeQoi, qoiDisplayPixels } from "./qoi-decode.mjs";', ""),
].join("\n");
assertUniqueDeclarations(inlineQoiWorker, "docbench-qoi-worker");

const filesController = filesWorkspace
  .replace('import { readQoiHeader } from "./qoi-decode.mjs";', "")
  .replace('import { inspectLocalFile } from "./file-signatures.mjs";', "")
  .replace('import { metadataKind, inspectEmbeddedMetadata, inspectAudioSignalFile } from "./file-metadata.mjs";', "")
  .replace('import { repairMp3IndexCounts } from "./framed-audio-integrity.mjs";', "")
  .replaceAll("repairMp3IndexCounts(", "portableMp3IndexRepair(")
  .replace('import { readZipIndex } from "./zip-index.mjs";', "")
  .replace('import { runWasmArchiveJob, wasmArchiveEntryReason, wasmArchiveBatchReason } from "./archive-engine.mjs";', "")
  .replace('import { decompressGzipTar, readTarIndex } from "./tar-index.mjs";', "")
  .replace('import { readIsoIndex } from "./iso-browser.mjs";', "")
  .replace('import { createZipTree } from "./zip-tree.mjs";', "")
  .replace('import { ZIP_EXTRACT_LIMITS, zipEntryEligibility, planZipExtraction,\n  extractZipEntry, createMemoryExtractSink, createVerifySink } from "./zip-extract.mjs";', "")
  .replace('import { createFileStore, adjacentVisibleId, createFileIngress, childFolders, importLocalFile } from "./file-store.mjs";', "")
  .replace('import { isTextFile, resolveFileTool } from "./file-routing.mjs";', "")
  .replace('import { dispatchToTool } from "./tool-dispatch.mjs";', "")
  .replace('import { countDocumentStats } from "./token-counter-core.mjs";', "")
  .replace('import { ZIP_PACK_LIMITS, planZipEntries, createMemoryZipSink, packZip, packZipAes } from "./zip-pack.mjs";', "")
  .replace('import { sha256File, findDuplicateGroups } from "./file-hash.mjs";', "")
  .replace('import { createPar2 } from "./par2-create.mjs";', "")
  .replace('import { createPar2Workspace, isPar2FileName, par2BaseName, par2WorkspaceCapabilities } from "./par2-workspace.mjs";', "")
  .replace('import { createArchiveWorkspace, sanitizeEmbeddedMetadata } from "./workspace-inspect.mjs";', "");
const [archiveGlue, archiveWasm, archiveWorker, archiveCore] = await Promise.all([
  readFile("public/vendor/sevenzip/sevenzip-wasm.mjs", "utf8"),
  readFile("public/vendor/sevenzip/sevenzip-wasm.wasm"),
  readFile("public/archive-worker.mjs", "utf8"),
  readFile("public/archive-7zip-core.mjs", "utf8"),
]);
const inlineArchiveWorker = [
  archiveGlue,
  archiveEngine,
  archiveCore.replace('import { WASM_ARCHIVE_LIMITS, normalizeArchiveMembers, wasmArchiveEntryReason, wasmArchiveBatchReason } from "./archive-engine.mjs";', ""),
  archiveWorker
    .replace('import createSevenZip from "./vendor/sevenzip/sevenzip-wasm.mjs";', "const createSevenZip = SevenZipWasm;")
    .replace('import { WASM_ARCHIVE_LIMITS } from "./archive-engine.mjs";', "")
    .replace('import { runSevenZipOperation } from "./archive-7zip-core.mjs";', ""),
].join("\n");
assertUniqueDeclarations(inlineArchiveWorker, "docbench-archive-worker");

const [fileMetadata, metadataWorker, videoDiagnostics, audioIntegrity, framedAudioIntegrity, mp4Integrity, audioSignal, flacMd5, exifrBundle, mediaBundle, musicBundle] = await Promise.all([
  readFile("public/file-metadata.mjs", "utf8"),
  readFile("public/file-metadata-worker.mjs", "utf8"),
  readFile("public/video-diagnostics.mjs", "utf8"),
  readFile("public/audio-integrity.mjs", "utf8"),
  readFile("public/framed-audio-integrity.mjs", "utf8"),
  readFile("public/mp4-integrity.mjs", "utf8"),
  readFile("public/audio-signal.mjs", "utf8"),
  readFile("public/flac-md5.mjs", "utf8"),
  readFile(dependencyFile(import.meta.url, "exifr/dist/full.umd.cjs"), "utf8"),
  readFile(dependencyFile(import.meta.url, "mediabunny/dist/bundles/mediabunny.min.cjs"), "utf8"),
  readFile("public/vendor/metadata-music.mjs", "utf8"),
]);
const metadataWorkerBody = metadataWorker
  .replace('import { inspectAudioSignal, normalizeSignalScan } from "./audio-signal.mjs";', "")
  .replace('import { readNativeFlacStreamInfo } from "./framed-audio-integrity.mjs";', "")
  .replace('await import("/vendor/spark-md5.min.js");', "loadPortableSignalMd5();")
  .replace('import { audioIntegrityFields } from "./audio-integrity.mjs";', "")
  .replace('import { videoDiagnosticFields } from "./video-diagnostics.mjs";', "")
  .replace('await import("/vendor/metadata-exifr.mjs")', "metadataReader")
  .replaceAll('await import("/vendor/metadata-mediabunny.mjs")', "metadataReader")
  .replace('await import("/vendor/metadata-music.mjs")', "getMusicMetadataReader()");
const musicExport = "export { musicMetadataReader };";
if (!musicBundle.trimEnd().endsWith(musicExport)) throw new Error("Music metadata bundle export changed.");
const portableMusicReader = [
  "function getMusicMetadataReader() {",
  musicBundle.trimEnd().slice(0, -musicExport.length),
  "return { musicMetadataReader }; }",
].join("\n");
const metadataWorkers = {};
for (const [kind, source] of [["image", exifrBundle], ["media", mediaBundle]]) {
  const workerSource = [
    "const metadataReader = (() => {",
    "const module = { exports: {} }; const exports = module.exports;",
    source,
    "return module.exports; })();",
    kind === "media" ? portableMusicReader : "",
    kind === "media" ? ["function loadPortableSignalMd5() {", sparkMd5, "\n}"].join("\n") : "",
    withoutExports(flacMd5),
    withoutExports(audioSignal.replace('import { createFlacMd5Verifier } from "./flac-md5.mjs";', "")),
    framedAudioIntegrity.replaceAll("export async function", "async function"),
    withoutExports(mp4Integrity),
    audioIntegrity.replace('import { inspectFramedAudioIntegrity } from "./framed-audio-integrity.mjs";', "").replace('import { inspectMp4Integrity } from "./mp4-integrity.mjs";', "").replaceAll("export async function", "async function"),
    videoDiagnostics.replaceAll("export async function", "async function"),
    metadataWorkerBody,
  ].join("\n");
  assertUniqueDeclarations(workerSource, "docbench-metadata-" + kind);
  new Script(workerSource, { filename: "docbench-metadata-" + kind + ".js" });
  metadataWorkers[kind] = workerSource;
}

const inlineZipAesWorker = [
  await readFile("public/vendor/zip-aes.js", "utf8"),
  await readFile("public/zip-aes-worker.js", "utf8"),
].join("\n");
assertUniqueDeclarations(inlineZipAesWorker, "docbench-zip-aes-worker");
// Not compiled with new Script: CodeQL flags build-time compilation of
// generated source as code injection. The extended declaration guard above is
// the build-time check; the portable browser tests exercise the worker.
const portableZipExtract = zipExtract
  .replace('import { readZipAes, readZipLocalSizes } from "./zip-index.mjs";', "")
  .replace('return { worker: new Worker("/zip-aes-worker.js"), release() {} };', () => `
  const zipAesWorkerProgram = ${JSON.stringify(inlineZipAesWorker)};
  const url = URL.createObjectURL(new Blob([zipAesWorkerProgram], { type: "text/javascript" }));
  try {
    return { worker: new Worker(url), release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
`);

const filesWorkspacePortable = [
  "(() => {",
  '"use strict";',
  `globalThis.__docbenchArchiveWorkerSource = ${JSON.stringify(inlineArchiveWorker)};`,
  `globalThis.__docbenchArchiveWasmBase64 = ${JSON.stringify(archiveWasm.toString("base64"))};`,
  `globalThis.__docbenchMetadataWorkers = ${JSON.stringify(metadataWorkers)};`,
  `globalThis.__docbenchQoiWorkerSource = ${JSON.stringify(inlineQoiWorker)};`,
  withoutExports(qoiDecoder),
  withoutExports(fileSignatures),
  withoutExports(fileMetadata),
  ["const portableMp3IndexRepair = (() => {", withoutExports(framedAudioIntegrity), "return repairMp3IndexCounts; })();"].join("\n"),
  withoutExports(archiveEngine),
  withoutExports(zipIndex),
  withoutExports(tarIndex),
  // Strict engine renamed in bundle scope: the browser wrapper keeps its own
  // readIsoIndex export and reaches the strict engine as readStrictIsoIndex.
  withoutExports(isoIndex.replaceAll("readIsoIndex", "readStrictIsoIndex")),
  withoutExports(iso9660Lib),
  withoutExports(isoBrowser
    .replace('import { ISO_INDEX_LIMITS, isoSafePath, readIsoIndex as readStrictIsoIndex } from "./iso-index.mjs";', "")
    .replace('import { blobSectorReader, detectIsoImage, hasSync, isRawEntry, parseIso9660, RAW_SECTOR_SIZE, USER_SECTOR_SIZE } from "./vendor/iso9660.mjs";', "")),
  withoutExports(zipTree),
  withoutExports(portableZipExtract),
  withoutExports(fileStore),
  withoutExports(fileRouting),
  withoutExports(toolDispatch),
  withoutExports(tokenCounterCore),
  withoutExports(zipPack
    .replace('import { validDestinationPath, createZipAesWorker } from "./zip-extract.mjs";', "")
    .replaceAll("abortIfRequested", "zipPackAbortIfRequested")),
  withoutExports(fileHash),
  withoutExports(gf16),
  // Top-level helper names are prefixed per module: the bundle shares one scope.
  withoutExports(par2Index.replaceAll("textDecoder", "par2IndexTextDecoder")),
  withoutExports(par2Verify
    .replace('import { updateCrc } from "./zip-extract.mjs";', "")
    .replaceAll("toBuffer", "par2VerifyToBuffer")),
  withoutExports(par2Repair
    .replace('import { gf16Mul, invertMatrix16, recoveryCoefficient } from "./gf16.mjs";', "")
    .replace('import { verifyPar2File } from "./par2-verify.mjs";', "")),
  withoutExports(par2Create
    .replace('import { gf16Mul, recoveryCoefficient } from "./gf16.mjs";', "")
    .replace('import { updateCrc } from "./zip-extract.mjs";', "")
    .replaceAll("textEncoder", "par2CreateTextEncoder")
    .replaceAll("textDecoder", "par2CreateTextDecoder")
    .replaceAll("toBuffer", "par2CreateToBuffer")),
  withoutExports(par2Workspace
    .replace('import { readPar2Index, PAR2_LIMITS } from "./par2-index.mjs";', "")
    .replace('import { verifyPar2File, PAR2_VERIFY_LIMITS } from "./par2-verify.mjs";', "")
    .replace('import { repairPar2, PAR2_REPAIR_LIMITS } from "./par2-repair.mjs";', "")
    .replace('import { createPar2, PAR2_CREATE_LIMITS } from "./par2-create.mjs";', "")),
  withoutExports(workspaceInspect
    .replace('import { inspectLocalFile } from "./file-signatures.mjs";', "")
    .replace('import { readZipIndex } from "./zip-index.mjs";', "")
    .replace('import { decompressGzipTar, readTarIndex } from "./tar-index.mjs";', "")
    .replace('import { readIsoIndex } from "./iso-browser.mjs";', "")
    .replace('import { runWasmArchiveJob } from "./archive-engine.mjs";', "")),
  filesController,
  "})();",
].join("\n");
assertUniqueDeclarations(filesWorkspacePortable, "docbench-files-portable");
new Script(filesWorkspacePortable, { filename: "docbench-files-portable.js" });

let portableFonts = fonts;
for (const filename of [
  "space-grotesk-latin-ext.woff2",
  "space-grotesk-latin.woff2",
  "space-mono-latin-ext-400.woff2",
  "space-mono-latin-400.woff2",
  "space-mono-latin-ext-700.woff2",
  "space-mono-latin-700.woff2",
]) {
  const fontUrl = dataUrl("font/woff2", await readFile(`public/fonts/${filename}`));
  portableFonts = portableFonts.replaceAll(`/fonts/${filename}`, fontUrl);
}

const jsonScannerUrl = dataUrl("text/javascript", jsonScanner);
const jsonParserPortable = jsonParser
  .replaceAll("'./scanner.js'", JSON.stringify(jsonScannerUrl))
  .replaceAll('"./scanner.js"', JSON.stringify(jsonScannerUrl));
const jsonParserUrl = dataUrl("text/javascript", jsonParserPortable);
const documentMergePortable = documentMerge.replace(
  'from "./vendor/jsonc-parser/impl/parser.js";',
  `from ${JSON.stringify(jsonParserUrl)};`,
);
const documentMergeUrl = dataUrl("text/javascript", documentMergePortable);
const portableApp = app.replace(
  '"./document-merge.mjs"',
  JSON.stringify(documentMergeUrl),
);
const documentJsonConvertPortable = documentJsonConvert.replace(
  'from "./vendor/jsonc-parser/impl/parser.js";',
  `from ${JSON.stringify(jsonParserUrl)};`,
);
const documentJsonConvertUrl = dataUrl("text/javascript", documentJsonConvertPortable);
const documentEnhancementsPortable = documentEnhancements
  .replace('from "./vendor/jsonc-parser/impl/parser.js";', `from ${JSON.stringify(jsonParserUrl)};`)
  .replace('from "./document-json-convert.mjs";', `from ${JSON.stringify(documentJsonConvertUrl)};`);

const tiktokenBase64Url = dataUrl("text/javascript", tiktokenBase64);
const tiktokenChunkPortable = tiktokenChunk
  .replaceAll("'./base64-js.mjs'", JSON.stringify(tiktokenBase64Url))
  .replaceAll('"./base64-js.mjs"', JSON.stringify(tiktokenBase64Url));
const tiktokenChunkUrl = dataUrl("text/javascript", tiktokenChunkPortable);
const tiktokenLitePortable = tiktokenLite
  .replaceAll("'./chunk-VL2OQCWN.js'", JSON.stringify(tiktokenChunkUrl))
  .replaceAll('"./chunk-VL2OQCWN.js"', JSON.stringify(tiktokenChunkUrl));
const tiktokenLiteUrl = dataUrl("text/javascript", tiktokenLitePortable);
const tiktokenRankUrl = dataUrl("text/javascript", tiktokenRank);
const tokenCounterCoreUrl = dataUrl("text/javascript", tokenCounterCore);
const tokenCounterWorkerPortable = tokenCounterWorker.replace(
  'from "./token-counter-core.mjs";',
  `from ${JSON.stringify(tokenCounterCoreUrl)};`,
);
const tokenCounterPortable = tokenCounter.replace(
  'from "./token-counter-core.mjs";',
  `from ${JSON.stringify(tokenCounterCoreUrl)};`,
);
const tokenCounterUrl = dataUrl("text/javascript", tokenCounterPortable);
const inspectorPortable = inspector.replace(
  '"./token-counter.mjs"',
  JSON.stringify(tokenCounterUrl),
);
const portableTokenizerConfig = [
  `globalThis.__docbenchTokenizerAssets=${JSON.stringify({
    liteUrl: tiktokenLiteUrl,
    rankUrl: tiktokenRankUrl,
  })};`,
  `globalThis.__docbenchTokenWorkerSource=${JSON.stringify(tokenCounterWorkerPortable)};`,
].join("\n");
const portableTokenizerAssets = `<script>${safeScript(portableTokenizerConfig)}</script>`;

const qpdfBytesUrl = dataUrl("text/javascript", qpdfBytes);
const browserRunnerPortable = qpdfBrowserRunner.replaceAll(
  "'./bytes.js'",
  JSON.stringify(qpdfBytesUrl),
);
const qpdfBrowserRunnerUrl = dataUrl("text/javascript", browserRunnerPortable);
const qpdfModuleUrl = dataUrl(
  "text/javascript",
  `export { createBrowserQpdfRunner as createQpdfRunner } from ${JSON.stringify(qpdfBrowserRunnerUrl)};`,
);
const pdfCoreUrl = dataUrl("text/javascript", pdfCore);
const pdfToDocxUrl = dataUrl("text/javascript", pdfToDocx);
const pdfAppPortable = pdfApp
  .replace(
    'from "./pdf-core.mjs";',
    `from ${JSON.stringify(pdfCoreUrl)};`,
  )
  .replace(
    'from "./pdf-to-docx.mjs";',
    `from ${JSON.stringify(pdfToDocxUrl)};`,
  );

const assets = {
  pdfModuleUrl: dataUrl("text/javascript", pdfJs),
  pdfWorkerUrl: dataUrl("text/javascript", pdfWorker),
  qpdfModuleUrl,
  qpdfWorkerUrl: dataUrl("text/javascript", qpdfWorker),
  qpdfJsUrl: dataUrl("text/javascript", qpdfJs),
  qpdfWasmUrl: dataUrl("application/wasm", qpdfWasm),
};

const portablePdfScripts = [
  `<script>globalThis.__docbenchPdfAssets=${JSON.stringify(assets)}</script>`,
  `<script type="module">${safeScript(pdfAppPortable)}</script>`,
].join("\n");

const docxConvertUrl = dataUrl("text/javascript", docxConvert);
const docxIndexPortable = docxIndex
  .replaceAll('"./convert.js"', JSON.stringify(docxConvertUrl))
  .replaceAll("'./convert.js'", JSON.stringify(docxConvertUrl));
const docxAssets = {
  moduleUrl: dataUrl("text/javascript", docxIndexPortable),
  wasmUrl: dataUrl("application/wasm", docxWasm),
};
const portableDocxScripts = [
  `<script>globalThis.__docbenchDocxAssets=${JSON.stringify(docxAssets)}</script>`,
  `<script type="module">${safeScript(docxConverter)}</script>`,
].join("\n");

const portable = html
  .replace(
    '<link rel="stylesheet" href="/fonts.css">',
    `<style data-portable-fonts>${portableFonts}</style>`,
  )
  .replace('<link rel="stylesheet" href="/styles.css">', `<style>${css}</style>`)
  .replace(
    '<link rel="stylesheet" href="/document-enhancements.css">',
    `<style>${enhancementsCss}</style>`,
  )
  .replace('<link rel="stylesheet" href="/files-workspace.css">', `<style>${filesCss}</style>`)
  .replace('<script src="/i18n-runtime.js"></script>', `<script>${safeScript(i18nRuntime)}</script>`)
  .replace('<script src="/i18n.js"></script>', `<script>${safeScript(i18n)}</script>`)
  .replace('<script src="/document-runtimes.js"></script>', [
    ...Object.entries({ yaml, md: marked, json5, repair: jsonrepair, pdf: pdfLib, toml: smolToml }).map(([kind, source]) =>
      `<script type="text/plain" data-docbench-runtime="${kind}">${safeScript(source)}</script>`),
    `<script>${safeScript(documentRuntimes)}</script>`,
  ].join("\n"))
  .replace(
    '<script src="/vendor/fflate.min.js"></script>',
    `<script>${safeScript(fflate)}</script>`,
  )
  .replace(
    '<script src="/vendor/spark-md5.min.js"></script>',
    `<script>${safeScript(sparkMd5)}</script>`,
  )
  .replace('<script src="/document-formats.js"></script>', `<script>${safeScript(documentFormats)}</script>`)
  .replace('<script src="/local-files.js"></script>', `<script>${safeScript(localFileUi)}</script>`)
  .replace('<script src="/format-reference.js"></script>', `<script>${safeScript(formatReference)}</script>`)
  .replace('<script src="/app.js"></script>', `<script>${safeScript(portableApp)}</script>`)
  .replace('<script src="/document-history-core.js"></script>', `<script>${safeScript(historyCore)}</script>`)
  .replace('<script src="/document-history.js"></script>', `<script>${safeScript(historyUi)}</script>`)
  .replace('<script src="/document-find.js"></script>', `<script>${safeScript(documentFind)}</script>`)
  .replace(
    '<script type="module" src="/document-enhancements.mjs"></script>',
    `<script type="module">${safeScript(documentEnhancementsPortable)}</script>`,
  )
  .replace('<script src="/text-inspector-core.js"></script>', `<script>${safeScript(inspectorCore)}</script>`)
  .replace('<script src="/text-repair-core.js"></script>', `<script>${safeScript(repairCore)}</script>`)
  .replace(
    '<script src="/text-inspector.js"></script>',
    `${portableTokenizerAssets}\n<script>${safeScript(inspectorPortable)}</script>`,
  )
  .replace('<script src="/webmcp-lifecycle.js"></script>', `<script>${safeScript(webmcpLifecycle)}</script>`)
  .replace('<script src="/webmcp.js"></script>', `<script>${safeScript(webmcp)}</script>`)
  .replace('<script type="module" src="/docx-converter.mjs"></script>', portableDocxScripts)
  .replace('<script type="module" src="/pdf-app.mjs"></script>', portablePdfScripts)
  .replace(
    '<script type="module" src="/files-workspace.mjs"></script>',
    `<script>${safeScript(filesWorkspacePortable)}</script>`,
  )
  .replace('<link rel="manifest" href="/site.webmanifest">', "")
  .replace(/<link rel="canonical" href="[^"]+">/i, "")
  .replace('<link rel="icon" type="image/svg+xml" href="/favicon.svg">', "")
  .replace('<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">', "")
  .replace('<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">', "")
  .replace('<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png">', "")
  .replace('<link rel="icon" href="/favicon.ico" sizes="any">', "")
  .replace('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">', "")
  .replace('<link rel="mask-icon" href="/favicon.svg" color="#f59e0b">', "");

const archiveNotices = [
  "7-Zip WASM 26.6.0; LGPL 2.1 or later with unRAR restriction.",
  "Source/build: https://github.com/arktronic/sevenzip-wasm/tree/26.6.0",
  "Upstream: https://github.com/ip7z/7zip/tree/26.06",
  ...await Promise.all(["LICENSE", "7zip-LGPL.txt", "7zip-unRAR.txt"].map(name =>
    readFile("public/vendor/sevenzip/" + name, "utf8"))),
].join("\n\n");
const metadataNotices = [
  "exifr 7.1.3 (MIT) · https://github.com/MikeKovarik/exifr/tree/v7.1.3",
  await readFile("public/vendor/metadata-exifr-LICENSE.txt", "utf8"),
  "Mediabunny 1.66.8 (MPL 2.0) · https://github.com/Vanilagy/mediabunny/tree/v1.66.8",
  await readFile("public/vendor/metadata-mediabunny-LICENSE.txt", "utf8"),
  await readFile("public/vendor/metadata-music-LICENSE.txt", "utf8"),
].join("\n\n");
const zipAesNotice = "zip.js 2.25.1 · https://github.com/gildas-lormeau/zip.js\n\n"
  + await readFile("public/vendor/zip-aes-LICENSE.txt", "utf8");
const noticeBlock = (id, notice) =>
  `<script type="text/plain" id="${id}">${notice.replaceAll("</script", "<\\/script")}</script>`;
await writeFile("public/portable.html", portable.replace("</body>", () => [
  noticeBlock("sevenzip-license", archiveNotices),
  noticeBlock("zip-aes-license", zipAesNotice),
  noticeBlock("metadata-licenses", metadataNotices),
  "</body>",
].join("\n")));
