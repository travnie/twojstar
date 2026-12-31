import { access, readFile, stat } from "node:fs/promises";

for (const path of [
  "public/index.html",
  "public/index.md",
  "public/llms.txt",
  "public/llms-full.txt",
  "public/app.js",
  "public/document-history-core.js",
  "public/document-history.js",
  "public/local-files.js",
  "public/file-signatures.mjs",
  "public/zip-index.mjs",
  "public/tar-index.mjs",
  "public/zip-tree.mjs",
  "public/zip-extract.mjs",
  "public/zip-pack.mjs",
  "public/file-store.mjs",
  "public/file-routing.mjs",
  "public/tool-dispatch.mjs",
  "public/file-hash.mjs",
  "public/files-workspace.mjs",
  "public/files-workspace.css",
  "public/document-merge.mjs",
  "public/document-enhancements.mjs",
  "public/document-formats.js",
  "public/document-enhancements.css",
  "public/text-inspector-core.js",
  "public/text-repair-core.js",
  "public/text-inspector.js",
  "public/webmcp-lifecycle.js",
  "public/webmcp.js",
  "public/pdf-app.mjs",
  "public/pdf-core.mjs",
  "public/pdf-to-docx.mjs",
  "public/docx-converter.mjs",
  "public/fonts.css",
  "public/styles.css",
  "public/fonts/space-grotesk-latin-ext.woff2",
  "public/fonts/space-grotesk-latin.woff2",
  "public/fonts/space-mono-latin-ext-400.woff2",
  "public/fonts/space-mono-latin-400.woff2",
  "public/fonts/space-mono-latin-ext-700.woff2",
  "public/fonts/space-mono-latin-700.woff2",
  "public/vendor/js-yaml.min.js",
  "public/document-runtimes.js",
  "public/vendor/marked.umd.js",
  "public/vendor/json5.min.js",
  "public/vendor/jsonrepair.min.js",
  "public/vendor/jsonc-parser/impl/parser.js",
  "public/vendor/jsonc-parser/impl/scanner.js",
  "public/vendor/pdf-lib.min.js",
  "public/vendor/fflate.min.js",
  "public/vendor/zip-aes.js",
  "public/zip-aes-worker.js",
  "public/vendor/docx-to-pdf/index.js",
  "public/vendor/docx-to-pdf/convert.js",
  "public/vendor/docx-to-pdf/docx-to-pdf.wasm",
  "public/vendor/pdfjs/pdf.mjs",
  "public/vendor/pdfjs/pdf.worker.mjs",
  "public/vendor/qpdf-run/index.js",
  "public/vendor/qpdf-run/browserRunner.js",
  "public/vendor/qpdf-run/bytes.js",
  "public/vendor/qpdf-run/worker.js",
  "public/vendor/qpdf/lib/qpdf.js",
  "public/vendor/qpdf/lib/qpdf.wasm",
  "public/portable.html",
]) {
  await access(path);
}

const documentMerge = await readFile("public/document-merge.mjs", "utf8");
for (const mergeGuard of [
  "mergeDocuments",
  "mergeTextDocuments",
  "mergeJsonDocuments",
  "mergeJsonlDocuments",
  "isMergeFilename",
  "mergeFamilyForFilename",
  '"merged.md"',
  '"merged.txt"',
  '"merged.json"',
  '"merged.jsonl"',
  "MAX_REPORTED_CONFLICTS",
  "parseTree",
]) {
  if (!documentMerge.includes(mergeGuard)) {
    throw new Error(`Document merge core is missing guard: ${mergeGuard}`);
  }
}

const i18n = await readFile("public/i18n.js", "utf8");
if (i18n.includes("],\\\\n  [")) {
  throw new Error("Docbench i18n contains a literal escaped newline between entries.");
}

const webmcp = await readFile("public/webmcp.js", "utf8");
const webmcpValidationCalls = webmcp.match(/validateThroughUi\(\)/g) || [];
if (!webmcp.includes('const validateThroughUi = async () =>')
  || !webmcp.includes('document.querySelector("#validate-button")')
  || !webmcp.includes("validateButton.click()")
  || !webmcp.includes('statusBadge.classList.contains("bad")')
  || webmcpValidationCalls.length < 2) {
  throw new Error("WebMCP writes and validation must route through the visible Validate control.");
}

const index = await readFile("public/index.html", "utf8");
const portableFiles = await readFile("public/portable.html", "utf8");
for (const id of ["undo-button", "redo-button"]) {
  if (!index.includes(`id="${id}"`)) throw new Error(`Document history control missing ${id}`);
}
if (!index.includes('src="/document-history-core.js"')
  || !index.includes('src="/document-history.js"')
  || portableFiles.includes('src="/document-history-core.js"')
  || portableFiles.includes('src="/document-history.js"')
  || !portableFiles.includes("DocBenchHistoryCore")
  || !portableFiles.includes("DocBenchDocumentHistory")) {
  throw new Error("Document undo/redo must work in both hosted and portable builds.");
}
for (const id of ["files-tab", "files-workspace", "files-drop-zone", "files-metadata", "files-preview", "files-open-tool"]) {
  if (!index.includes(`id="${id}"`)) throw new Error(`Files workspace missing ${id}`);
}
if (!index.includes('src="/local-files.js"') || !index.includes('src="/files-workspace.mjs"')) {
  throw new Error("Files workspace scripts missing.");
}
for (const id of ["files-duplicates", "files-hash"]) {
  if (!index.includes(`id="${id}"`) || !portableFiles.includes(`id="${id}"`)) {
    throw new Error("Hash/duplicate controls missing in hosted or portable build: " + id);
  }
}
if (!portableFiles.includes("function createSha256(")
  || !portableFiles.includes("async function sha256File(")
  || !portableFiles.includes("async function findDuplicateGroups(")) {
  throw new Error("Local SHA-256/duplicate engine missing in portable build.");
}
if (portableFiles.includes('src="/local-files.js"') || portableFiles.includes('src="/files-workspace.mjs"')
  || portableFiles.includes('href="/files-workspace.css"')
  || portableFiles.includes('from "./file-signatures.mjs"')
  || portableFiles.includes('from "./zip-index.mjs"')
  || portableFiles.includes('from "./iso-index.mjs"')
  || portableFiles.includes('from "./iso-browser.mjs"')
  || portableFiles.includes('from "./vendor/iso9660.mjs"')
  || portableFiles.includes('from "./zip-tree.mjs"')
  || portableFiles.includes('from "./zip-extract.mjs"')
  || !portableFiles.includes("async function inspectLocalFile(file)")
  || !portableFiles.includes("async function readZipIndex(blob)")
  || !portableFiles.includes("async function readIsoIndex(blob,")
  || !portableFiles.includes("function createZipTree(entries)")
  || !portableFiles.includes("async function extractZipEntry(blob, entry, {")
  || !portableFiles.includes("function createFileStore(")
  || !portableFiles.includes("function importLocalFile(")
  || !portableFiles.includes("function createFileIngress(")
  || !portableFiles.includes("importFile: (file) => importLocalFile(store, file,")
  || !portableFiles.includes("function resolveFileTool(")
  || !portableFiles.includes("docbench:files-ready")) {
  throw new Error("Portable Files workspace and local dependencies must be inline.");
}
const sharedFiles = await readFile("../shared/local-files.js", "utf8");
const copiedFiles = await readFile("public/local-files.js", "utf8");
const generatedBanner = [
  "// Generated by benches/scripts/sync-local-files.mjs from benches/shared/local-files.js. Do not edit directly.",
  "",
].join("\n");
if (copiedFiles !== generatedBanner + sharedFiles) {
  throw new Error("Generated local-file controls diverge from shared source.");
}

if (!index.includes('id="files-tab" class="mode-tab active"')
  || !index.includes('id="document-workspace" class="workspace" role="tabpanel" aria-labelledby="document-tab" hidden')
  || !index.includes('id="files-workspace" class="workspace" role="tabpanel" aria-labelledby="files-tab">')
  || !portableFiles.includes('id="files-tab" class="mode-tab active"')) {
  throw new Error("Files must be the initial workbench in hosted and portable builds.");
}

const filesWorkspaceSource = await readFile("public/files-workspace.mjs", "utf8");
for (const marker of ['zipEntryEligibility(entry)', 'planZipExtraction(items)',
  'extractZipEntry(file, entry,', 'createVerifySink()', 'showDirectoryPicker',
  'getDirectoryHandle("DocBench-extract-"', 'ZIP_EXTRACT_LIMITS.memoryBytes']) {
  if (!filesWorkspaceSource.includes(marker)) throw new Error("Safe ZIP extraction missing: " + marker);
}
if (!portableFiles.includes("function createVerifySink()")
  || !portableFiles.includes("const zipAesWorkerProgram =")
  || !portableFiles.includes('id="zip-aes-license"')) {
  throw new Error("ZIP extraction engine missing in portable build.");
}
for (const path of ["public/file-metadata.mjs", "public/file-metadata-worker.mjs", "public/video-diagnostics.mjs", "public/audio-integrity.mjs", "public/framed-audio-integrity.mjs", "public/mp4-integrity.mjs", "public/audio-signal.mjs", "public/flac-md5.mjs",
  "public/vendor/metadata-exifr.mjs", "public/vendor/metadata-mediabunny.mjs",
  "public/vendor/metadata-music.mjs", "public/vendor/metadata-music-LICENSE.txt"]) {
  await access(path);
}
if (!portableFiles.includes("function inspectEmbeddedMetadata(")
  || !portableFiles.includes("globalThis.__docbenchMetadataWorkers")
  || !portableFiles.includes("function getMusicMetadataReader()")
  || !portableFiles.includes("function inspectFramedAudioIntegrity(")
  || !portableFiles.includes("function inspectAudioSignal(")
  || !portableFiles.includes("function createFlacMd5Verifier(")
  || !portableFiles.includes("function audioIntegrityFields(")
  || !portableFiles.includes("function sampleVideoTiming(")
  || !portableFiles.includes('id="metadata-licenses"')) {
  throw new Error("Embedded metadata worker or notices missing from portable build.");
}
if (!portableFiles.includes("async function readTarIndex(")) {
  throw new Error("TAR index missing in portable build.");
}
if (!filesWorkspaceSource.includes("createZipTree(result.entries)")
  || !filesWorkspaceSource.includes("tree.list(path)")
  || !filesWorkspaceSource.includes("if (index) link.dataset.i18nSkip")
  || !filesWorkspaceSource.includes("isCurrentPreview(target, revision)")) {
  throw new Error("ZIP folder browsing must reuse bounded central-directory metadata.");
}
for (const id of ["files-pack-zip", "files-zip-compression", "files-zip-encryption", "files-zip-password-dialog", "files-zip-export-password", "files-zip-export-confirm", "files-zip-progress", "files-zip-status", "files-zip-cancel"]) {
  if (!index.includes(`id="${id}"`) || !portableFiles.includes(`id="${id}"`)) {
    throw new Error("ZIP packing controls missing in hosted or portable build: " + id);
  }
}
for (const guard of ["function packSelectedZip(password", "store.selectedIds().map((id) => store.get(id))",
  "writer(selected.items", "password ? packZipAes : packZip", "profile: compressionSelect.value", "zipController?.abort()", "ZIP_PACK_LIMITS.maxMemoryBytes"]) {
  if (!filesWorkspaceSource.includes(guard)) throw new Error("ZIP packing safety wiring missing: " + guard);
}
if (!portableFiles.includes("async function packZip(entries, {")
  || !portableFiles.includes("async function packZipAes(entries, {")
  || !portableFiles.includes("function planZipEntries(entries,")
  || !portableFiles.includes("function zipCompressionFor(path, profile")) {
  throw new Error("Portable build must include the local ZIP pack engine.");
}
for (const id of ["files-play-audio", "files-audio-dock", "files-audio-player", "files-audio-close"]) {
  if (!index.includes(`id="${id}"`) || !portableFiles.includes(`id="${id}"`)) {
    throw new Error("Audio dock missing in hosted or portable build: " + id);
  }
}
for (const guard of ["function closeAudioDock()", "URL.revokeObjectURL(audioDockUrl)",
  "if (audioDockId && !store.get(audioDockId)) closeAudioDock()",
  "if (filesPanel.hidden && audioDockId) closeAudioDock()"]) {
  if (!filesWorkspaceSource.includes(guard)) throw new Error("Audio dock cleanup missing: " + guard);
}
for (const id of ["files-dialog-previous", "files-dialog-next", "files-dialog-position"]) {
  if (!index.includes(`id="${id}"`) || !portableFiles.includes(`id="${id}"`)) {
    throw new Error("Preview navigation missing in hosted or portable build: " + id);
  }
}
if (!filesWorkspaceSource.includes("adjacentVisibleId(dialogIds, dialogId, step)")
  || !filesWorkspaceSource.includes("isCurrentPreview(dialogBody, revision)")
  || !portableFiles.includes("function adjacentVisibleId(ids, currentId, step)")) {
  throw new Error("Preview navigation must use the canonical visible IDs and cancel stale dialog previews.");
}
const webmcpFiles = await readFile("public/webmcp.js", "utf8");
for (const feature of ["#files-open-folder", "#files-select-visible", "#files-preview-dialog",
  "#files-search", "#files-view-grid"]) {
  if (!index.includes('id="' + feature.slice(1) + '"')) {
    throw new Error("Explorer UI is missing " + feature);
  }
}
for (const tool of ["read_file_workspace", "inspect_local_file", "select_local_files", "focus_local_file",
  "sha256_local_file", "find_duplicate_files", "list_file_capabilities",
  "par2_verify", "par2_repair", "par2_create", "list_archive_entries", "read_embedded_metadata", "analyze_audio_signal"]) {
  if (!webmcpFiles.includes('name: "' + tool + '"')) {
    throw new Error("WebMCP Files missing " + tool);
  }
}
if (!filesWorkspaceSource.includes('from "./file-store.mjs"')
  || !filesWorkspaceSource.includes('from "./file-routing.mjs"')
  || !filesWorkspaceSource.includes("createFileIngress(store, {")
  || !filesWorkspaceSource.includes('canImport: () => !openingTool')
  || !filesWorkspaceSource.includes('detail: { mode: "files" }')) {
  throw new Error("Files explorer must reuse canonical file store and tool routing.");
}
const fileRoutingSource = await readFile("public/file-routing.mjs", "utf8");
for (const event of ["docbench:open-document-file",
  "docbench:open-pdf-file", "docbench:convert-docx-file"]) {
  if (!fileRoutingSource.includes(event)) {
    throw new Error("Files action router missing " + event);
  }
}
if (!fileRoutingSource.includes('info.format === "zip" && info.signature === "zip"')
  || !fileRoutingSource.includes('info.extensionHint === "docx"')) {
  throw new Error("DOCX routing must accept verified ZIP containers.");
}
if (!filesWorkspaceSource.includes("docbench:activate-workspace")) {
  throw new Error("Files must activate the selected specialist workspace.");
}
for (const [path, event] of [
  ["public/app.js", "docbench:activate-workspace"],
  ["public/document-enhancements.mjs", "docbench:open-document-file"],
  ["public/pdf-app.mjs", "docbench:open-pdf-file"],
  ["public/docx-converter.mjs", "docbench:convert-docx-file"],
]) {
  if (!(await readFile(path, "utf8")).includes(event)) {
    throw new Error("Editor bridge missing " + event);
  }
}
const toolDispatchSource = await readFile("public/tool-dispatch.mjs", "utf8");
if (!filesWorkspaceSource.includes('from "./tool-dispatch.mjs"')
  || !toolDispatchSource.includes("await request.detail.openPromise")
  || !toolDispatchSource.includes("docbench:activate-workspace")
  || !(await readFile("public/document-enhancements.mjs", "utf8")).includes("hasUnsavedDocument()")
  || !(await readFile("public/pdf-app.mjs", "utf8")).includes("allowPdfReplacement()")
  || !(await readFile("public/docx-converter.mjs", "utf8")).includes("conversionInFlight")) {
  throw new Error("Files-to-editor actions must await safe opening, protect edits and serialize conversions.");
}

const docBridge = await readFile("public/document-enhancements.mjs", "utf8");
const appBridge = await readFile("public/app.js", "utf8");
const pdfBridge = await readFile("public/pdf-app.mjs", "utf8");
const converterBridge = await readFile("public/docx-converter.mjs", "utf8");
for (const [source, pattern, label] of [
  [docBridge, /document\.addEventListener\("docbench:open-document-file",[\s\S]{0,300}?confirmDocumentReplacement\(\)/, "Files text open"],
  [docBridge, /fileInput\.addEventListener\("change",[\s\S]{0,250}?confirmDocumentReplacement\(\)/, "Text file input"],
  [docBridge, /dropZone\.addEventListener\("drop",[\s\S]{0,300}?confirmDocumentReplacement\(\)/, "Text drop"],
  [docBridge, /openButton\.addEventListener\("click",[\s\S]{0,1300}?confirmDocumentReplacement\(\)/, "Native text picker"],
  [docBridge, /newButton\.addEventListener\("click",[\s\S]{0,160}?confirmDocumentReplacement\(\)/, "New document"],
  [appBridge, /async function mergeQueuedFiles\(\) \{[\s\S]{0,450}?docbench:confirm-document-replace/, "Text merge"],
  [pdfBridge, /document\.addEventListener\("docbench:open-pdf-bytes",[\s\S]{0,350}?cancelled: true/, "Converted PDF cancellation"],
  [converterBridge, /if \(conversionInFlight\)[\s\S]{0,180}?already running/, "Single-flight DOCX conversion"],
]) {
  if (!pattern.test(source)) throw new Error("Document safety wiring missing: " + label);
}

const app = await readFile("public/app.js", "utf8");
const documentEnhancements = await readFile(
  "public/document-enhancements.mjs",
  "utf8",
);
const documentFormats = await readFile("public/document-formats.js", "utf8");
if (documentEnhancements.includes("innerHTML")) {
  throw new Error("Rich document preview must not inject rendered HTML.");
}
for (const capability of [
  "showOpenFilePicker",
  "showSaveFilePicker",
  "createWritable",
  "writable.abort",
]) {
  if (!documentEnhancements.includes(capability)) {
    throw new Error(`Document workspace is missing ${capability} support.`);
  }
}
for (const saveGuard of [
  "function canWriteHandle(handle)",
  'typeof handle.createWritable === "function"',
  'state.handle = canWriteHandle(handle) ? handle : null',
  'saveButton.textContent = directSave ? "Save" : nativeSaveSupported ? "Save as…" : "Download"',
  "downloadButton.hidden = !directSave && !nativeSaveSupported",
  "This browser cannot overwrite the opened file",
]) {
  if (!documentEnhancements.includes(saveGuard)) {
    throw new Error(`Document save fallback is missing guard: ${saveGuard}`);
  }
}
if (!app.includes("textFormats.detectFormat(name, text)")
  || !documentEnhancements.includes("textFormats.detectFormat(name, text)")) {
  throw new Error("Document open paths must share content-aware format detection.");
}
if (!documentEnhancements.includes("printDocument")
  || !documentEnhancements.includes('document.body.dataset.printWorkspace = "document"')) {
  throw new Error("Document workspace is missing local print support.");
}
for (const mergeControllerGuard of [
  'import("./document-merge.mjs")',
  "queueMergeFiles",
  "mergeDocuments",
  "isMergeFilename",
  "mergeFamilyForFilename",
  "mergeQueuedFiles",
  "mergeFilesInput.multiple = !ANDROID",
  "mergeNowButton.hidden = ANDROID || mergeQueue.length < 2",
  "if (ANDROID && mergeQueue.length >= 2) await mergeQueuedFiles()",
  "MAX_MERGE_FILES = 100",
  "MAX_MERGE_BYTES = 64 * 1024 * 1024",
  "docbench:primary-document-state",
]) {
  if (!app.includes(mergeControllerGuard)) {
    throw new Error(`Primary document controller is missing merge guard: ${mergeControllerGuard}`);
  }
}
if (!documentEnhancements.includes("docbench:primary-document-state")) {
  throw new Error("Enhanced document state must follow the primary merge controller.");
}
if (documentEnhancements.includes("queueMergeFiles")
  || documentEnhancements.includes("mergeSelectedFiles")) {
  throw new Error("Text merge must stay in the primary document controller.");
}

for (const jsonCapability of [
  "renderJsonlTree",
  "normalizeJson5",
  "repairJsonDocument",
  "rewriteJsonWhitespace",
  'allowTrailingComma: true',
  "disallowComments: !allowComments",
]) {
  if (!documentEnhancements.includes(jsonCapability)) {
    throw new Error(`JSON-family support is missing: ${jsonCapability}`);
  }
}
if (!documentEnhancements.includes("MAX_TREE_NODES")) {
  throw new Error("Structured previews must keep a bounded tree renderer.");
}
if (!documentEnhancements.includes("textFormats.findXmlParserError(doc)")
  || !documentFormats.includes('getElementsByTagNameNS?.("*", "parsererror")')) {
  throw new Error("XML parser errors must detect Chromium's embedded parsererror shapes.");
}
if (!/for \(const attribute of node\.attributes\) \{\r?\n\s*if \(nodes >= MAX_TREE_NODES\)/.test(documentEnhancements)) {
  throw new Error("XML attributes must count against the tree node budget.");
}
if (!documentEnhancements.includes("source.slice(node.offset, node.offset + node.length)")) {
  throw new Error("JSON tree preview must preserve source scalar lexemes.");
}
if (documentEnhancements.includes("JSON.parse(editor.value)")) {
  throw new Error("JSON tree preview must not coerce source numbers through JSON.parse.");
}
const fallbackFunction = documentEnhancements.match(
  /async function syncFallbackFile\(file, revision\) \{([\s\S]*?)\n\}/,
)?.[1] || "";
if (
  !fallbackFunction
  || /catch \{[\s\S]*?state\.handle = null/.test(fallbackFunction)
  || !fallbackFunction.includes("editor.value = normalizeEol(raw)")
  || !fallbackFunction.includes("state.documentRevision !== revision")
) {
  throw new Error("Fallback reads must stay revision-safe and replace the editor only after success.");
}
if (!/fileInput\.addEventListener\("change", \(event\) => \{[\s\S]*?event\.stopImmediatePropagation\(\)[\s\S]*?\}, true\);/.test(documentEnhancements)) {
  throw new Error("Fallback file input must intercept the legacy async open handler.");
}
for (const fidelityGuard of [
  "renderYamlTree",
  "parseEvents",
  "eventsToAst",
  "mergeTag",
  "timestampTag",
  "currentDocumentSnapshot",
  "documentRevision",
  "StaleDocumentError",
  "markdownBudget",
  "appendMarkdownLimit",
  "loadNativeHandle(handle, revision)",
  "syncFallbackFile(file, revision)",
  "appendEmptyDocument",
  "normalizeYamlTag",
  "`Key ${index + 1}`",
  "preservesXmlSpace",
  "PROCESSING_INSTRUCTION_NODE",
  "DOCUMENT_TYPE_NODE",
  'statusBadge.dataset.formatResult === "failed"',
]) {
  if (!documentEnhancements.includes(fidelityGuard)) {
    throw new Error(`Structured preview is missing fidelity guard: ${fidelityGuard}`);
  }
}

const pdfCore = await readFile("public/pdf-core.mjs", "utf8");
for (const metadataCoreGuard of [
  "readPdfMetadata",
  "replacePdfMetadata",
  "normalizePdfMetadata",
  "updateMetadata: false",
  'pdfDocument.setKeywords([String(changes.keywords ?? "")])',
  "deleteInfoKey",
  "decodeXmpBytes",
  "extractPreservableXmpExtensions",
  "readPdfAttachments",
  "replacePdfAttachments",
  "verifyPdfAttachments",
  "MAX_ATTACHMENT_TREE_NODES",
]) {
  if (!pdfCore.includes(metadataCoreGuard)) {
    throw new Error(`PDF metadata core is missing guard: ${metadataCoreGuard}`);
  }
}

const pdfToDocx = await readFile("public/pdf-to-docx.mjs", "utf8");
for (const docxGuard of [
  "convertPdfStateToDocx",
  "w:bookmarkStart",
  "Heading${heading.depth}",
  "getTextContent",
  "zipSync",
]) {
  if (!pdfToDocx.includes(docxGuard)) {
    throw new Error(`PDF to DOCX converter is missing guard: ${docxGuard}`);
  }
}

const pdfApp = await readFile("public/pdf-app.mjs", "utf8");
const docxConverter = await readFile("public/docx-converter.mjs", "utf8");
for (const docxGuard of [
  "MAX_DOCX_BYTES = 32 * 1024 * 1024",
  "WebAssembly.compile",
  "convertToPdf",
  "docbench:open-pdf-bytes",
]) {
  if (!docxConverter.includes(docxGuard)) {
    throw new Error(`DOCX converter is missing guard: ${docxGuard}`);
  }
}
if (!pdfApp.includes("docbench:open-pdf-bytes") || !pdfApp.includes("countOutlineItems")) {
  throw new Error("PDF workspace is missing the DOCX conversion bridge.");
}
if (!pdfApp.includes("openPdfToPrint")
  || !pdfApp.includes("buildPdfOutput(snapshot, snapshot.plan, snapshot.outline)")
  || !pdfApp.includes("URL.revokeObjectURL(url)")) {
  throw new Error("PDF workspace is missing verified print-ready export support.");
}

for (const exportGuard of [
  "extractSelectedPage",
  "splitAllPages",
  "ZipPassThrough",
  "remapOutlineToPagePlan(snapshot.outline, snapshot.plan, plan)",
  "await verifyOutput(finalBytes, plan.length, outline, snapshot.metadata, snapshot.metadataChanges, snapshot.attachments)",
  "state.exporting",
  "currentMetadataChanges",
  "metadataChanges",
  "replacePdfMetadata",
  "expectedMetadata",
  "mergePdfAttachmentSets",
  "replacePdfAttachments",
  "snapshot.attachments",
]) {
  if (!pdfApp.includes(exportGuard)) {
    throw new Error(`PDF split/extract is missing guard: ${exportGuard}`);
  }
}

const workerSource = await readFile("src/index.ts", "utf8");
const wrangler = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
if (wrangler.assets?.not_found_handling !== "404-page") {
  throw new Error("Doc Bench must return real 404 responses for unknown paths.");
}
if (!workerSource.includes('type="text/plain"')) {
  throw new Error("Doc Bench HTTP llms.txt alternate discovery header is missing.");
}
if (!workerSource.includes('const isHtml = asset.ok && headers.get("content-type")?.includes("text/html")')) {
  throw new Error("Discovery headers must be limited to successful HTML assets.");
}

const html = await readFile("public/index.html", "utf8");
for (const mergeUiGuard of [
  'id="merge-files-button"',
  'id="merge-files-input"',
  'id="merge-now-button"',
  '>Merge selected</button>',
  'id="merge-files-feedback"',
]) {
  if (!html.includes(mergeUiGuard)) {
    throw new Error(`Doc Bench text merge UI is missing guard: ${mergeUiGuard}`);
  }
}
for (const inputId of ["file-input", "merge-files-input"]) {
  const inputTag = html.match(new RegExp(`<input[^>]*id=["']${inputId}["'][^>]*>`, "i"))?.[0];
  if (!inputTag) throw new Error(`Doc Bench file input is missing: ${inputId}`);
  if (/\saccept\s*=/i.test(inputTag)) {
    throw new Error(`Doc Bench file input must not filter by extension or MIME type: ${inputId}`);
  }
}
for (const formatUiGuard of [
  'option value="ini"',
  'option value="shell"',
  'option value="powershell"',
  'option value="batch"',
  'option value="env"',
  'option value="playlist"',
  'option value="config"',
  '/document-formats.js',
]) {
  if (!html.includes(formatUiGuard)) {
    throw new Error(`Doc Bench extended text format UI is missing guard: ${formatUiGuard}`);
  }
}
for (const jsonUiGuard of [
  'option value="jsonc"',
  'option value="json5"',
  'option value="jsonl"',
  'id="minify-button"',
  'id="repair-button"',
  '/document-runtimes.js',
]) {
  if (!html.includes(jsonUiGuard)) {
    throw new Error(`Doc Bench JSON UI is missing guard: ${jsonUiGuard}`);
  }
}

if (!html.includes('id="pdf-to-docx-button"')) {
  throw new Error("Doc Bench PDF to DOCX control is missing.");
}

for (const printUiGuard of ["print-button", "pdf-print-button"]) {
  if (!html.includes(printUiGuard)) {
    throw new Error(`Doc Bench print UI is missing guard: ${printUiGuard}`);
  }
}
const styles = await readFile("public/styles.css", "utf8");
if (!styles.includes("@media print") || !styles.includes('body[data-print-workspace="document"]')) {
  throw new Error("Document print stylesheet is missing.");
}

for (const docxUiGuard of [
  'id="docx-to-pdf-button"',
  'id="docx-to-pdf-input"',
  '/docx-converter.mjs',
]) {
  if (!html.includes(docxUiGuard)) {
    throw new Error(`Doc Bench DOCX UI is missing guard: ${docxUiGuard}`);
  }
}

for (const metadataUiGuard of [
  "pdf-metadata-panel",
  "pdf-meta-title",
  "pdf-meta-author",
  "pdf-meta-subject",
  "pdf-meta-keywords",
  "pdf-meta-creator",
  "pdf-meta-producer",
  "pdf-meta-created",
  "pdf-meta-modified",
  "pdf-metadata-reset",
  "pdf-attachments-panel",
  "pdf-attachment-input",
  "pdf-attachment-add",
  "pdf-attachments-state",
]) {
  if (!html.includes(metadataUiGuard)) {
    throw new Error(`PDF metadata UI is missing guard: ${metadataUiGuard}`);
  }
}

if (!html.includes('rel="alternate" type="text/markdown" href="/index.md"')) {
  throw new Error("Doc Bench Markdown alternate is missing.");
}
if (!html.includes('rel="alternate" type="text/plain" href="/llms.txt"')) {
  throw new Error("Doc Bench llms.txt alternate discovery link is missing.");
}
if (!html.includes('rel="describedby" href="/llms.txt"')) {
  throw new Error("Doc Bench llms.txt describedby link is missing.");
}
if (!html.includes('application/ld+json')) {
  throw new Error("Doc Bench JSON-LD metadata is missing.");
}
const robots = await readFile("public/robots.txt", "utf8");
if (!robots.includes("Content-Signal: ai-train=yes, search=yes, ai-input=yes")) {
  throw new Error("Doc Bench robots Content-Signal policy is missing.");
}
const llms = await readFile("public/llms.txt", "utf8");
const llmsFull = await readFile("public/llms-full.txt", "utf8");
if (!llms.includes("https://docbench.bartek.lol/index.md") || !llms.includes("/llms-full.txt")) {
  throw new Error("Doc Bench llms.txt v2 resources are incomplete.");
}
if (!llmsFull.startsWith("# Doc Bench full documentation")) {
  throw new Error("Doc Bench llms-full.txt is missing its H1.");
}
if (!llms.includes("\n- Smart-merge JSON/JSONC") || !llmsFull.includes("\n## Smart JSON merge\n")) {
  throw new Error("Doc Bench LLM guides are missing properly formatted smart-merge sections.");
}

const portable = await readFile("public/portable.html", "utf8");
const resourceHtml = portable.replace(
  /(<script\b[^>]*>)[\s\S]*?<\/script>/gi,
  "$1</script>",
);
const resourceUrls = [];
for (const match of resourceHtml.matchAll(/<(?:script|link|img|source|iframe)\b[^>]*\b(?:src|href)=["']([^"']+)["'][^>]*>/gi)) {
  resourceUrls.push(match[1]);
}
for (const leaked of [
  "/vendor/",
  "/fonts/",
  "/app.js",
  "/document-enhancements.mjs",
  "/document-formats.js",
  "/document-merge.mjs",
  "/text-inspector.js",
  "/text-inspector-core.js",
  "/text-repair-core.js",
  "webmcp-lifecycle.js",
  "/webmcp-lifecycle.js",
  "webmcp.js",
  "/webmcp.js",
  "/pdf-app.mjs",
  "/pdf-core.mjs",
  "/pdf-to-docx.mjs",
  "/fonts.css",
  "/styles.css",
  "/document-enhancements.css",
]) {
  if (resourceUrls.some((url) => url.startsWith(leaked))) {
    throw new Error(`Portable build still references ${leaked}`);
  }
}
if (portable.includes('./vendor/jsonc-parser/impl/parser.js')) {
  throw new Error("Portable build still references the external JSON parser module.");
}
if (resourceUrls.some((url) => /^https?:\/\//i.test(url))) {
  throw new Error("Portable build must not load third-party resources");
}
if (!portable.includes("Space Grotesk") || !portable.includes("Space Mono")) {
  throw new Error("Portable build is missing embedded Bench fonts");
}
if (!portable.includes("jsyaml")) throw new Error("Portable build is missing YAML runtime");
if (!portable.includes("marked")) throw new Error("Portable build is missing Markdown runtime");
if (!portable.includes("JSON5")) throw new Error("Portable build is missing JSON5 runtime");
if (!portable.includes("JSONRepair")) throw new Error("Portable build is missing JSON repair runtime");
if (!portable.includes("parseTree")) throw new Error("Portable build is missing JSON tree runtime");
if (!portable.includes("DocBenchTextFormats") || !portable.includes("Playlist / M3U8")) {
  throw new Error("Portable build is missing extended text format support.");
}
if (!portable.includes("Text safety inspection") || !portable.includes("inspect-button")
  || !portable.includes("DocBenchTextRepair") || !portable.includes("inspect-preview-repairs")) {
  throw new Error("Portable build is missing text inspector and repair support.");
}
for (const toolName of ["read_document", "set_document_text", "validate_document", "format_document",
  "inspect_document", "preview_document_repairs", "sha256_local_file", "find_duplicate_files"]) {
  if (!portable.includes(`name: "${toolName}"`)) {
    throw new Error(`Portable build is missing WebMCP tool: ${toolName}`);
  }
}
if (!portable.includes("showSaveFilePicker") || !portable.includes("createWritable")) {
  throw new Error("Portable build is missing direct-save support");
}
for (const portableMergeGuard of [
  "mergeDocuments",
  "isMergeFilename",
  "merge-files-button",
  "later files won",
]) {
  if (!portable.includes(portableMergeGuard)) {
    throw new Error(`Portable build is missing document merge bridge: ${portableMergeGuard}`);
  }
}
if (!portable.includes("__docbenchDocxAssets") || !portable.includes("convertToPdf")) {
  throw new Error("Portable build is missing DOCX conversion runtime.");
}
if (!portable.includes("PDFLib")) throw new Error("Portable build is missing PDF mutation runtime");
if (!portable.includes("convertPdfStateToDocx")) {
  throw new Error("Portable build is missing PDF to DOCX conversion support");
}
if (!portable.includes("ZipPassThrough")) throw new Error("Portable build is missing ZIP runtime");
if (!portable.includes("pdf-meta-title") || !portable.includes("replacePdfMetadata")) {
  throw new Error("Portable build is missing PDF metadata editor support");
}
if (!portable.includes("pdf-attachment-add") || !portable.includes("replacePdfAttachments")) {
  throw new Error("Portable build is missing PDF attachment editor support");
}
if (!portable.includes("__docbenchPdfAssets")) {
  throw new Error("Portable build is missing embedded PDF runtime assets");
}
const portableSize = (await stat("public/portable.html")).size;
if (portableSize >= 24 * 1024 * 1024) {
  throw new Error("Portable Doc Bench exceeds the Cloudflare per-asset safety margin.");
}
console.log(`Doc Bench static checks passed (${(portableSize / 1024 / 1024).toFixed(1)} MiB portable).`);
