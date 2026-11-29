import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { promisify } from "node:util";
import { PDFDocument } from "@cantoo/pdf-lib";

const fixture = await PDFDocument.create();
fixture.setTitle("PDF runtime fixture");
fixture.addPage([100, 100]);
await fixture.attach(new Uint8Array([1]), "sample.txt");
const bytes = Buffer.from(await fixture.save()).toString("base64");
const harness = `<!doctype html><html data-result="pending"><body>
<iframe></iframe><img src="/pending" alt="" hidden>
<script type="module">
const frame = document.querySelector("iframe");
const check = (condition, message) => { if (!condition) throw Error(message); };
const requests = async () => Number(await (await fetch("/pdf-lib-requests")).text());
const navigate = (path) => new Promise(resolve => {
  frame.addEventListener("load", resolve, { once: true });
  frame.src = path;
});
const openPdf = () => {
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  const bytes = win.Uint8Array.from(atob("${bytes}"), char => char.charCodeAt(0));
  const file = new win.File([bytes], "fixture.pdf", { type: "application/pdf" });
  const detail = { file };
  doc.dispatchEvent(new win.CustomEvent("docbench:open-pdf-file", { detail, cancelable: true }));
  return detail.openPromise;
};
const verifyPdf = () => {
  const doc = frame.contentDocument;
  check(doc.querySelector("#pdf-meta-title").value === "PDF runtime fixture", "Missing PDF metadata");
  check(doc.querySelector("#pdf-attachments").textContent.includes("sample.txt"), "Missing PDF attachment");
};
async function checkDocumentParsers() {
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  const until = async (condition) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error("Document parser test timed out");
  };
  const editor = doc.querySelector("#editor");
  const format = doc.querySelector("#format-select");
  const status = doc.querySelector("#status-badge");
  const select = (select, value) => {
    select.value = value;
    select.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  const edit = (text) => {
    editor.value = text;
    editor.dispatchEvent(new win.Event("input", { bubbles: true }));
  };
  check(!win.marked && !win.jsyaml && !win.JSON5 && !win.JSONRepair, "Parser executed on initial Files screen");
  doc.querySelector("#document-tab").click();
  select(format, "md");
  edit("# Lazy heading");
  await until(() => status.textContent === "Loading parser…");
  select(doc.querySelector("#eol-select"), "CRLF");
  await until(() => doc.querySelector("#preview h1")?.textContent === "Lazy heading");
  select(format, "json");
  edit("{name:'example'}");
  doc.querySelector("#repair-button").click();
  const save = doc.querySelector("#save-button");
  check(save.disabled && doc.querySelector("#download-button").disabled, "Save can overtake pending repair");
  check(doc.querySelector("#json-convert-target").disabled, "JSON target can change while a transform is pending");
  let exports = 0;
  const picker = win.showSaveFilePicker;
  const click = win.HTMLAnchorElement.prototype.click;
  win.showSaveFilePicker = async () => {
    exports++;
    throw new win.DOMException("Test picker", "AbortError");
  };
  win.HTMLAnchorElement.prototype.click = function () {
    if (this.download) exports++;
    else click.call(this);
  };
  const pressSave = () => editor.dispatchEvent(new win.KeyboardEvent("keydown", {
    key: "s", ctrlKey: true, bubbles: true, cancelable: true,
  }));
  pressSave();
  check(exports === 0, "Save shortcut can overtake pending repair");
  await until(() => !save.disabled);
  check(JSON.parse(editor.value).name === "example", "JSON repair did not complete");
  pressSave();
  check(exports === 1, "Save shortcut did not resume after repair");
  win.showSaveFilePicker = picker;
  win.HTMLAnchorElement.prototype.click = click;
}
try {
  await navigate("/index.html");
  await checkDocumentParsers();
  frame.contentDocument.querySelector("#pdf-tab").click();
  check(await requests() === 0, "PDFLib loaded before opening a file");
  const first = await openPdf();
  check(first?.ok === false && /Could not load the PDF editing engine/.test(first.error), "Unclear PDFLib load error");
  const win = frame.contentWindow;
  const setTimer = win.setTimeout.bind(win);
  win.setTimeout = (callback, delay, ...args) => setTimer(callback, delay === 15_000 ? 500 : delay, ...args);
  const stalled = await openPdf();
  win.setTimeout = setTimer;
  check(stalled?.ok === false && /Could not load the PDF editing engine/.test(stalled.error), "Stalled PDFLib request held the open queue");
  check((await openPdf())?.ok, "PDFLib retry failed");
  verifyPdf();
  check(await requests() === 3, "Expected a failed, stalled and successful PDFLib request");
  await navigate("/portable.html");
  check(!frame.contentWindow.PDFLib, "Portable PDFLib executed before opening a file");
  frame.contentDocument.querySelector("#pdf-tab").click();
  check((await openPdf())?.ok, "Portable PDF open failed");
  verifyPdf();
  check(await requests() === 3, "Portable PDF attempted to fetch PDFLib");
  document.documentElement.dataset.result = "passed";
} catch (error) {
  document.documentElement.dataset.result = "failed";
  document.body.append(String(error));
} finally {
  void fetch("/done", { method: "POST" });
}
</script></body></html>`;

const contentTypes = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};
let pending;
let finished = false;
let pdfLibRequests = 0;
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://127.0.0.1");
  switch (pathname) {
    case "/": return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(harness);
    case "/pending":
      if (finished) return res.writeHead(204).end();
      pending = res;
      return;
    case "/done":
      finished = true;
      pending?.writeHead(204).end();
      return res.writeHead(204).end();
    case "/pdf-lib-requests": return res.writeHead(200, { "Cache-Control": "no-store" }).end(String(pdfLibRequests));
    case "/vendor/pdf-lib.min.js":
      if (++pdfLibRequests === 1) return res.writeHead(503, { "Cache-Control": "no-store" }).end();
      if (pdfLibRequests === 2) {
        res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
        res.write("/* Download stalled");
        return;
      }
      break;
  }
  try {
    const file = await readFile(new URL("../public" + pathname, import.meta.url));
    if (["/vendor/marked.umd.js", "/vendor/jsonrepair.min.js"].includes(pathname)) {
      await new Promise(resolve => setTimeout(resolve, 450));
    }
    res.writeHead(200, { "Content-Type": contentTypes[extname(pathname)] || "application/octet-stream" }).end(file);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  const { port } = server.address();
  const { stdout } = await promisify(execFile)("google-chrome", [
    "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--timeout=20000", "--dump-dom", "http://127.0.0.1:" + port + "/",
  ], { timeout: 90_000, maxBuffer: 2 * 1024 * 1024 });
  assert.match(stdout, /<html data-result="passed">/, stdout.slice(-2000));
} finally {
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}
