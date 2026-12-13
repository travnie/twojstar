import assert from "node:assert/strict";
import test from "node:test";
import { zipSync } from "fflate";
import { PDFDocument } from "@cantoo/pdf-lib";
import { readZipIndex } from "../public/zip-index.mjs";
import { extractZipEntry, createMemoryExtractSink, ZIP_EXTRACT_LIMITS } from "../public/zip-extract.mjs";
import { inspectLocalFile } from "../public/file-signatures.mjs";
import { resolveFileTool } from "../public/file-routing.mjs";

const zipApi = await import("fflate");
const MAX_ARCHIVE_PREVIEW_BYTES = 8 * 1024 * 1024;

async function makePdfBytes() {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  doc.setTitle("Archive preview fixture");
  return new Uint8Array(await doc.save());
}

async function extractEntry(archive, path) {
  const index = await readZipIndex(archive);
  const entry = index.entries.find((item) => item.name === path);
  assert.ok(entry, `entry ${path} missing from ZIP index`);
  const { output } = await extractZipEntry(archive, entry, {
    zipApi,
    directoryOffset: index.directoryOffset,
    sink: createMemoryExtractSink({ maxBytes: MAX_ARCHIVE_PREVIEW_BYTES }),
  });
  return new File([output], path.split("/").at(-1));
}

test("PDF entry inside a ZIP routes to PDF preview and stays within the archive preview budget", async () => {
  const pdfBytes = await makePdfBytes();
  assert.ok(pdfBytes.length < MAX_ARCHIVE_PREVIEW_BYTES);
  const archive = new Blob([zipSync({ "docs/report.pdf": pdfBytes })]);
  const extracted = await extractEntry(archive, "docs/report.pdf");
  const info = await inspectLocalFile(extracted);
  assert.equal(info.format, "pdf");
  assert.equal(info.signature, "pdf");
  assert.equal(resolveFileTool(info, extracted.size)?.mode, "pdf");
});

test("extracted archive-entry bytes parse as a valid PDF with page geometry", async () => {
  const pdfBytes = await makePdfBytes();
  const archive = new Blob([zipSync({ "report.pdf": pdfBytes })]);
  const extracted = await extractEntry(archive, "report.pdf");
  // The browser preview opens these bytes with pdf.js; in Node the legacy
  // build exercises the same parser without a canvas.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(await extracted.arrayBuffer()),
    enableScripting: false,
    isEvalSupported: false,
    isOffscreenCanvasSupported: false,
  });
  try {
    const pdf = await loadingTask.promise;
    assert.equal(pdf.numPages, 1);
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    assert.ok(Math.round(viewport.width) === 595 && Math.round(viewport.height) === 842);
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
});

test("DOCX entry inside a ZIP keeps the converter route and is not sent to the PDF page renderer", async () => {
  const docxBytes = zipSync({ "[Content_Types].xml": new TextEncoder().encode("<Types/>") });
  const archive = new Blob([zipSync({ "report.docx": docxBytes })]);
  const extracted = await extractEntry(archive, "report.docx");
  const info = await inspectLocalFile(extracted);
  assert.equal(info.format, "zip");
  assert.equal(info.extensionHint, "docx");
  assert.equal(resolveFileTool(info, extracted.size)?.mode, "pdf");
  assert.equal(info.format === "pdf" && info.signature === "pdf", false);
});

test("PDF entry larger than the archive preview budget is rejected before rendering", async () => {
  const big = new Uint8Array(MAX_ARCHIVE_PREVIEW_BYTES + 1);
  big.set([0x25, 0x50, 0x44, 0x46, 0x2d], 0); // "%PDF-"
  const archive = new Blob([zipSync({ "big.pdf": [big, { level: 0 }] })]);
  const index = await readZipIndex(archive);
  const entry = index.entries.find((item) => item.name === "big.pdf");
  await assert.rejects(
    extractZipEntry(archive, entry, {
      zipApi,
      directoryOffset: index.directoryOffset,
      sink: createMemoryExtractSink({ maxBytes: MAX_ARCHIVE_PREVIEW_BYTES }),
      limits: { ...ZIP_EXTRACT_LIMITS, maxEntryBytes: MAX_ARCHIVE_PREVIEW_BYTES },
    }),
    /size limit/i,
  );
});
