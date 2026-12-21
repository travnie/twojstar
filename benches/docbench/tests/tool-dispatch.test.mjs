import assert from "node:assert/strict";
import test from "node:test";
import { dispatchToTool } from "../public/tool-dispatch.mjs";

const action = { mode: "pdf", event: "docbench:open-pdf-file", label: "Open in PDF tools" };
const file = new File(["%PDF-1.4\n"], "report.pdf", { type: "application/pdf" });

// document-like target: dispatchEvent returns true when the event was not
// cancelled, false when a handler called preventDefault().
function fakeDoc(handler = null) {
  const dispatched = [];
  return {
    dispatched,
    dispatchEvent(event) {
      dispatched.push(event);
      if (!handler) return true;
      return handler(event);
    },
  };
}

function recordingStatus() {
  const calls = [];
  return { calls, setStatus: (message, failed = false) => calls.push({ message, failed }) };
}

const ack = (openPromise) => (event) => {
  if (event.type !== action.event) return true;
  event.preventDefault();
  event.detail.openPromise = openPromise;
  return false;
};

test("uncancelled event reports the tool as not ready", async () => {
  const doc = fakeDoc();
  const status = recordingStatus();
  const ok = await dispatchToTool(action, file, { doc, setStatus: status.setStatus });
  assert.equal(ok, false);
  assert.deepEqual(status.calls, [{ message: "The selected tool is not ready. Try again.", failed: true }]);
  assert.equal(doc.dispatched.length, 1);
  assert.equal(doc.dispatched[0].type, action.event);
  assert.equal(doc.dispatched[0].detail.file, file);
});

test("cancelled event without openPromise reports no acknowledgement", async () => {
  const doc = fakeDoc((event) => {
    event.preventDefault();
    return false;
  });
  const status = recordingStatus();
  const ok = await dispatchToTool(action, file, { doc, setStatus: status.setStatus });
  assert.equal(ok, false);
  assert.deepEqual(status.calls, [{ message: "The selected tool did not acknowledge opening.", failed: true }]);
});

test("cancelled open result keeps normal styling", async () => {
  const doc = fakeDoc(ack(Promise.resolve({ ok: false, cancelled: true })));
  const status = recordingStatus();
  const ok = await dispatchToTool(action, file, { doc, setStatus: status.setStatus });
  assert.equal(ok, false);
  assert.deepEqual(status.calls, [{ message: "File opening was canceled.", failed: false }]);
});

test("failed open result reports the error with error styling", async () => {
  const doc = fakeDoc(ack(Promise.resolve({ ok: false, error: "Decoder missing." })));
  const status = recordingStatus();
  const ok = await dispatchToTool(action, file, { doc, setStatus: status.setStatus });
  assert.equal(ok, false);
  assert.deepEqual(status.calls, [{ message: "Decoder missing.", failed: true }]);
});

test("rejected openPromise reports the error", async () => {
  const doc = fakeDoc(ack(Promise.reject(new Error("boom"))));
  const status = recordingStatus();
  const sheet = { open: true, closed: false, close() { this.closed = true; } };
  const ok = await dispatchToTool(action, file, { doc, sheet, setStatus: status.setStatus });
  assert.equal(ok, false);
  assert.deepEqual(status.calls, [{ message: "boom", failed: true }]);
  assert.equal(sheet.closed, false);
  assert.equal(doc.dispatched.length, 1);
});

test("success closes the sheet and activates the workspace mode", async () => {
  const doc = fakeDoc(ack(Promise.resolve({ ok: true })));
  const status = recordingStatus();
  const sheet = { open: true, closed: false, close() { this.closed = true; } };
  const ok = await dispatchToTool(action, file, { doc, sheet, setStatus: status.setStatus });
  assert.equal(ok, true);
  assert.deepEqual(status.calls, []);
  assert.equal(sheet.closed, true);
  assert.equal(doc.dispatched.length, 2);
  assert.equal(doc.dispatched[1].type, "docbench:activate-workspace");
  assert.deepEqual(doc.dispatched[1].detail, { mode: "pdf", focus: true });
});

test("success without a sheet still activates the workspace", async () => {
  const doc = fakeDoc(ack(Promise.resolve({ ok: true })));
  const status = recordingStatus();
  const ok = await dispatchToTool(action, file, { doc, setStatus: status.setStatus });
  assert.equal(ok, true);
  assert.equal(doc.dispatched.at(-1).detail.mode, "pdf");
});
