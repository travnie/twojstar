import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import { qoiAllOps, qoiFixture } from "./qoi-fixture.mjs";
import { paxRecord, tarFixture, tarRecord } from "./tar-fixture.mjs";
import { isoDirectory, isoDirectoryRecord, isoFixture, isoText } from "./iso-fixture.mjs";
import { sevenzFixture, sevenzEdgeFixtures, rarFixtures } from "./archive-fixture.mjs";
import { videoFixtures } from "./video-fixture.mjs";
import { framedAudioFixtures, mp3TaggedFixture } from "./framed-audio-fixture.mjs";
import { aacMp4Fixtures } from "./aac-mp4-fixture.mjs";
import { mp3CrcFixtures, vbriFixture } from "./mp3-crc-fixture.mjs";
import { signalWaveFixture, stereoFlacMd5Fixture } from "./audio-signal-fixture.mjs";

const portable = (await readFile(new URL("../public/portable.html", import.meta.url), "utf8"))
  .replace("<body>", `<body><script>
    globalThis.showSaveFilePicker = undefined;
    globalThis.testWebMcpTools = new Map();
    Object.defineProperty(document, "modelContext", {
      value: { registerTool: tool => testWebMcpTools.set(tool.name, tool) },
    });
  </script>`);
const browserTar = tarFixture(
  tarRecord("./docs/readme.html", "<img src=x>", { gnu: true }),
  tarRecord("./docs/link", "", { type: "2", gnu: true }),
);
const paxName = "résumé-".repeat(18) + "readme.html";
const browserPax = tarFixture(
  tarRecord("PaxHeader", paxRecord("mtime", "123.5"), { type: "g" }),
  tarRecord("PaxHeader", paxRecord("path", "docs/" + paxName), { type: "x" }),
  tarRecord("fallback.html", "<img src=x>"),
);
const browserGzip = gzipSync(browserPax);
const badBrowserGzip = Buffer.from(browserGzip);
badBrowserGzip[badBrowserGzip.length - 8] ^= 1;
const browserIso = isoFixture({
  rootRecords: [
    isoDirectoryRecord({ extent: 21, size: 2048, flags: 0x02, name: "DOCS" }),
    isoDirectoryRecord({ extent: 22, size: 5, name: "README.TXT;1" }),
  ],
  files: new Map([
    [21, isoDirectory(
      isoDirectoryRecord({ extent: 21, size: 2048, flags: 0x02, name: [0] }),
      isoDirectoryRecord({ extent: 20, size: 2048, flags: 0x02, name: [1] }),
      isoDirectoryRecord({ extent: 23, size: 11, name: "INNER.TXT;1" }),
    )],
    [22, isoText("hello")],
    [23, isoText("<img src=x>")],
  ]),
});
const harness = `<!doctype html><html data-result="pending"><body>
<iframe id="app" src="/app" width="320" height="460"></iframe>
<img src="/test-pending" alt="" hidden>
<script>
const frame = document.getElementById("app");
frame.addEventListener("load", async () => {
  try {
    const doc = frame.contentDocument;
    const editor = doc.getElementById("editor");
    const format = doc.getElementById("format-select");
    const preview = doc.getElementById("preview");
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const win = frame.contentWindow;
    const inspect = doc.getElementById("files-inspect-open");
    const inspector = doc.getElementById("files-inspector");
    const sheet = doc.getElementById("files-inspector-sheet");
    const closeInspector = doc.getElementById("files-inspect-close");
    const inspectionStatus = doc.getElementById("files-status");
    if (!inspect.disabled || inspector.parentElement !== sheet) throw Error("Mobile inspector not initialized");
    if (!inspectionStatus.closest("#files-preview-summary")) throw Error("Inspection status hidden behind closed sheet");
    const fixture = new win.File(["sample"], "notes.txt", { type: "text/plain" });
    const virtualPath = "long-folder-name/".repeat(38) + fixture.name;
    Object.defineProperty(fixture, "webkitRelativePath", { value: virtualPath });
    const imported = win.DocBenchFiles.importFile(fixture);
    if (!imported.ok) throw Error("Could not import mobile inspector fixture");
    const checkbox = doc.querySelector("#files-list .files-checkbox");
    checkbox.focus();
    checkbox.click();
    if (checkbox.checked || doc.activeElement !== checkbox || !checkbox.isConnected) {
      throw Error("Toggling file selection replaced the focused checkbox");
    }
    checkbox.click();
    if (!checkbox.checked) throw Error("Could not reselect the imported file");
    const tool = doc.getElementById("files-open-tool");
    for (let i = 0; i < 30 && tool.hidden; i++) await wait(40);
    inspect.click();
    if (!sheet.open || doc.activeElement !== closeInspector
      || !sheet.textContent.includes("notes.txt")
      || !sheet.contains(inspectionStatus)
      || Math.abs(sheet.getBoundingClientRect().bottom - win.innerHeight) > 1) {
      throw Error("File details did not open at the bottom with the active file's metadata");
    }
    if (!sheet.querySelector("#files-metadata").textContent.includes(virtualPath)) {
      throw Error("Full path missing from displayed metadata");
    }
    tool.scrollIntoView({ block: "center" });
    const box = tool.getBoundingClientRect();
    if (doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) !== tool) {
      throw Error("File details header overlaps the text tool action");
    }
    closeInspector.click();
    if (sheet.open || doc.activeElement !== inspect) throw Error("Closing file details did not restore focus");

    inspect.click();
    const documentWorkspace = doc.getElementById("document-workspace");
    if (!sheet.open || tool.disabled || tool.hidden) throw Error("Text tool unavailable after resizing back to mobile");
    const loaded = new Promise(resolve => {
      doc.addEventListener("docbench:open-document-file", (event) => {
        queueMicrotask(() => resolve(event.detail.openPromise));
      }, { once: true });
    });
    let sheetOpenAtActivation;
    doc.addEventListener("docbench:activate-workspace", () => {
      sheetOpenAtActivation = sheet.open;
    }, { once: true });
    tool.click();
    const result = await loaded;
    if (!result?.ok || documentWorkspace.hidden || sheetOpenAtActivation !== false || editor.value !== "sample") {
      throw Error("File details could not hand off to Text editor: " + JSON.stringify({
        result, workspaceHidden: documentWorkspace.hidden, sheetOpenAtActivation, text: editor.value,
      }));
    }
    format.value = "xml";
    editor.value = '<root attr="&quot;"><script xmlns="http://www.w3.org/1999/xhtml">globalThis.xmlProbeExecuted=true;<\\/script><![CDATA[<img src=x onerror="globalThis.xmlProbeExecuted=true">]]>&amp;</root>';
    format.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }));
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    for (let i = 0; i < 50 && !preview.querySelector(".xml-node"); i++) await wait(100);
    if (!preview.querySelector(".xml-node")) throw Error("XML tree missing");
    if (!preview.textContent.includes("<root>") || !preview.textContent.includes("attr=")
        || !preview.textContent.includes("<img") || !preview.textContent.includes("&")) {
      throw Error("XML source text missing");
    }
    if (preview.querySelector("script,img,svg") || frame.contentWindow.xmlProbeExecuted) {
      throw Error("XML content became active markup");
    }

    editor.value = "<root><unclosed></root>";
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    for (let i = 0; i < 50 && !doc.getElementById("status-badge").classList.contains("bad"); i++) await wait(100);
    if (!doc.getElementById("status-badge").classList.contains("bad")) {
      throw Error("Malformed XML not flagged · class=" + doc.getElementById("status-badge").className);
    }

    format.value = "svg";
    format.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }));
    editor.value = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>globalThis.svgProbeExecuted=true;<\\/script><circle cx="5" cy="5" r="4"/></svg>';
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    for (let i = 0; i < 50 && !preview.querySelector(".svg-preview-image"); i++) await wait(100);
    const svgImage = preview.querySelector(".svg-preview-image");
    if (!svgImage || !svgImage.src.startsWith("blob:")) throw Error("SVG graphic preview missing");
    if (!preview.querySelector(".xml-node")) throw Error("SVG XML tree missing");
    if (preview.querySelector("script,iframe,object,embed")) throw Error("SVG preview injected active markup");
    if (!doc.getElementById("status-badge").textContent.includes("rendered")) {
      throw Error("SVG preview did not report a rendered valid state");
    }
    editor.value = "<svg><unclosed></svg>";
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    for (let i = 0; i < 50 && !doc.getElementById("status-badge").classList.contains("bad"); i++) await wait(100);
    const svgBadge = doc.getElementById("status-badge");
    if (!svgBadge.classList.contains("bad")) {
      throw Error("Malformed SVG not flagged · class=" + svgBadge.className
        + " · text=" + svgBadge.textContent + " · format=" + format.value
        + " · editor=" + editor.value.slice(0, 60)
        + " · preview=" + preview.textContent.slice(0, 150));
    }
    editor.value = "<root/>";
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    for (let i = 0; i < 50 && !preview.textContent.includes("Root element is not"); i++) await wait(100);
    if (!preview.textContent.includes("Root element is not")) throw Error("Non-SVG root not rejected");

    format.value = "toml";
    format.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }));
    editor.value = 'title = "Workshop"\\n\\n[owner]\\nname = "Bartek"\\n';
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    for (let i = 0; i < 50 && !preview.querySelector(".tree-node"); i++) await wait(100);
    if (!preview.textContent.includes("owner") || !preview.textContent.includes("Bartek")) {
      throw Error("TOML tree preview missing: " + preview.textContent.slice(0, 200));
    }
    editor.value = "key = ";
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    for (let i = 0; i < 50 && !doc.getElementById("status-badge").classList.contains("bad"); i++) await wait(100);
    if (!doc.getElementById("status-badge").classList.contains("bad")) throw Error("Invalid TOML not flagged");

    const save = doc.getElementById("save-button");
    const copy = doc.getElementById("download-button");
    if (save.textContent !== "Download" || !copy.hidden) throw Error("Duplicate Download actions");
    const more = doc.getElementById("document-more");
    more.querySelector("summary").click();
    const actions = more.querySelector(".document-more-actions").getBoundingClientRect();
    if (!more.open || actions.left < 0 || actions.right > frame.contentWindow.innerWidth) {
      throw Error("More menu clipped at 320px");
    }
    doc.getElementById("wrap-editor-button").click();
    await wait(0);
    if (more.open || frame.contentWindow.getComputedStyle(editor).whiteSpace !== "pre") {
      throw Error("Wrap toggle did not update the editor and close the menu");
    }

    editor.value = "a. b A. c a.";
    editor.setSelectionRange(0, 0);
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    doc.getElementById("find-toggle").click();
    const find = doc.getElementById("find-query");
    const setQuery = (value) => {
      find.value = value;
      find.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    };
    const enterFind = () => find.dispatchEvent(new frame.contentWindow.KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true,
    }));
    const next = doc.getElementById("find-next");
    setQuery("a.");
    enterFind();
    if (editor.selectionStart !== 0 || editor.selectionEnd !== 2) throw Error("Find did not select the exact match");
    enterFind();
    if (doc.activeElement !== find || editor.selectionStart !== 5 || editor.value !== "a. b A. c a."
      || doc.getElementById("editor-match-highlight").hidden) {
      throw Error("Repeated Find must keep focus and reveal the next match without editing");
    }
    more.querySelector("summary").click();
    doc.getElementById("wrap-editor-button").click();
    await wait(0);
    doc.getElementById("replace-value").value = "replacement";
    doc.getElementById("replace-one").click();
    if (editor.value !== "a. b A. c a." || doc.getElementById("editor-match-highlight").hidden) {
      throw Error("Replace must reveal a hidden match again after wrapping changes");
    }
    doc.getElementById("find-match-case").click();
    doc.getElementById("replace-value").value = "$&";
    doc.getElementById("replace-all").click();
    if (editor.value !== "$& b A. c $&") throw Error("Replace all lost case or literal replacement");
    doc.getElementById("undo-button").click();
    if (editor.value !== "a. b A. c a.") throw Error("Replace all was not a single undo step");

    doc.getElementById("find-match-case").click();
    editor.setSelectionRange(0, 0);
    doc.getElementById("replace-value").value = "a.";
    doc.getElementById("replace-one").click();
    if (editor.value !== "a. b A. c a." || editor.selectionEnd !== 2) {
      throw Error("Replace must reveal an unselected match before editing");
    }
    doc.getElementById("replace-one").click();
    doc.getElementById("replace-one").click();
    if (editor.value !== "a. b a. c a.") throw Error("Replace stalled on an unchanged match");
    editor.setSelectionRange(4, 4);
    doc.getElementById("replace-value").value = "long";
    doc.getElementById("replace-all").click();
    if (editor.value !== "long b long c long" || editor.selectionStart !== 6) {
      throw Error("Replace all did not remap the caret");
    }

    format.value = "json";
    format.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }));
    editor.value = '{"a" : 1}';
    editor.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    setQuery('":');
    if (!next.disabled) throw Error("Unexpected match before Minify");
    doc.getElementById("minify-button").click();
    if (next.disabled) throw Error("Find did not refresh after Minify");

    document.documentElement.dataset.stage = "zip-index";
    const source = "<img src=x>";
    const payload = "CRC fixture";
    const zip = win.fflate.zipSync({
      "docs/readme.html": win.fflate.strToU8(source),
      "docs/corrupt.txt": [win.fflate.strToU8(payload), { level: 0 }],
      "docs/pixel.png": win.Uint8Array.from(win.atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AOBEOP8FwAJc8vdILQAAAABJRU5ErkJggg=="
      ), char => char.charCodeAt(0)),
    });
    // Locate the stored payload by bytes, independent of UTF-8 replacement.
    const payloadBytes = win.fflate.strToU8(payload);
    const index = zip.findIndex((byte, offset) =>
      byte === payloadBytes[0] && payloadBytes.every((value, i) => zip[offset + i] === value));
    if (index < 0) throw Error("Missing stored ZIP fixture payload");
    zip[index] ^= 1;
    const filesPreview = doc.getElementById("files-preview");
    const until = (ready) => ready() ? Promise.resolve() : new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        observer.disconnect();
        reject(Error("Timed out at " + document.documentElement.dataset.stage + ": " + filesPreview.textContent.slice(0, 500)));
      }, 12000);
      const observer = new win.MutationObserver(() => {
        if (!ready()) return;
        clearTimeout(timer);
        observer.disconnect();
        resolve();
      });
      observer.observe(filesPreview, { childList: true, subtree: true, attributes: true });
    });
    const original = new win.File([zip], "preview.zip", { type: "application/zip" });
    const archive = win.DocBenchFiles.importFile(original);
    if (!archive.ok) throw Error("Could not import ZIP preview fixture");
    const folderSelector = 'button[aria-label="Open ZIP folder docs"]';
    await until(() => filesPreview.querySelector(folderSelector));
    filesPreview.querySelector(folderSelector).click();
    const openEntry = filesPreview.querySelector('button[aria-label="Preview entry: readme.html"]');
    const keepChecked = filesPreview.querySelector('input[aria-label="Select ZIP entry readme.html"]');
    keepChecked.click();
    document.documentElement.dataset.stage = "zip-text";
    openEntry.click();
    const entry = filesPreview.querySelector(".files-zip-entry-preview");
    await until(() => entry.querySelector('[role="status"]').textContent === "CRC-32 verified");
    if (entry.querySelector(".files-text").textContent !== source || entry.querySelector("img")) {
      throw Error("ZIP entry was not previewed as inert source");
    }
    entry.querySelector("button").click();
    if (!entry.hidden || !keepChecked.checked || doc.activeElement !== openEntry) {
      throw Error("Back to ZIP lost selection or focus");
    }
    document.documentElement.dataset.stage = "zip-crc";
    filesPreview.querySelector('button[aria-label="Preview entry: corrupt.txt"]').click();
    await until(() => entry.querySelector('[role="status"]').textContent.includes("CRC-32 mismatch"));
    if (entry.querySelector(".files-zip-entry-preview-body").childElementCount) {
      throw Error("Preview published bytes from a corrupt ZIP entry");
    }

    entry.querySelector("button").click();
    filesPreview.querySelector('button[aria-label="Preview entry: pixel.png"]').click();
    await until(() => entry.querySelector('[role="status"]').textContent === "CRC-32 verified");
    const image = entry.querySelector("img");
    document.documentElement.dataset.stage = "zip-image";
    await image.decode();
    if (image.naturalWidth !== 1) throw Error("ZIP image did not decode");
    const mediaUrl = image.src;
    const revoke = win.URL.revokeObjectURL;
    let revokedMedia = false;
    win.URL.revokeObjectURL = (url) => {
      if (url === mediaUrl) revokedMedia = true;
      revoke(url);
    };
    try {
      entry.querySelector("button").click();
      if (!revokedMedia || entry.querySelector("img")) throw Error("ZIP media preview was not released");
    } finally {
      win.URL.revokeObjectURL = revoke;
    }
    const originalSlice = original.slice.bind(original);
    let releaseRead;
    original.slice = (start, end) => {
      const part = originalSlice(start, end);
      const bytes = zip.slice(start, end).buffer;
      part.arrayBuffer = () => releaseRead ? Promise.resolve(bytes) : new Promise(resolve => {
        releaseRead = () => resolve(bytes);
      });
      return part;
    };
    document.documentElement.dataset.stage = "zip-cancel";
    openEntry.click();
    if (!releaseRead) throw Error("ZIP preview did not start reading");
    win.DocBenchFiles.importFile(new win.File([zip], "replacement.zip", { type: "application/zip" }));
    await until(() => filesPreview.querySelector(folderSelector));
    filesPreview.querySelector(folderSelector).click();
    const newTrigger = filesPreview.querySelector('button[aria-label="Preview entry: readme.html"]');
    document.documentElement.dataset.stage = "zip-replacement";
    releaseRead();
    await until(() => !newTrigger.disabled);
    if (!filesPreview.querySelector(".files-zip-entry-preview").hidden) {
      throw Error("Canceled ZIP preview leaked into a replacement archive");
    }

    document.documentElement.dataset.stage = "tar-index";
    const decodeFixture = data => win.Uint8Array.from(win.atob(data), char => char.charCodeAt(0));
    const tar = decodeFixture("${browserTar.toString("base64")}");
    win.DocBenchFiles.importFile(new win.File([tar], "sample.tar", { type: "application/x-tar" }));
    const tarFolder = 'button[aria-label="Open TAR folder docs"]';
    await until(() => filesPreview.querySelector(tarFolder));
    filesPreview.querySelector(tarFolder).click();
    const openTarEntry = filesPreview.querySelector('button[aria-label="Preview entry: readme.html"]');
    if (!openTarEntry || filesPreview.querySelector(".files-zip-list").textContent.includes("link")) {
      throw Error("TAR regular file missing or a link was exposed");
    }
    openTarEntry.click();
    const tarEntry = filesPreview.querySelector(".files-zip-entry-preview");
    await until(() => tarEntry.querySelector('[role="status"]').textContent === "TAR header checked");
    if (tarEntry.querySelector(".files-text")?.textContent !== source || tarEntry.querySelector("img")) {
      throw Error("TAR entry was not previewed as inert source");
    }
    tarEntry.querySelector("button").click();
    if (!tarEntry.hidden || doc.activeElement !== openTarEntry) throw Error("Back to TAR lost focus");

    document.documentElement.dataset.stage = "iso-index";
    const iso = decodeFixture("${Buffer.from(browserIso).toString("base64")}");
    win.DocBenchFiles.importFile(new win.File([iso], "sample.iso", { type: "application/x-iso9660-image" }));
    const isoFolder = 'button[aria-label="Open ISO 9660 folder DOCS"]';
    await until(() => filesPreview.querySelector(isoFolder));
    if (!filesPreview.textContent.includes("ISO 9660 checks volume descriptors only")) {
      throw Error("ISO integrity note missing");
    }
    if (!filesPreview.querySelector('button[aria-label="Preview entry: README.TXT"]')) {
      throw Error("ISO root file missing");
    }
    filesPreview.querySelector(isoFolder).click();
    const openIsoEntry = filesPreview.querySelector('button[aria-label="Preview entry: INNER.TXT"]');
    if (!openIsoEntry) throw Error("ISO nested entry missing");
    openIsoEntry.click();
    const isoEntry = filesPreview.querySelector(".files-zip-entry-preview");
    await until(() => isoEntry.querySelector('[role="status"]')?.textContent === "ISO 9660 descriptor checked");
    if (isoEntry.querySelector(".files-text")?.textContent !== "<img src=x>" || isoEntry.querySelector("img")) {
      throw Error("ISO entry was not previewed as inert source");
    }

    document.documentElement.dataset.stage = "pax-tar";
    const pax = decodeFixture("${browserPax.toString("base64")}");
    win.DocBenchFiles.importFile(new win.File([pax], "pax.tar"));
    await until(() => filesPreview.querySelector(tarFolder));
    filesPreview.querySelector(tarFolder).click();
    const paxEntry = 'button[aria-label="Preview entry: ${paxName}"]';
    if (!filesPreview.querySelector(paxEntry) || filesPreview.querySelector(".files-zip-list").textContent.includes("fallback.html")) {
      throw Error("Plain TAR did not use the PAX path");
    }

    document.documentElement.dataset.stage = "gzip-tar";
    const gzip = decodeFixture("${browserGzip.toString("base64")}");
    win.DocBenchFiles.importFile(new win.File([gzip], "sample.tgz"));
    await until(() => filesPreview.querySelector(tarFolder));
    if (!filesPreview.textContent.includes("Gzip CRC-32 and expanded size verified.")) {
      throw Error("Gzip TAR did not identify the verified stream");
    }
    filesPreview.querySelector(tarFolder).click();
    filesPreview.querySelector(paxEntry).click();
    await until(() => filesPreview.querySelector('.files-zip-entry-preview [role="status"]')
      ?.textContent === "TAR header checked");
    if (filesPreview.querySelector(".files-text")?.textContent !== source || filesPreview.querySelector("img")) {
      throw Error("Gzip TAR did not reuse the inert Files preview");
    }

    document.documentElement.dataset.stage = "gzip-checksum";
    const badGzip = decodeFixture("${badBrowserGzip.toString("base64")}");
    win.DocBenchFiles.importFile(new win.File([badGzip], "corrupt.tar.gz"));
    await until(() => filesPreview.querySelector(".files-empty")?.textContent.includes("Gzip decoding failed"));
    if (filesPreview.querySelector(tarFolder) || filesPreview.querySelector(".files-text")) {
      throw Error("A gzip TAR with a damaged checksum exposed data");
    }

    document.documentElement.dataset.stage = "gzip-cancel";
    const delayed = new win.File([gzip], "delayed.tgz");
    const gzipSlice = delayed.slice.bind(delayed);
    let signal;
    let started;
    let release;
    const delayedRead = new Promise(resolve => { release = resolve; });
    const reading = new Promise(resolve => { started = resolve; });
    delayed.slice = (start, end) => {
      const part = gzipSlice(start, end);
      if (end === gzip.byteLength) {
        const read = part.arrayBuffer.bind(part);
        part.arrayBuffer = () => {
          started();
          return delayedRead.then(read);
        };
      }
      return part;
    };
    const pipeThrough = win.ReadableStream.prototype.pipeThrough;
    win.ReadableStream.prototype.pipeThrough = function (transform, options) {
      signal = options?.signal;
      return pipeThrough.call(this, transform, options);
    };
    try {
      win.DocBenchFiles.importFile(delayed);
      await reading;
      win.DocBenchFiles.importFile(new win.File(["replacement"], "replacement.txt"));
      if (!signal?.aborted) throw Error("Replacing a gzip TAR left its decoder running");
      release();
      await until(() => filesPreview.querySelector(".files-text")?.textContent === "replacement");
      if (filesPreview.querySelector(tarFolder)) throw Error("A stale gzip preview replaced the current file");
    } finally {
      win.ReadableStream.prototype.pipeThrough = pipeThrough;
      release();
    }

    document.documentElement.dataset.stage = "7z-portable";
    win.DocBenchFiles.importFile(new win.File([decodeFixture("${sevenzFixture}")], "sample.7z"));
    const sevenzFolder = 'button[aria-label="Open 7z folder folder"]';
    await until(() => filesPreview.querySelector(sevenzFolder));
    filesPreview.querySelector(sevenzFolder).click();
    const sevenzEntry = filesPreview.querySelector('button[aria-label="Preview entry: hello.txt"]');
    sevenzEntry.click();
    const sevenzView = filesPreview.querySelector(".files-zip-entry-preview");
    await until(() => sevenzView.querySelector('[role="status"]').textContent === "Entry decoded locally");
    if (sevenzView.querySelector(".files-text")?.textContent !== "hello Docbench\\n") {
      throw Error("7z entry failed to decode in the portable browser");
    }
    sevenzView.querySelector("button").click();
    if (!sevenzView.hidden || doc.activeElement !== sevenzEntry) throw Error("Back to 7z lost focus");
    document.documentElement.dataset.stage = "7z-batch";
    win.DocBenchFiles.importFile(new win.File([decodeFixture("${sevenzEdgeFixtures.mixed}")], "mixed.7z"));
    await until(() => filesPreview.querySelector('button[aria-label="Open 7z folder empty-dir"]'));
    if (!filesPreview.textContent.includes("empty.txt")) throw Error("Empty file missing");
    const folderExport = [...filesPreview.querySelectorAll("button")].find(button => button.textContent === "Extract all to folder");
    if (!folderExport || folderExport.disabled) throw Error("7z folder extraction not enabled initially");
    let exported;
    const originalCreate = win.URL.createObjectURL;
    const originalClick = win.HTMLAnchorElement.prototype.click;
    win.URL.createObjectURL = function(blob) {
      if (blob.type === "application/zip") exported = blob;
      return originalCreate.call(this, blob);
    };
    win.HTMLAnchorElement.prototype.click = function() { if (!exported) originalClick.call(this); };
    try {
      const batch = [...filesPreview.querySelectorAll("button")].find(button => button.textContent === "Download all as ZIP");
      if (!batch || batch.disabled) throw Error("7z batch action unavailable");
      batch.click();
      for (let i = 0; i < 200 && !exported; i++) await wait(50);
      if (!exported) throw Error("7z batch ZIP not exported");
      const unpacked = win.fflate.unzipSync(new win.Uint8Array(await exported.arrayBuffer()));
      if (!("empty-dir/" in unpacked) || unpacked["empty.txt"]?.length !== 0
        || new win.TextDecoder().decode(unpacked["folder/file.txt"]) !== "hello Docbench\\n") {
        throw Error("7z batch export lost empty files or folders");
      }
    } finally {
      win.URL.createObjectURL = originalCreate;
      win.HTMLAnchorElement.prototype.click = originalClick;
    }
    document.documentElement.dataset.stage = "7z-unsafe-batch";
    win.DocBenchFiles.importFile(new win.File([decodeFixture("${sevenzEdgeFixtures.link}")], "links.7z"));
    await until(() => filesPreview.querySelector('button[aria-label="Preview entry: report.txt"]'));
    const blockedBatch = [...filesPreview.querySelectorAll("button")].find(button => button.textContent === "Download all as ZIP");
    if (!blockedBatch?.disabled) throw Error("Unsafe 7z batch action enabled initially");
    document.documentElement.dataset.stage = "rar-password";
    win.DocBenchFiles.importFile(new win.File([decodeFixture("${rarFixtures[2].base64}")], "locked.rar"));
    await until(() => filesPreview.querySelector('input[type="password"]'));
    const passwordField = filesPreview.querySelector('input[type="password"]');
    const unlockText = ${JSON.stringify(rarFixtures[2].unlockText)};
    passwordField.value = unlockText;
    passwordField.form.requestSubmit();
    await until(() => filesPreview.querySelector('button[aria-label="Preview entry: stest2.txt"]'));
    filesPreview.querySelector('button[aria-label="Preview entry: stest2.txt"]').click();
    await until(() => filesPreview.querySelector('.files-zip-entry-preview [role="status"]')?.textContent === "Entry decoded locally");

    doc.getElementById("files-clear").click();
    win.DocBenchFiles.importFile(new win.File(["one"], "one.txt", { type: "text/plain" }));
    win.DocBenchFiles.importFile(new win.File(["two"], "two.txt", { type: "text/plain" }));
    const firstFile = doc.querySelector("#files-list .files-item");
    firstFile.focus();
    firstFile.click();
    if (doc.activeElement !== firstFile || firstFile.getAttribute("aria-current") !== "true") {
      throw Error("Clicking an inactive file replaced its preview button");
    }
    firstFile.click();
    firstFile.dispatchEvent(new win.MouseEvent("dblclick", { bubbles: true }));
    const fileDialog = doc.getElementById("files-preview-dialog");
    if (!fileDialog.open || !fileDialog.textContent.includes("one.txt")) {
      throw Error("Double-click did not open the selected file preview");
    }
    const closed = new Promise(resolve => fileDialog.addEventListener("close", resolve, { once: true }));
    fileDialog.close();
    await closed;
    if (doc.activeElement !== firstFile) throw Error("Closing preview did not restore file focus");

    document.documentElement.dataset.stage = "portable-embedded-metadata";
    const wav = new win.Uint8Array(44 + 1600);
    const wavHeader = new win.DataView(wav.buffer);
    const wavText = (offset, value) => wav.set(new win.TextEncoder().encode(value), offset);
    wavText(0, "RIFF");
    wavHeader.setUint32(4, wav.byteLength - 8, true);
    wavText(8, "WAVEfmt ");
    wavHeader.setUint32(16, 16, true);
    wavHeader.setUint16(20, 1, true);
    wavHeader.setUint16(22, 1, true);
    wavHeader.setUint32(24, 8000, true);
    wavHeader.setUint32(28, 16000, true);
    wavHeader.setUint16(32, 2, true);
    wavHeader.setUint16(34, 16, true);
    wavText(36, "data");
    wavHeader.setUint32(40, 1600, true);
    win.DocBenchFiles.importFile(new win.File([wav], "metadata.wav", { type: "audio/wav" }));
    const readMetadata = doc.getElementById("files-read-metadata");
    for (let i = 0; i < 100 && readMetadata.hidden; i++) await wait(25);
    if (readMetadata.hidden) throw Error("WAV metadata action missing");
    readMetadata.click();
    for (let i = 0; i < 160 && readMetadata.disabled; i++) await wait(25);
    const embedded = doc.getElementById("files-embedded-fields");
    if (!embedded.textContent.includes("8000 Hz") || !embedded.textContent.includes("Audio 1")) {
      throw Error("Portable WAV metadata missing: " + doc.getElementById("files-embedded-status").textContent);
    }
    if (!embedded.textContent.includes("16 bit") || !embedded.textContent.includes("Lossless")) {
      throw Error("Supplementary WAV details missing: " + embedded.textContent);
    }
    if (!embedded.textContent.includes("RIFF size matches file")
        || !embedded.textContent.includes("Declared data size is frame-aligned")) {
      throw Error("WAVE integrity fields missing");
    }
    const truncatedWav = win.DocBenchFiles.importFile(new win.File([wav.slice(0, -2)], "truncated.wav", { type: "audio/wav" }));
    const truncatedInfo = await win.DocBenchFiles.readEmbeddedMetadata(truncatedWav.id);
    if (!truncatedInfo.ok || !truncatedInfo.fields.some(([label, value]) => label === "WAVE bounds" && value.includes("2 bytes beyond EOF"))
        || !truncatedInfo.fields.some(([label]) => label === "WAVE boundary warning")) {
      throw Error("WAVE truncation not diagnosed: " + JSON.stringify(truncatedInfo));
    }
    // FFmpeg 7.1.6: anullsrc=r=8000:cl=mono, 0.25 s; libopus / wavpack,
    // title=Café 测试, replaygain_track_gain=-6.5 dB. No external files.
    for (const [name, data, container, codec, duration = "0.25 s", channels = "1 ch"] of [
      ["metadata.opus", "T2dnUwACAAAAAAAAAAD0Z5msAAAAANkKdIkBE09wdXNIZWFkAQE4AUAfAAAAAABPZ2dTAAAAAAAAAAAAAPRnmawBAAAAGIGhegF0T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAwAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1cxIAAAB0aXRsZT1DYWbDqSDmtYvor5UdAAAAcmVwbGF5Z2Fpbl90cmFja19nYWluPS02LjUgZEJPZ2dTAAQYMAAAAAAAAPRnmawCAAAARdOwHA0DAwMDAwMDAwMDAwMDmP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+", "Ogg", "opus"],
      // Two seconds, FFmpeg -page_duration 100000: >13 Ogg pages.
      ["metadata-many-pages.opus", "T2dnUwACAAAAAAAAAACvJOnRAAAAALD8IY0BE09wdXNIZWFkAQE4AUAfAAAAAABPZ2dTAAAAAAAAAAAAAK8k6dEBAAAAO6dA0gF0T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAwAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1cxIAAAB0aXRsZT1DYWbDqSDmtYvor5UdAAAAcmVwbGF5Z2Fpbl90cmFja19nYWluPS02LjUgZEJPZ2dTAADAEgAAAAAAAK8k6dECAAAAC11jVwUHBgYGBggL5jsjq2AICKyzDsYICKyzDsYICKyzDsYICKyzDsZPZ2dTAACAJQAAAAAAAK8k6dEDAAAAZzt/RQUGBgYGBggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MAAEA4AAAAAAAAryTp0QQAAAA7JykKBQYGBgYGCAissw7GCAissw7GCAissw7GCAissw7GCAissw7GT2dnUwAAAEsAAAAAAACvJOnRBQAAAMOZQykFBgYGBgYICKyzDsYICKyzDsYICKyzDsYICKyzDsYICKyzDsZPZ2dTAADAXQAAAAAAAK8k6dEGAAAAOFqNLQUGBgYGBggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MAAIBwAAAAAAAAryTp0QcAAADtpl2ZBQYGBgYGCAissw7GCAissw7GCAissw7GCAissw7GCAissw7GT2dnUwAAQIMAAAAAAACvJOnRCAAAAOl2Bw8FBgYGBgYICKyzDsYICKyzDsYICKyzDsYICKyzDsYICKyzDsZPZ2dTAAAAlgAAAAAAAK8k6dEJAAAATNlB+QUGBgYGBggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MAAMCoAAAAAAAAryTp0QoAAAAUf2A8BQYGBgYGCAissw7GCAissw7GCAissw7GCAissw7GCAissw7GT2dnUwAAgLsAAAAAAACvJOnRCwAAAN9RXxkFBgYGBgYICKyzDsYICKyzDsYICKyzDsYICKyzDsYICKyzDsZPZ2dTAABAzgAAAAAAAK8k6dEMAAAAAsiAkwUGBgYGBggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MAAADhAAAAAAAAryTp0Q0AAABgv8eVBQYGBgYGCAissw7GCAissw7GCAissw7GCAissw7GCAissw7GT2dnUwAAwPMAAAAAAACvJOnRDgAAAEJ25/AFBgYGBgYICKyzDsYICKyzDsYICKyzDsYICKyzDsYICKyzDsZPZ2dTAACABgEAAAAAAK8k6dEPAAAA26LiCAUGBgYGBggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MAAEAZAQAAAAAAryTp0RAAAACSMbG4BQYGBgYGCAissw7GCAissw7GCAissw7GCAissw7GCAissw7GT2dnUwAAACwBAAAAAACvJOnREQAAACbuxEwFBgYGBgYICKyzDsYICKyzDsYICKyzDsYICKyzDsYICKyzDsZPZ2dTAADAPgEAAAAAAK8k6dESAAAABCfkKQUGBgYGBggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MAAIBRAQAAAAAAryTp0RMAAABEsMUrBQYGBgYGCAissw7GCAissw7GCAissw7GCAissw7GCAissw7GT2dnUwAAQGQBAAAAAACvJOnRFAAAALvJfKUFBgYGBgYICKyzDsYICKyzDsYICKyzDsYICKyzDsYICKyzDsZPZ2dTAAAAdwEAAAAAAK8k6dEVAAAAcOdDgAUGBgYGBggIrLMOxggIrLMOxggIrLMOxggIrLMOxggIrLMOxk9nZ1MABDh4AQAAAAAAryTp0RYAAACWCk6MAQYICKyzDsY=", "Ogg", "opus", "2.00 s"],
      // FFmpeg anullsrc=r=48000:cl=5.1; a complete multi-block group.
      ["metadata-5.1.wv", "d3ZwazwAAAAQBAAA4C4AAAAAAADgLgAAIAgABf8khL1NAwY/AAAAAAIAAwAEAAUGAAAAAAAAAAAAAAAAigIAAP9/wB13dnBrNAAAABAEAAAAAAAAAAAAAOAuAAAgAAAF/ySEvQIAAwAEAAUGAAAAAAAAAAAAAAAAigIAAP9/wB13dnBrNAAAABAEAAAAAAAAAAAAAOAuAAAgEAAF/ySEvQIAAwAEAAUGAAAAAAAAAAAAAAAAigIAAP9/wB1BUEVUQUdFWNAHAAB7AAAAAwAAAAAAAKAAAAAAAAAAAAwAAAAAAAAAdGl0bGUAQ2Fmw6kg5rWL6K+VBwAAAAAAAAByZXBsYXlnYWluX3RyYWNrX2dhaW4ALTYuNSBkQgwAAAAAAAAAZW5jb2RlcgBMYXZmNjEuNy4xMDNBUEVUQUdFWNAHAAB7AAAAAwAAAAAAAIAAAAAAAAAAAA==", "WavPack", "WavPack", "0.25 s", "6 ch"],
      ["metadata.wv", "d3Zway4AAAAQBAAA0AcAAAAAAADQBwAABBiAAL+FH3oCAAMABAAFAwAAAAAAAIoCAAD/Bz0AQVBFVEFHRVjQBwAAewAAAAMAAAAAAACgAAAAAAAAAAAMAAAAAAAAAHRpdGxlAENhZsOpIOa1i+ivlQcAAAAAAAAAcmVwbGF5Z2Fpbl90cmFja19nYWluAC02LjUgZEIMAAAAAAAAAGVuY29kZXIATGF2ZjYxLjcuMTAzQVBFVEFHRVjQBwAAewAAAAMAAAAAAACAAAAAAAAAAAA=", "WavPack", "WavPack"],
    ]) {
      const file = win.DocBenchFiles.importFile(new win.File([decodeFixture(data)], name));
      for (let i = 0; i < 100 && readMetadata.hidden; i++) await wait(25);
      if (readMetadata.hidden) throw Error(name + " metadata action missing");
      readMetadata.click();
      for (let i = 0; i < 160 && readMetadata.disabled; i++) await wait(25);
      const values = Object.fromEntries([...embedded.children].map(row =>
        [row.querySelector("dt").textContent, row.querySelector("dd").textContent]));
      if (values.Container !== container || values.Title !== "Café 测试"
        || !values["Audio 1"]?.includes(codec) || !values["Audio 1"]?.includes(channels)
        || values["ReplayGain track"] !== "-6.5 dB"
        || values.Duration !== duration) {
        throw Error(name + " metadata mismatch: " + JSON.stringify(values));
      }
      if (container === "Ogg" && !values["Ogg page CRC"]?.startsWith("0 CRC mismatches")) {
        throw Error(name + " valid Ogg CRC mismatch: " + JSON.stringify(values));
      }
      const result = await win.DocBenchFiles.readEmbeddedMetadata(file.id);
      if (!result.ok || result.fields.some(([label, value]) => values[label] !== value) || "cover" in result) {
        throw Error(name + " shared metadata adapter mismatch");
      }
    }
    const damagedOgg = decodeFixture("T2dnUwACAAAAAAAAAAD0Z5msAAAAANkKdIkBE09wdXNIZWFkAQE4AUAfAAAAAABPZ2dTAAAAAAAAAAAAAPRnmawBAAAAGIGhegF0T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAwAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1cxIAAAB0aXRsZT1DYWbDqSDmtYvor5UdAAAAcmVwbGF5Z2Fpbl90cmFja19nYWluPS02LjUgZEJPZ2dTAAQYMAAAAAAAAPRnmawCAAAARdOwHA0DAwMDAwMDAwMDAwMDmP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+mP/+");
    damagedOgg[damagedOgg.length - 1] ^= 1;
    const damagedFile = win.DocBenchFiles.importFile(new win.File([damagedOgg], "damaged.opus"));
    const damagedInfo = await win.DocBenchFiles.readEmbeddedMetadata(damagedFile.id);
    if (!damagedInfo.ok || !damagedInfo.fields.some(([label, value]) => label === "Ogg page CRC" && value.startsWith("1 CRC mismatch"))) {
      throw Error("Corrupt Ogg CRC not diagnosed: " + JSON.stringify(damagedInfo));
    }
    for (const { name, data } of ${JSON.stringify([...framedAudioFixtures, mp3TaggedFixture, mp3CrcFixtures.find(item => item.name === "crc-44100-2ch.mp3"), { name: "vbri.mp3", data: Buffer.from(vbriFixture()).toString("base64") }])}) {
      const file = win.DocBenchFiles.importFile(new win.File([decodeFixture(data)], name));
      for (let i = 0; i < 100 && readMetadata.hidden; i++) await wait(25);
      if (readMetadata.hidden) throw Error(name + " framed audio metadata action missing");
      readMetadata.click();
      for (let i = 0; i < 160 && readMetadata.disabled; i++) await wait(25);
      const values = Object.fromEntries([...embedded.children].map(row =>
        [row.querySelector("dt").textContent, row.querySelector("dd").textContent]));
      if (name.endsWith(".mp3")) {
        if (values["MP3 index comparison"] !== "Declared counts match observed frame chain")
            throw Error(name + " MP3 scan mismatch: " + JSON.stringify(values));
        const count = { "cbr.mp3": 9, "vbr.mp3": 9, "mpeg2.mp3": 10, "mpeg25.mp3": 7, "tagged.mp3": 9, "crc-44100-2ch.mp3": 6, "vbri.mp3": 3 }[name];
        if (values["MP3 main-data bounds"] !== (count - 1) + " of " + count + " frames checked · 1 index, 0 CRC-failed frames skipped · 0 unavailable-prefix references · 0 inconsistent declarations")
          throw Error(name + " MP3 declaration bounds mismatch: " + JSON.stringify(values));
        if (name.startsWith("crc-") && !values["MP3 protected-region CRC"]?.startsWith("0 CRC mismatches in 6 checked protected frames"))
          throw Error(name + " protected CRC mismatch: " + JSON.stringify(values));
        if (name === "tagged.mp3" && !values["MP3 trailing tags"]?.includes("frame boundary matched"))
          throw Error("MP3 trailer bounds mismatch: " + JSON.stringify(values));
        if (name === "vbri.mp3" && !values["MP3 index"]?.includes("VBRI · 3 declared MPEG frames"))
          throw Error("VBRI index mismatch: " + JSON.stringify(values));
      } else if (!values["FLAC frame scan"]?.startsWith("2 CRC-8/16 checked frame spans")) {
        throw Error(name + " FLAC scan mismatch: " + JSON.stringify(values));
      }
      const result = await win.DocBenchFiles.readEmbeddedMetadata(file.id);
      if (!result.ok || result.fields.length !== Object.keys(values).length
          || result.fields.some(([label, value]) => values[label] !== value)) {
        throw Error(name + " framed audio adapter mismatch");
      }
      if (name.startsWith("crc-")) {
        const bad = decodeFixture(data);
        bad[417 + 6] ^= 1;
        const damaged = win.DocBenchFiles.importFile(new win.File([bad], "damaged-" + name));
        const diagnosis = await win.DocBenchFiles.readEmbeddedMetadata(damaged.id);
        if (!diagnosis.ok || !diagnosis.fields.some(([label, value]) => label === "MP3 protected-region CRC" && value.includes("1 CRC mismatch") && value.includes("byte 417"))) {
          throw Error("Corrupt protected MP3 CRC not diagnosed: " + JSON.stringify(diagnosis));
        }
      }
      if (name === "cbr.mp3" || name === "pcm16.flac") {
        const bad = decodeFixture(data);
        const mp3 = name.endsWith(".mp3");
        bad[mp3 ? 479 : 8333] ^= mp3 ? 255 : 1;
        const damaged = win.DocBenchFiles.importFile(new win.File([bad], "damaged-" + name));
        const diagnosis = await win.DocBenchFiles.readEmbeddedMetadata(damaged.id);
        const expected = mp3 ? "MP3 boundary warning" : "FLAC frame warning";
        if (!diagnosis.ok || !diagnosis.fields.some(([label]) => label === expected)) {
          throw Error(name + " damaged audio not diagnosed: " + JSON.stringify(diagnosis));
        }
      }
    }
    const mp3Original = decodeFixture("${mp3TaggedFixture.data}");
    const mp3Stale = mp3Original.slice();
    new DataView(mp3Stale.buffer).setUint32(92, 123);
    win.DocBenchFiles.importFile(new win.File([mp3Stale], "stale.mp3"));
    const mp3Check = doc.getElementById("files-mp3-index-check");
    const mp3Download = doc.getElementById("files-mp3-index-download");
    const mp3Status = doc.getElementById("files-mp3-index-status");
    for (let i = 0; i < 100 && mp3Check.hidden; i++) await wait(25);
    if (mp3Check.hidden) throw Error("MP3 index check action missing");
    mp3Check.click();
    for (let i = 0; i < 160 && mp3Check.textContent.includes("Cancel"); i++) await wait(25);
    if (mp3Download.hidden) throw Error("Portable MP3 index repair failed: " + mp3Status.textContent);
    let repairedCopy;
    const mp3Anchor = win.HTMLAnchorElement.prototype.click;
    try {
      win.HTMLAnchorElement.prototype.click = function () {
        if (this.download === "stale.repaired.mp3") repairedCopy = win.fetch(this.href).then(response => response.arrayBuffer());
        else mp3Anchor.call(this);
      };
      mp3Download.click();
      if (!repairedCopy) throw Error("MP3 corrected copy was not exported");
      const repaired = new Uint8Array(await repairedCopy);
      if (repaired.length !== mp3Original.length || !repaired.every((value, i) => value === mp3Original[i]))
        throw Error("Portable MP3 index repair changed unrelated bytes");
    } finally {
      win.HTMLAnchorElement.prototype.click = mp3Anchor;
    }
    for (const { name, data } of ${JSON.stringify(aacMp4Fixtures)}) {
      const file = win.DocBenchFiles.importFile(new win.File([decodeFixture(data)], name));
      for (let i = 0; i < 100 && readMetadata.hidden; i++) await wait(25);
      if (readMetadata.hidden) throw Error(name + " metadata action missing");
      readMetadata.click();
      for (let i = 0; i < 160 && readMetadata.disabled; i++) await wait(25);
      const values = Object.fromEntries([...embedded.children].map(row =>
        [row.querySelector("dt").textContent, row.querySelector("dd").textContent]));
      if (name.endsWith(".aac") ? !values["ADTS frame scan"]?.includes("7 header-sized frames")
        : name === "frag.mp4" ? !values["MP4 fragment scan"]?.includes("1 nonempty run ranges within mdat")
        : !values["MP4 track 1 tables"]?.includes("nonempty chunk ranges within mdat")) {
        throw Error(name + " structural scan missing: " + JSON.stringify(values));
      }
      const result = await win.DocBenchFiles.readEmbeddedMetadata(file.id);
      if (!result.ok || result.fields.some(([label, value]) => values[label] !== value)) {
        throw Error(name + " shared structural adapter mismatch");
      }
      if (name !== "frag.mp4") {
        const bad = decodeFixture(data).slice(0, -1);
        const damaged = win.DocBenchFiles.importFile(new win.File([bad], "damaged-" + name));
        const diagnosis = await win.DocBenchFiles.readEmbeddedMetadata(damaged.id);
        const expected = name.endsWith(".aac") ? "ADTS boundary warning" : "MP4 boundary warning";
        if (!diagnosis.ok || !diagnosis.fields.some(([label, value]) => label === expected && value.includes("exceeds"))) {
          throw Error(name + " truncation not diagnosed: " + JSON.stringify(diagnosis));
        }
      }
    }
    document.documentElement.dataset.stage = "portable-audio-signal";
    const waitSignal = async (ready) => {
      for (let i = 0; i < 480; i++) {
        if (ready()) return;
        await wait(25);
      }
      throw Error("Audio signal UI did not settle");
    };
    const analyzeSignal = doc.getElementById("files-analyze-audio");
    const signalPanel = doc.getElementById("files-audio-signal");
    const signalStatus = doc.getElementById("files-signal-status");
    const shortPcm = decodeFixture(${JSON.stringify(Buffer.from(signalWaveFixture()).toString("base64"))});
    const diagnosticFile = win.DocBenchFiles.importFile(new win.File([shortPcm], "diagnostic.wav", { type: "audio/wav" }));
    await waitSignal(() => !analyzeSignal.hidden);
    analyzeSignal.click();
    await waitSignal(() => analyzeSignal.textContent === "Analyze audio");
    if (signalPanel.hidden || !signalStatus.textContent.includes("Measured prefix")
        || signalPanel.querySelectorAll("canvas").length !== 2
        || !signalPanel.textContent.includes("0.750 s")) {
      throw Error("Audio signal panel mismatch: " + signalStatus.textContent);
    }
    const signalTool = win.testWebMcpTools.get("analyze_audio_signal");
    if (!signalTool) throw Error("Audio signal WebMCP tool missing");
    const diagnosis = await signalTool.execute({ id: diagnosticFile.id });
    if (!diagnosis.ok || diagnosis.decodedFrames !== 8000 || diagnosis.channels.length !== 2
        || diagnosis.channels[0].fullScale !== 8 || diagnosis.channels[0].impulses !== 1
        || diagnosis.channels[0].longestSilenceFrames !== 2400 || diagnosis.channels[1].dc !== -0.25
        || diagnosis.channels.some(channel => "waveform" in channel)) {
      throw Error("Signal tool mismatch: " + JSON.stringify(diagnosis));
    }
    document.documentElement.dataset.stage = "portable-flac-md5";
    const flacFixtures = ${JSON.stringify(framedAudioFixtures.filter(x => x.name.endsWith(".flac")))}
      .concat([{ name: "stereo24.flac", data: ${JSON.stringify(stereoFlacMd5Fixture.data)} }]);
    for (const { name, data } of flacFixtures) {
      const bytes = decodeFixture(data);
      const flac = win.DocBenchFiles.importFile(new win.File([bytes], name));
      const checked = await signalTool.execute({ id: flac.id, mode: "full" });
      if (!checked.ok || checked.flacMd5?.status !== "match" || checked.flacMd5.actual !== checked.flacMd5.expected
          || checked.flacMd5.framesHashed !== checked.flacMd5.declaredFrames) {
        throw Error(name + " decoded FLAC MD5 mismatch: " + JSON.stringify(checked));
      }
      if (name === "stereo24.flac") {
        if (checked.flacMd5.actual !== ${JSON.stringify(stereoFlacMd5Fixture.md5)} || checked.decodedFrames !== 48) {
          throw Error("24-bit stereo MD5 fixture mismatch: " + JSON.stringify(checked));
        }
        await waitSignal(() => !analyzeSignal.hidden);
        const scope = doc.getElementById("files-signal-mode");
        scope.value = "full";
        scope.dispatchEvent(new win.Event("change"));
        analyzeSignal.click();
        await waitSignal(() => analyzeSignal.textContent === "Analyze audio");
        if (!signalPanel.textContent.includes("FLAC decoded MD5") || !signalPanel.textContent.includes(checked.flacMd5.actual)) {
          throw Error("FLAC MD5 UI missing: " + signalStatus.textContent);
        }
        const prefix = await signalTool.execute({ id: flac.id });
        if (!prefix.ok || prefix.flacMd5?.status !== "unavailable") throw Error("Prefix claimed FLAC MD5");
        const changedMd5 = bytes.slice();
        changedMd5[26] ^= 1;
        const changed = win.DocBenchFiles.importFile(new win.File([changedMd5], "stale-md5.flac"));
        const mismatch = await signalTool.execute({ id: changed.id, mode: "full" });
        if (!mismatch.ok || mismatch.flacMd5?.status !== "mismatch" || mismatch.flacMd5.actual !== checked.flacMd5.actual) {
          throw Error("Stale STREAMINFO checksum not diagnosed: " + JSON.stringify(mismatch));
        }
        const countMismatch = bytes.slice();
        countMismatch[25]++;
        const countFile = win.DocBenchFiles.importFile(new win.File([countMismatch], "stale-count.flac"));
        const countResult = await signalTool.execute({ id: countFile.id, mode: "full" });
        if (countResult.ok && (countResult.flacMd5?.status !== "inconclusive" || "actual" in countResult.flacMd5)) {
          throw Error("Incomplete FLAC falsely compared: " + JSON.stringify(countResult));
        }
        const unset = bytes.slice();
        unset.fill(0, 26, 42);
        const unsetFile = win.DocBenchFiles.importFile(new win.File([unset], "no-md5.flac"));
        const noMd5 = await signalTool.execute({ id: unsetFile.id, mode: "full" });
        if (!noMd5.ok || noMd5.flacMd5?.status !== "unavailable") throw Error("Unset checksum treated as available");
      }
    }
    document.documentElement.dataset.stage = "portable-audio-signal";
    // Repeat the diagnostic PCM (not compressed audio) to exceed the prefix budget.
    const longPcm = new Uint8Array(44 + 18 * (shortPcm.length - 44));
    longPcm.set(shortPcm.subarray(0, 44));
    for (let second = 0; second < 18; second++) longPcm.set(shortPcm.subarray(44), 44 + second * (shortPcm.length - 44));
    const waveView = new DataView(longPcm.buffer);
    waveView.setUint32(4, longPcm.length - 8, true);
    waveView.setUint32(40, longPcm.length - 44, true);
    const longFile = win.DocBenchFiles.importFile(new win.File([longPcm], "long-diagnostic.wav", { type: "audio/wav" }));
    await waitSignal(() => !analyzeSignal.hidden);
    const mode = doc.getElementById("files-signal-mode");
    mode.value = "window";
    mode.dispatchEvent(new win.Event("change"));
    doc.getElementById("files-signal-start").value = "16.5";
    doc.getElementById("files-signal-duration").value = "1";
    if (doc.getElementById("files-signal-window").hidden) throw Error("Window inputs hidden");
    analyzeSignal.click();
    await waitSignal(() => analyzeSignal.textContent === "Analyze audio");
    if (!signalStatus.textContent.includes("Measured window") || !signalPanel.textContent.includes("16.500 s")
        || !signalPanel.textContent.includes("16.750 s")) throw Error("Window UI mismatch: " + signalStatus.textContent);
    const later = await signalTool.execute({ id: longFile.id, mode: "window", startSeconds: 16.5, durationSeconds: 1 });
    if (!later.ok || later.decodedFrames !== 8000 || later.start !== 16.5 || later.channels[0].firstImpulseFrame !== 2000) {
      throw Error("Window tool mismatch: " + JSON.stringify(later));
    }
    mode.value = "full";
    mode.dispatchEvent(new win.Event("change"));
    if (!doc.getElementById("files-signal-window").hidden) throw Error("Window inputs visible in full mode");
    analyzeSignal.click();
    await waitSignal(() => analyzeSignal.textContent === "Analyze audio");
    if (!signalStatus.textContent.includes("Track scan · decoder iterator ended")
        || !signalPanel.textContent.includes("18.000 s measured")) throw Error("Full scan UI mismatch: " + signalStatus.textContent);
    const full = await signalTool.execute({ id: longFile.id, mode: "full" });
    if (!full.ok || full.stop !== "iterator ended" || full.decodedFrames !== 144000 || full.channels[0].impulses !== 18) {
      throw Error("Full signal tool mismatch: " + JSON.stringify(full));
    }
    const invalid = await signalTool.execute({ id: longFile.id, mode: "window", startSeconds: -1 });
    if (invalid.ok) throw Error("Invalid window accepted");
    const signalCancel = new win.AbortController();
    const canceledSignal = signalTool.execute({ id: diagnosticFile.id }, { signal: signalCancel.signal });
    signalCancel.abort();
    if (!(await canceledSignal).canceled) throw Error("Canceled signal tool returned data");
    analyzeSignal.click();
    win.DocBenchFiles.importFile(new win.File(["signal selection changed"], "signal-reset.txt"));
    await waitSignal(() => signalPanel.hidden && analyzeSignal.hidden);
    await wait(100);
    if (!signalPanel.hidden || signalPanel.querySelector("canvas")) throw Error("Stale signal result after selection");
    for (const { name, data, expected } of ${JSON.stringify(videoFixtures)}) {
      const file = win.DocBenchFiles.importFile(new win.File([decodeFixture(data)], name));
      for (let i = 0; i < 100 && readMetadata.hidden; i++) await wait(25);
      if (readMetadata.hidden) throw Error(name + " video metadata action missing");
      readMetadata.click();
      for (let i = 0; i < 160 && readMetadata.disabled; i++) await wait(25);
      const values = Object.fromEntries([...embedded.children].map(row =>
        [row.querySelector("dt").textContent, row.querySelector("dd").textContent]));
      for (const [label, value] of Object.entries(expected)) {
        if (values[label] !== value) throw Error(name + " diagnostic mismatch: " + JSON.stringify(values));
      }
      const result = await win.DocBenchFiles.readEmbeddedMetadata(file.id);
      if (!result.ok || result.fields.length !== Object.keys(values).length
          || result.fields.some(([label, value]) => values[label] !== value)) {
        throw Error(name + " video diagnostics adapter mismatch");
      }
    }
    win.DocBenchFiles.importFile(new win.File([decodeFixture("/9j/4AAQSkZJRgABAQAAAQABAAD/4QCARXhpZgAATU0AKgAAAAgAAgESAAMAAAABAAYAAIdpAAQAAAABAAAAJgAAAAAABJADAAIAAAAUAAAAXJARAAIAAAAHAAAAcKACAAMAAAACACAAAKADAAMAAAACABQAAAAAAAAyMDI1OjA3OjA2IDEwOjQ1OjEyACswMjowMAAA/9sAQwAIBgYHBgUIBwcHCQkICgwUDQwLCwwZEhMPFB0aHx4dGhwcICQuJyAiLCMcHCg3KSwwMTQ0NB8nOT04MjwuMzQy/9sAQwEJCQkMCwwYDQ0YMiEcITIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy/8AAEQgAFAAgAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8A56iiivRPfCiiigAooooAKKKKAP/Z")], "metadata.jpg", { type: "image/jpeg" }));
    for (let i = 0; i < 100 && readMetadata.hidden; i++) await wait(25);
    if (readMetadata.hidden) throw Error("JPEG metadata action missing");
    readMetadata.click();
    for (let i = 0; i < 160 && readMetadata.disabled; i++) await wait(25);
    if (!embedded.textContent.includes("2025:07:06 10:45:12 +02:00")
      || !embedded.textContent.includes("Width32") || !embedded.textContent.includes("Height20")) {
      throw Error("Portable JPEG metadata missing: " + embedded.textContent);
    }

    document.documentElement.dataset.stage = "portable-webmcp-file-diagnostics";
    doc.getElementById("files-clear").click();
    const { id: originalId } = win.DocBenchFiles.importFile(new win.File(["abc"], "original.txt"));
    const { id: copyId } = win.DocBenchFiles.importFile(new win.File(["abc"], "copy.txt"));
    const { id: distinctId } = win.DocBenchFiles.importFile(new win.File(["abd"], "distinct.txt"));
    const hashTool = win.testWebMcpTools.get("sha256_local_file");
    const duplicateTool = win.testWebMcpTools.get("find_duplicate_files");
    if (!hashTool || !duplicateTool || duplicateTool.annotations.readOnlyHint !== false) {
      throw Error("File diagnostic registration or preview annotation is missing");
    }
    const subtle = win.crypto.subtle;
    const digestOriginal = subtle.digest;
    let releaseDigest;
    const digestGate = new Promise(resolve => { releaseDigest = resolve; });
    subtle.digest = async (...args) => {
      await digestGate;
      return digestOriginal.apply(subtle, args);
    };
    const pendingHash = hashTool.execute({ id: originalId });
    try {
      await until(() => inspectionStatus.textContent === "Text");
    } finally {
      releaseDigest();
      subtle.digest = digestOriginal;
    }
    const digest = await pendingHash;
    const cached = await hashTool.execute({ id: originalId });
    if (!digest.ok || digest.cached || cached.cached !== true
      || digest.sha256 !== "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
      || cached.sha256 !== digest.sha256 || win.DocBenchFiles.snapshot().activeId !== distinctId
      || inspectionStatus.textContent.includes("SHA-256")) {
      throw Error("Hash tool did not share the cache or preserve the active file");
    }
    win.DocBenchFiles.focus(originalId);
    await until(() => doc.querySelector("#files-metadata .files-hash-value")?.textContent === digest.sha256);

    const cancellation = new win.AbortController();
    const canceledScan = duplicateTool.execute({}, { signal: cancellation.signal });
    cancellation.abort();
    if ((await canceledScan).ok) throw Error("Canceled duplicate tool returned results");
    const before = win.DocBenchFiles.snapshot().selectedIds;
    const scan = duplicateTool.execute();
    if ((await duplicateTool.execute()).ok) throw Error("Concurrent duplicate scans were allowed");
    const report = await scan;
    const group = report.groups?.[0];
    if (!report.ok || report.scanned !== 3 || report.hashed !== 3 || report.groups.length !== 1
      || group.sha256 !== digest.sha256 || !group.fileIds.includes(originalId) || !group.fileIds.includes(copyId)
      || Object.keys(group).sort().join(",") !== "fileIds,sha256,size"
      || !filesPreview.textContent.includes("Exact duplicate groups")
      || JSON.stringify(before) !== JSON.stringify(win.DocBenchFiles.snapshot().selectedIds)) {
      throw Error("Duplicate tool report disagreed with the UI or exposed names or changed the selection");
    }
    doc.getElementById("files-clear").click();
    if ((await hashTool.execute({ id: originalId })).ok || (await duplicateTool.execute()).ok) {
      throw Error("Tool accepted removed files or insufficient input");
    }

    document.documentElement.dataset.stage = "qoi-preview";
    const qoiBytes = Uint8Array.from(${JSON.stringify([...qoiAllOps])});
    win.DocBenchFiles.importFile(new win.File([qoiBytes], "image.qoi"));
    await until(() => filesPreview.querySelector("canvas"));
    const qoiCanvas = filesPreview.querySelector("canvas");
    // Pixel zero is opaque black; RGB chunk at pixel one must survive the canvas.
    const decodedQoi = qoiCanvas.getContext("2d").getImageData(1, 0, 1, 1).data;
    if (qoiCanvas.width !== 8 || qoiCanvas.height !== 1 || String(decodedQoi) !== "255,0,254,255") {
      throw Error("QOI worker did not render the expected image");
    }
    doc.getElementById("files-preview-open").click();
    const qoiDialog = doc.getElementById("files-preview-dialog");
    for (let i = 0; i < 100 && !qoiDialog.querySelector("canvas"); i++) await wait(50);
    if (!qoiDialog.querySelector("canvas")) throw Error("QOI modal worker did not render");
    doc.getElementById("files-dialog-close").click();
    if (qoiDialog.open) throw Error("QOI modal failed to close");
    doc.getElementById("files-clear").click();
    const originalWorker = win.Worker;
    let qoiStarted = false, qoiTerminated = false;
    try {
      win.Worker = class extends originalWorker {
        constructor(url, options) {
          super(url, options);
          this.qoi = options?.name === "docbench-qoi";
        }
        postMessage(...args) {
          if (this.qoi) qoiStarted = true;
          else super.postMessage(...args);
        }
        terminate() {
          if (this.qoi) qoiTerminated = true;
          super.terminate();
        }
      };
      win.DocBenchFiles.importFile(new win.File([qoiBytes], "cancel.qoi"));
      for (let i = 0; i < 100 && !qoiStarted; i++) await wait(50);
      if (!qoiStarted) throw Error("QOI cancellation fixture did not start");
      doc.getElementById("files-clear").click();
      for (let i = 0; i < 20 && !qoiTerminated; i++) await wait(50);
      if (!qoiTerminated || filesPreview.querySelector("canvas")) throw Error("QOI worker was not disposed");
    } finally { win.Worker = originalWorker; }
    const badQoi = Uint8Array.from(${JSON.stringify([...qoiFixture(2, 2, [0xc0])])});
    win.DocBenchFiles.importFile(new win.File([badQoi], "bad.qoi"));
    await until(() => filesPreview.textContent.includes("QOI preview unavailable"));
    if (filesPreview.querySelector("canvas")) throw Error("Malformed QOI was rendered");
    doc.getElementById("files-clear").click();
    const qoiArchive = win.fflate.zipSync({ "image.qoi": qoiBytes });
    win.DocBenchFiles.importFile(new win.File([qoiArchive], "qoi.zip"));
    await until(() => filesPreview.querySelector('button[aria-label="Preview entry: image.qoi"]'));
    filesPreview.querySelector('button[aria-label="Preview entry: image.qoi"]').click();
    await until(() => filesPreview.querySelector("canvas"));
    doc.getElementById("files-clear").click();
    if (filesPreview.querySelector("canvas")) throw Error("QOI preview survived clearing its archive");

    document.documentElement.dataset.stage = "zip-aes-export";
    win.DocBenchFiles.importFile(new win.File(["encrypted fixture"], "secret.txt"));
    win.DocBenchFiles.importFile(new win.File([], "empty.txt"));
    doc.getElementById("files-select-visible").click();
    const encryption = doc.getElementById("files-zip-encryption");
    const passwordDialog = doc.getElementById("files-zip-password-dialog");
    const exportPassword = doc.getElementById("files-zip-export-password");
    const confirmPassword = doc.getElementById("files-zip-export-confirm");
    const oldAnchorClick = win.HTMLAnchorElement.prototype.click;
    let encryptedZip;
    try {
      win.HTMLAnchorElement.prototype.click = function () {
        if (this.download === "docbench-files-encrypted.zip") {
          encryptedZip = win.fetch(this.href).then(response => response.blob());
        } else oldAnchorClick.call(this);
      };
      encryption.value = "aes256";
      doc.getElementById("files-pack-zip").click();
      if (!passwordDialog.open) throw Error("ZIP password dialog did not open");
      const fixtureKey = win.crypto.randomUUID();
      exportPassword.value = fixtureKey;
      confirmPassword.value = fixtureKey + "-wrong";
      passwordDialog.querySelector('button[type="submit"]').click();
      if (!passwordDialog.open || doc.getElementById("files-zip-password-error").hidden) {
        throw Error("ZIP password confirmation did not reject mismatch");
      }
      confirmPassword.value = exportPassword.value;
      passwordDialog.querySelector('button[type="submit"]').click();
      if (passwordDialog.open || exportPassword.value || confirmPassword.value) {
        throw Error("ZIP password fields were retained after submit");
      }
      const zipStatus = doc.getElementById("files-zip-status");
      for (let i = 0; i < 200 && !zipStatus.textContent.includes("ZIP saved"); i++) await wait(50);
      if (!encryptedZip || !zipStatus.textContent.includes("ZIP saved")) {
        throw Error("Encrypted ZIP export failed: " + zipStatus.textContent);
      }
      const blob = await encryptedZip;
      doc.getElementById("files-clear").click();
      win.DocBenchFiles.importFile(new win.File([blob], "encrypted.zip"));
      const target = 'button[aria-label="Preview entry: secret.txt"]';
      await until(() => filesPreview.querySelector(target));
      const key = filesPreview.querySelector('input[type="password"]');
      if (!key || !filesPreview.querySelector('button[aria-label="Preview entry: empty.txt"]')) {
        throw Error("Encrypted ZIP entries missing");
      }
      key.value = fixtureKey + "-wrong";
      filesPreview.querySelector(target).click();
      await until(() => filesPreview.textContent.includes("Incorrect ZIP password"));
      filesPreview.querySelector(".files-zip-entry-preview button").click();
      key.value = fixtureKey;
      filesPreview.querySelector(target).click();
      await until(() => filesPreview.textContent.includes("ZIP AES authenticated"));
      if (!filesPreview.textContent.includes("encrypted fixture")) throw Error("ZIP AES round trip changed contents");
    } finally {
      win.HTMLAnchorElement.prototype.click = oldAnchorClick;
      encryption.value = "none";
      doc.getElementById("files-clear").click();
    }

    document.documentElement.dataset.stage = "archive-specialist-handoff";
    doc.getElementById("document-tab").click();
    editor.value = "unsaved work";
    editor.dispatchEvent(new win.Event("input", { bubbles: true }));
    const archiveText = "first\\r\\nsecond\\r\\n";
    const handoffZip = win.fflate.zipSync({ "source.txt": win.fflate.strToU8(archiveText) });
    win.DocBenchFiles.importFile(new win.File([handoffZip], "handoff.zip"));
    await until(() => filesPreview.querySelector('button[aria-label="Preview entry: source.txt"]'));
    doc.getElementById("files-preview-open").click();
    const modal = doc.getElementById("files-preview-dialog");
    const modalBody = doc.getElementById("files-dialog-body");
    const modalReady = async (find, stage) => {
      for (let i = 0; i < 100; i++) {
        const value = find();
        if (value) return value;
        await wait(50);
      }
      throw Error("Archive handoff UI did not settle: " + stage + " · " + modalBody.textContent.slice(0, 300));
    };
    (await modalReady(() => modalBody.querySelector('button[aria-label="Preview entry: source.txt"]'), "entry")).click();
    const openEditor = await modalReady(() => [...modalBody.querySelectorAll("button")]
      .find(button => button.textContent === "Open in text editor" && !button.disabled), "editor button");
    const previousConfirm = win.confirm;
    try {
      win.confirm = () => false;
      openEditor.click();
      await modalReady(() => modalBody.querySelector('.files-zip-entry-preview [role="status"]')?.textContent === "File opening was canceled.", "cancel");
      if (!modal.open || editor.value !== "unsaved work") throw Error("Canceled handoff replaced the document or dismissed the preview");
      win.confirm = () => true;
      let modalAtActivation = null;
      doc.addEventListener("docbench:activate-workspace", () => { modalAtActivation = modal.open; }, { once: true });
      openEditor.click();
      await modalReady(() => !documentWorkspace.hidden && !modal.open, "activate");
      await wait(50); // Allow the dialog close event to run and restore/release focus.
      if (modalAtActivation !== false || editor.value !== "first\\nsecond\\n"
        || doc.getElementById("eol-select").value !== "CRLF"
        || doc.activeElement !== doc.getElementById("document-tab")) {
        throw Error("Archive handoff lost EOL, modal order or keyboard focus");
      }
    } finally {
      win.confirm = previousConfirm;
    }

    delete document.documentElement.dataset.stage;
    document.documentElement.dataset.result = "passed";
  } catch (error) {
    document.documentElement.dataset.result = "failed";
    document.body.append(String(error));
  } finally {
    void fetch("/test-finished", { method: "POST" });
  }
});
</script></body></html>`;
// Hold the parent load until the iframe finishes real browser I/O.
let pending;
let finished = false;
const server = createServer((req, res) => {
  if (req.url === "/app" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/app" ? portable : harness);
  } else if (req.url === "/test-pending") {
    if (finished) res.writeHead(204).end();
    else pending = res;
  } else if (req.url === "/test-finished") {
    finished = true;
    pending?.writeHead(204).end();
    res.writeHead(204).end();
  } else {
    res.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  const { port } = server.address();
  const { stdout } = await promisify(execFile)("google-chrome", [
    "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--timeout=20000", "--dump-dom", "http://127.0.0.1:" + port + "/",
  ], { timeout: 90000, maxBuffer: 2 * 1024 * 1024 });
  assert.match(stdout, /<html data-result="passed">/, stdout.slice(-2000));
} finally {
  await new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
}
