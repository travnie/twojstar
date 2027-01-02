import { inspectLocalFile } from "./file-signatures.mjs";
import { readQoiHeader } from "./qoi-decode.mjs";
import { metadataKind, inspectEmbeddedMetadata, inspectAudioSignalFile } from "./file-metadata.mjs";
import { repairMp3IndexCounts } from "./framed-audio-integrity.mjs";
import { readZipIndex } from "./zip-index.mjs";
import { runWasmArchiveJob, wasmArchiveEntryReason, wasmArchiveBatchReason } from "./archive-engine.mjs";
import { decompressGzipTar, readTarIndex } from "./tar-index.mjs";
import { readIsoIndex } from "./iso-browser.mjs";
import { createZipTree } from "./zip-tree.mjs";
import { ZIP_EXTRACT_LIMITS, zipEntryEligibility, planZipExtraction,
  extractZipEntry, createMemoryExtractSink, createVerifySink } from "./zip-extract.mjs";
import { createFileStore, adjacentVisibleId, createFileIngress, childFolders, importLocalFile } from "./file-store.mjs";
import { isTextFile, resolveFileTool } from "./file-routing.mjs";
import { dispatchToTool } from "./tool-dispatch.mjs";
import { countDocumentStats } from "./token-counter-core.mjs";
import { ZIP_PACK_LIMITS, planZipEntries, createMemoryZipSink, packZip, packZipAes } from "./zip-pack.mjs";
import { sha256File, findDuplicateGroups } from "./file-hash.mjs";
import { createPar2 } from "./par2-create.mjs";
import { createPar2Workspace, isPar2FileName, par2BaseName, par2WorkspaceCapabilities } from "./par2-workspace.mjs";
import { createArchiveWorkspace, sanitizeEmbeddedMetadata } from "./workspace-inspect.mjs";

const getNode = (selector) => document.querySelector(selector);
const { formatBytes, bindFileDrop } = globalThis.BenchLocalFiles;
const fileInput = getNode("#files-input");
const list = getNode("#files-list");
const metadata = getNode("#files-metadata");
const fileReference = getNode("#file-format-reference");
const preview = getNode("#files-preview");
const heading = getNode("#files-selected");
const status = getNode("#files-status");
const count = getNode("#files-count");
const clearButton = getNode("#files-clear");
const removeButton = getNode("#files-remove");
const previewButton = getNode("#files-preview-open");
const inspectButton = getNode("#files-inspect-open");
const inspectorClose = getNode("#files-inspect-close");
const inspector = getNode("#files-inspector");
const inspectorHome = inspector.parentElement;
const inspectorSheet = getNode("#files-inspector-sheet");
const inspectorSummary = status.parentElement;
const previewSummary = getNode("#files-preview-summary");
const previewCaption = getNode("#files-preview-caption");
const inspectorViewport = matchMedia("(max-width: 800px)");
const filesPanel = getNode("#files-workspace");
const toolButton = getNode("#files-open-tool");
const audioOpenButton = getNode("#files-play-audio");
const audioDock = getNode("#files-audio-dock");
const audioDockTitle = getNode("#files-audio-title");
const audioDockStatus = getNode("#files-audio-status");
const audioDockPlayer = getNode("#files-audio-player");
const toolActions = getNode("#files-inspector-actions");
const folderInput = getNode("#files-folder-input");
const folderNavigation = getNode("#files-folder-navigation");
const folderPath = getNode("#files-folder-path");
const folderTree = getNode("#files-folder-tree");
const selectionSize = getNode("#files-selection-size");
const search = getNode("#files-search");
const sort = getNode("#files-sort");
const viewList = getNode("#files-view-list");
const viewGrid = getNode("#files-view-grid");
const selectVisible = getNode("#files-select-visible");
const packZipButton = getNode("#files-pack-zip");
const compressionSelect = getNode("#files-zip-compression");
const encryptionSelect = getNode("#files-zip-encryption");
const zipPasswordDialog = getNode("#files-zip-password-dialog");
const zipPasswordForm = getNode("#files-zip-password-form");
const zipExportPassword = getNode("#files-zip-export-password");
const zipExportConfirm = getNode("#files-zip-export-confirm");
const zipPasswordError = getNode("#files-zip-password-error");
const cancelZipButton = getNode("#files-zip-cancel");
const zipProgress = getNode("#files-zip-progress");
const zipStatus = getNode("#files-zip-status");
const duplicatesButton = getNode("#files-duplicates");
const par2CreateButton = getNode("#files-par2-create");
const par2RedundancySelect = getNode("#files-par2-redundancy");
const par2Progress = getNode("#files-par2-progress");
const par2JobStatus = getNode("#files-par2-job-status");
const cancelPar2Button = getNode("#files-par2-cancel");
const par2Panel = getNode("#files-par2-panel");
const par2Status = getNode("#files-par2-status");
const par2VerifyButton = getNode("#files-par2-verify");
const par2RepairButton = getNode("#files-par2-repair");
const par2Results = getNode("#files-par2-results");
const hashButton = getNode("#files-hash");
const embeddedButton = getNode("#files-read-metadata");
const embeddedPanel = getNode("#files-embedded-metadata");
const embeddedStatus = getNode("#files-embedded-status");
const embeddedFields = getNode("#files-embedded-fields");
const embeddedCover = getNode("#files-embedded-cover");
const mp3IndexButton = getNode("#files-mp3-index-check");
const mp3IndexPanel = getNode("#files-mp3-index");
const mp3IndexStatus = getNode("#files-mp3-index-status");
const mp3IndexFields = getNode("#files-mp3-index-fields");
const mp3IndexDownload = getNode("#files-mp3-index-download");
const signalButton = getNode("#files-analyze-audio");
const signalPanel = getNode("#files-audio-signal");
const signalOptions = getNode("#files-signal-options");
const signalMode = getNode("#files-signal-mode");
const signalScopeNote = getNode("#files-signal-scope-note");
const signalWindow = getNode("#files-signal-window");
const signalStart = getNode("#files-signal-start");
const signalDuration = getNode("#files-signal-duration");
const signalProgress = getNode("#files-signal-progress");
const signalStatus = getNode("#files-signal-status");
const signalFields = getNode("#files-signal-fields");
const signalChannels = getNode("#files-signal-channels");
const dialog = getNode("#files-preview-dialog");
const dialogBody = getNode("#files-dialog-body");
const dialogHeading = getNode("#files-dialog-name");
const dialogPrevious = getNode("#files-dialog-previous");
const dialogNext = getNode("#files-dialog-next");
const dialogPosition = getNode("#files-dialog-position");

const MAX_FILES = 100;
const MAX_TEXT_BYTES = 128 * 1024;
const MAX_IMAGE_BYTES = 48 * 1024 * 1024;
const MAX_HEX_BYTES = 256;
const MAX_ARCHIVE_PREVIEW_BYTES = 8 * 1024 * 1024;
const MAX_NESTED_ARCHIVES = 3;
const ZIP_PREVIEW_LIMITS = Object.freeze({
  ...ZIP_EXTRACT_LIMITS,
  maxEntryBytes: MAX_ARCHIVE_PREVIEW_BYTES,
});
const IMAGE_FORMATS = new Set(["jpeg", "png", "gif", "webp", "avif", "bmp", "ico", "jxl", "heic", "heif", "tiff", "qoi"]);
const AUDIO_FORMATS = new Set(["mp3", "aac", "opus", "vorbis", "flac", "wav", "aiff", "ogg", "m4a"]);
const VIDEO_FORMATS = new Set(["mp4", "webm", "mov", "matroska"]);

const store = createFileStore({ limit: 100 });
const previewUrls = new Map();
const zipJobs = new Map();
const archiveViews = new Map();
const nestedPreviews = new WeakMap();
const gzipReads = new Map();
let selectionRevision = 0;
let inspectorRevision = 0;
let viewMode = "list";
let query = "";
let folder = "";
let sortBy = "name";
let activeRendered = null;
let activeTool = null;
let activeAudioTool = null;
let audioDockId = null;
let audioDockUrl = null;
let dialogIds = [];
let dialogId = null;
let dialogRevision = 0;
let dialogFocusReturn = null;
let zipController = null;
let zipFinalizing = false;
let par2JobController = null;
let par2PanelController = null;
let par2LastVerify = null;

// One PAR2 adapter behind both the visible panel and the WebMCP tools.
// Imports must not steal the active entry or abort a running panel job:
// store.addFiles() activates the new entry synchronously, so suppress panel
// resets while importing and restore the previous active/selection after.
let par2Importing = 0;
const par2ImportFile = (name, blob) => {
  const activeBefore = store.activeId();
  const selectionBefore = store.selectedIds();
  par2Importing++;
  let result;
  try {
    result = importLocalFile(
      store,
      new File([blob], name, { type: blob.type || "application/octet-stream" }),
      () => {},
      () => true,
    );
  } finally {
    par2Importing--;
  }
  if (result.ok) {
    if (activeBefore && store.get(activeBefore)) store.setActive(activeBefore);
    if (selectionBefore.length) store.setSelection(selectionBefore);
  }
  return result;
};
const par2Workspace = createPar2Workspace({
  listEntries: () => store.visible({}),
  getEntry: (id) => store.get(id),
  importFile: par2ImportFile,
  getSpark: () => globalThis.SparkMD5,
});
const archiveWorkspace = createArchiveWorkspace({ getEntry: (id) => store.get(id) });

// Embedded-metadata read for WebMCP: same worker path as the visible panel,
// GPS fields only with explicit opt-in, cover bytes never returned.
async function readEmbeddedMetadata(id, { includeGps = false } = {}, signal) {
  const entry = store.get(id);
  if (!entry) return { ok: false, error: "Unknown or stale file ID." };
  try {
    const info = await inspectLocalFile(entry.file);
    const kind = metadataKind(info.format) || (!info.mismatch ? metadataKind(info.extensionHint) : "");
    if (!kind) return { ok: false, error: "No embedded metadata support for this file.", format: info.format || null };
    const result = await inspectEmbeddedMetadata(entry.file, kind, signal);
    return sanitizeEmbeddedMetadata(result, { includeGps });
  } catch (error) {
    if (error?.name === "AbortError") return { ok: false, error: "Canceled.", canceled: true };
    return { ok: false, error: error?.message || String(error) };
  }
}
let dupController = null;
let dupReport = null;
let dupScanIds = "";
let dupScanActiveId = null;
let lastDupResult = null;
let lastDupScanActiveId = null;
let lastDupScanIds = "";
let dupRestorePending = false;
let hashJob = null;
const hashCache = new Map();
let embeddedKind = "";
let embeddedJob;
let embeddedCoverUrl = "";

function resetEmbeddedMetadata() {
  embeddedJob?.abort();
  embeddedJob = undefined;
  embeddedButton.disabled = false;
  embeddedPanel.hidden = true;
  embeddedFields.replaceChildren();
  embeddedCover.hidden = true;
  embeddedCover.removeAttribute("src");
  if (embeddedCoverUrl) URL.revokeObjectURL(embeddedCoverUrl);
  embeddedCoverUrl = "";
}

async function readActiveMetadata() {
  const entry = store.get(store.activeId());
  if (!entry || !embeddedKind || embeddedJob) return;
  resetEmbeddedMetadata();
  const controller = new AbortController();
  embeddedJob = controller;
  embeddedButton.disabled = true;
  embeddedPanel.hidden = false;
  embeddedStatus.textContent = "Reading embedded metadata…";
  try {
    const result = await inspectEmbeddedMetadata(entry.file, embeddedKind, controller.signal);
    if (embeddedJob !== controller) return;
    for (const [label, value] of result.fields) embeddedFields.append(field(label, value));
    if (result.cover) {
      embeddedCoverUrl = URL.createObjectURL(result.cover);
      embeddedCover.src = embeddedCoverUrl;
      embeddedCover.hidden = false;
    }
    embeddedStatus.textContent = result.location ? "Location coordinates are embedded in this image."
      : result.truncated ? "Embedded metadata · first 16 tracks shown."
      : result.fields.length ? "Embedded metadata" : "No supported embedded metadata found.";
  } catch (error) {
    if (embeddedJob === controller) embeddedStatus.textContent = error.message;
  } finally {
    if (embeddedJob === controller) {
      embeddedJob = undefined;
      embeddedButton.disabled = false;
    }
  }
}

let mp3IndexJob;
let mp3IndexCopy;
function resetMp3Index() {
  mp3IndexJob?.abort();
  mp3IndexJob = undefined;
  mp3IndexCopy = undefined;
  mp3IndexButton.textContent = "Check MP3 index";
  mp3IndexPanel.hidden = true;
  mp3IndexDownload.hidden = true;
  mp3IndexStatus.textContent = "";
  mp3IndexFields.replaceChildren();
}

async function checkActiveMp3Index() {
  if (mp3IndexJob) {
    mp3IndexJob.abort();
    return;
  }
  const id = store.activeId();
  const entry = store.get(id);
  if (!entry || mp3IndexButton.hidden) return;
  resetMp3Index();
  const controller = new AbortController();
  mp3IndexJob = controller;
  mp3IndexButton.textContent = "Cancel MP3 scan";
  mp3IndexPanel.hidden = false;
  mp3IndexStatus.textContent = "Scanning complete MP3 frame chain…";
  try {
    const result = await repairMp3IndexCounts(entry.file, {
      signal: controller.signal,
      onProgress: (done, total) => {
        if (mp3IndexJob === controller && !controller.signal.aborted) {
          mp3IndexStatus.textContent = `Scanning MP3 index · ${Math.floor(100 * done / total)}%`;
        }
      },
    });
    if (mp3IndexJob !== controller || store.get(id)?.file !== entry.file || store.activeId() !== id) return;
    if (controller.signal.aborted) throw new DOMException("Canceled.", "AbortError");
    if (result.status === "unavailable") {
      mp3IndexStatus.textContent = `No repair: ${result.reason}`;
      return;
    }
    mp3IndexStatus.textContent = result.status === "unchanged"
      ? "Index counts match the complete frame chain."
      : "Corrected counts ready. Audio, seek table and other tags unchanged; payload not decoded.";
    mp3IndexFields.append(field("Index", result.type), field("Observed frames", String(result.frames)), field("MPEG bytes", String(result.bytes)));
    for (const change of result.changes) mp3IndexFields.append(field(change.label, `${change.previous} → ${change.expected}`));
    if (result.status === "repaired") {
      mp3IndexCopy = { id, file: entry.file, blob: result.blob, name: entry.name.replace(/\.mp3$/i, "") + ".repaired.mp3" };
      mp3IndexDownload.hidden = false;
    }
  } catch (error) {
    if (mp3IndexJob === controller) mp3IndexStatus.textContent = controller.signal.aborted
      ? "MP3 scan canceled." : `MP3 scan failed: ${error?.message || String(error)}`;
  } finally {
    if (mp3IndexJob === controller) {
      mp3IndexJob = undefined;
      mp3IndexButton.textContent = "Check MP3 index";
    }
  }
}

let signalJob;
function signalSupported(info) {
  const format = info.format || (!info.mismatch ? info.extensionHint : "");
  return (AUDIO_FORMATS.has(format) && format !== "aiff") || VIDEO_FORMATS.has(format);
}

async function readAudioSignal(id, signal, options, onProgress) {
  const entry = store.get(id);
  if (!entry) return { ok: false, error: "Unknown or stale file ID." };
  try {
    if (!signalSupported(await inspectLocalFile(entry.file))) return { ok: false, error: "No audio signal support for this format." };
    if (store.get(id)?.file !== entry.file) return { ok: false, error: "Unknown or stale file ID." };
    const result = await inspectAudioSignalFile(entry.file, signal, options, onProgress);
    if (store.get(id)?.file !== entry.file) return { ok: false, error: "Unknown or stale file ID." };
    return { ok: true, ...result };
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") return { ok: false, canceled: true, error: "Canceled." };
    return { ok: false, error: error?.message || String(error) };
  }
}

// Agent surface returns scalar diagnostics only, never PCM or waveform bins.
async function analyzeAudioSignal(id, signal, options) {
  const result = await readAudioSignal(id, signal, options);
  if (!result.ok) return result;
  return { ...result, channels: result.channels.map(({ waveform, ...stats }) => stats) };
}

function setSignalInputsDisabled(disabled) {
  for (const control of [signalMode, signalStart, signalDuration]) control.disabled = disabled;
}

function resetAudioSignal() {
  signalJob?.abort();
  signalJob = undefined;
  signalButton.textContent = "Analyze audio";
  signalPanel.hidden = true;
  signalProgress.hidden = true;
  setSignalInputsDisabled(false);
  signalStatus.textContent = "";
  signalStatus.classList.remove("files-error");
  signalFields.replaceChildren();
  signalChannels.replaceChildren();
}

function signalDb(value) {
  if (value === null) return "Unavailable";
  if (value === 0) return "−∞ dBFS";
  const db = (20 * Math.log10(value)).toFixed(2);
  return (db === "-0.00" ? "0.00" : db) + " dBFS";
}

function signalSeconds(frame, rate, start = 0) {
  return frame === null ? "—" : (start + frame / rate).toFixed(3) + " s";
}

function renderSignalWaveform(canvas, channel, result) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  const theme = getComputedStyle(canvas);
  const mid = height / 2;
  ctx.strokeStyle = theme.getPropertyValue("--line").trim() || "#48505a";
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(width, mid);
  ctx.stroke();
  ctx.strokeStyle = theme.getPropertyValue("--accent").trim() || "#5fc9b5";
  ctx.lineWidth = Math.max(1.5, width * result.bucketFrames / result.endFrame);
  const y = value => mid - Math.max(-1, Math.min(1, value)) * (mid - 2);
  ctx.beginPath();
  channel.waveform.forEach((range, i) => {
    if (!range) return;
    const start = i * result.bucketFrames;
    const end = Math.min(start + result.bucketFrames, result.endFrame);
    const x = width * (start + end) / (2 * result.endFrame);
    const top = y(range[1]);
    ctx.moveTo(x, top);
    ctx.lineTo(x, Math.max(top + 1, y(range[0])));
  });
  ctx.stroke();
}

function renderAudioSignal(result) {
  const { rate, start, firstFrame, endFrame, decodedFrames } = result;
  const scope = result.scanMode === "full" ? "Track scan" : result.scanMode === "window" ? "Measured window" : "Measured prefix";
  signalStatus.textContent = scope + " · " + (result.stop === "iterator ended" ? "decoder iterator ended" : result.stop) + ". Signal cues, not proof of damage.";
  for (const [label, value] of [
    ["Primary audio track", result.track + " · " + result.codec + " · " + rate + " Hz"],
    ["Decoded coverage", signalSeconds(firstFrame, rate, start) + " – " + signalSeconds(endFrame, rate, start) + " · " + signalSeconds(decodedFrames, rate) + " measured"],
    ["Scan window", signalSeconds(0, rate, start) + " – " + signalSeconds(result.maxFrames, rate, start) + " max · " + decodedFrames.toLocaleString("en-US") + " frames/channel"],
    ["Timestamp gaps", result.gaps + " · " + signalSeconds(result.gapFrames, rate) + (result.gaps ? " · first at " + signalSeconds(result.firstGapFrame, rate, start) : "")],
    ["Timestamp overlaps", result.overlaps + " · " + signalSeconds(result.overlapFrames, rate) + " skipped"],
  ]) signalFields.append(field(label, value));
  if (result.flacMd5) {
    const { status, reason, expected, actual, framesHashed, declaredFrames, bitsPerSample } = result.flacMd5;
    const label = status === "match" ? "Match" : status === "mismatch" ? "Mismatch · source checksum or decoder output differs"
      : status === "inconclusive" ? "Inconclusive" : "Not checked";
    signalFields.append(field("FLAC decoded MD5", label + (reason ? " · " + reason : "")));
    if (expected) signalFields.append(field("STREAMINFO MD5", expected));
    if (actual) signalFields.append(field("Decoded PCM MD5", actual));
    if (declaredFrames !== undefined) signalFields.append(field("FLAC checksum coverage",
      (framesHashed ?? 0).toLocaleString("en-US") + " / " + declaredFrames.toLocaleString("en-US") + " frames/channel · " + bitsPerSample + "-bit"));
  }
  result.channels.forEach((channel, i) => {
    const card = element("div", "files-signal-channel");
    const title = element("strong", "", "Channel " + (i + 1));
    title.dataset.i18nSkip = "";
    const canvas = element("canvas");
    canvas.width = 640;
    canvas.height = 96;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Channel " + (i + 1) + " min/max waveform, full scale ±1");
    const axis = element("p", "files-note", signalSeconds(0, rate, start) + " – " + signalSeconds(endFrame, rate, start) + " · ±1 full scale");
    axis.dataset.i18nSkip = "";
    const values = element("dl", "files-metadata");
    for (const [label, value] of [
      ["Peak (sample)", signalDb(channel.peak)],
      ["RMS", signalDb(channel.rms)],
      ["DC offset", channel.dc === null ? "Unavailable" : channel.dc.toPrecision(4)],
      ["Near full scale (≥0.999)", channel.fullScale + " samples · " + channel.fullScaleRuns + " runs (3+)"],
      ["Quiet ≤−60 dBFS (≥250 ms)", channel.silenceRuns + " · longest " + signalSeconds(channel.longestSilenceFrames, rate) + (channel.silenceRuns ? " · first at " + signalSeconds(channel.firstSilenceFrame, rate, start) : "")],
      ["Impulse candidates (1 sample)", String(channel.impulses) + (channel.impulses ? " · first at " + signalSeconds(channel.firstImpulseFrame, rate, start) : "")],
      ["Non-finite samples", String(channel.nonFinite)],
    ]) values.append(field(label, value));
    card.append(title, canvas, axis, values);
    signalChannels.append(card);
    renderSignalWaveform(canvas, channel, result);
  });
}

async function readActiveAudioSignal() {
  if (signalJob) {
    signalJob.abort();
    return;
  }
  const id = store.activeId();
  if (!id || signalButton.hidden) return;
  const mode = signalMode.value;
  if (mode === "window" && (!signalStart.reportValidity() || !signalDuration.reportValidity()
      || !Number.isFinite(signalStart.valueAsNumber) || !Number.isFinite(signalDuration.valueAsNumber))) return;
  const options = mode === "window"
    ? { mode, startSeconds: signalStart.valueAsNumber, durationSeconds: signalDuration.valueAsNumber }
    : { mode };
  resetAudioSignal();
  const controller = new AbortController();
  signalJob = controller;
  signalButton.textContent = "Cancel analysis";
  signalPanel.hidden = false;
  setSignalInputsDisabled(true);
  signalProgress.hidden = false;
  signalStatus.textContent = "Decoding audio…";
  try {
    const result = await readAudioSignal(id, controller.signal, options, progress => {
      if (signalJob !== controller || controller.signal.aborted) return;
      signalStatus.textContent = `Decoding · ${progress.measuredSeconds.toFixed(2)} s measured · timestamp ${progress.timestamp.toFixed(2)} s`;
    });
    if (signalJob !== controller) return;
    if (result.ok) {
      renderAudioSignal(result);
      if (!filesPanel.hidden && (!inspectorViewport.matches || inspectorSheet.open)) {
        signalPanel.scrollIntoView({ block: "start" });
      }
    } else {
      signalStatus.textContent = result.error;
      signalStatus.classList.toggle("files-error", !result.canceled);
    }
  } catch (error) {
    if (signalJob === controller) {
      signalStatus.textContent = error?.message || "Could not display audio analysis.";
      signalStatus.classList.add("files-error");
    }
  } finally {
    if (signalJob === controller) {
      signalJob = undefined;
      signalButton.textContent = "Analyze audio";
      signalProgress.hidden = true;
      setSignalInputsDisabled(false);
    }
  }
}

function isCurrentPreview(target, revision) {
  if (target === dialogBody) return dialog.open && revision === dialogRevision;
  if (target === preview) return revision === selectionRevision;
  return nestedPreviews.get(target)?.isCurrent() === true;
}

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = String(value);
  return node;
}

function setStatus(message, failed = false) {
  status.textContent = message;
  status.classList.toggle("files-error", failed);
}

function syncInspectorStatus() {
  const target = inspector.parentElement === inspectorSheet && !inspectorSheet.open
    ? previewSummary : inspectorSummary;
  if (status.parentElement !== target) target.append(status);
}

function syncInspectorLayout() {
  const useSheet = inspectorViewport.matches;
  const moveFocus = !useSheet && (inspectorSheet.open || document.activeElement === inspectButton);
  if (!useSheet && inspectorSheet.open) inspectorSheet.close();
  (useSheet ? inspectorSheet : inspectorHome).append(inspector);
  inspectButton.hidden = !useSheet;
  inspectorClose.hidden = !useSheet;
  previewCaption.hidden = useSheet;
  syncInspectorStatus();
  if (moveFocus && !filesPanel.hidden) heading.focus();
}

function closeAudioDock() {
  audioDockPlayer.pause();
  audioDockPlayer.removeAttribute("src");
  audioDockPlayer.load();
  if (audioDockUrl) URL.revokeObjectURL(audioDockUrl);
  audioDockUrl = null;
  audioDockId = null;
  audioDock.hidden = true;
  audioDockStatus.textContent = "";
}

const diagnosticsWorkers = new Map();
const qoiJobs = new Map();

function releasePreview(target = preview) {
  qoiJobs.get(target)?.abort();
  qoiJobs.delete(target);
  gzipReads.get(target)?.abort();
  gzipReads.delete(target);
  const diagnostics = diagnosticsWorkers.get(target);
  if (diagnostics) {
    diagnostics.worker.terminate();
    if (diagnostics.blobUrl) URL.revokeObjectURL(diagnostics.blobUrl);
    diagnosticsWorkers.delete(target);
  }
  archiveViews.get(target)?.close();
  archiveViews.delete(target);
  const job = zipJobs.get(target);
  if (job) {
    job.controller.abort();
    zipJobs.delete(target);
    renderList();
  }
  const media = target.querySelector("audio, video");
  if (media) {
    media.pause();
    media.removeAttribute("src");
    media.load();
  }
  target.replaceChildren();
  const url = previewUrls.get(target);
  if (url) URL.revokeObjectURL(url);
  previewUrls.delete(target);
}

function emptyPreview(message, target = preview) {
  target.append(element("p", "files-empty", message));
}

function field(label, value) {
  const wrapper = element("div", "files-meta-field");
  const body = element("dd", "", value === null || value === "" ? "Unknown" : value);
  body.dataset.i18nSkip = "";
  wrapper.append(element("dt", "", label), body);
  return wrapper;
}

function appendMetadata(info, timeMs) {
  metadata.replaceChildren();
  const fields = [
    ["Name", info.name],
    ["Size", `${formatBytes(info.size)} (${info.size.toLocaleString("en-US")} bytes)`],
    ["Detected", `${info.label} · ${info.family}`],
    ["Evidence", info.evidence],
    ["Signature", info.signature || "None"],
    ["Extension", info.extensionHint || "None"],
    ["Browser MIME", info.declaredMime || "Unspecified"],
    ["MIME hint", info.mimeHint || "None"],
    ["Modified", info.lastModified ? new Date(info.lastModified).toLocaleString() : "Unknown"],
    ["Header read", formatBytes(info.bytesInspected)],
    ["Inspection", `${timeMs.toFixed(1)} ms (local)`],
  ];
  for (const [label, value] of fields) metadata.append(field(label, value));
  if (info.mismatch) {
    metadata.prepend(field("Warning", "File signature disagrees with name or MIME. Trust the signature."));
  }
}

function cachedHash(entry) {
  const hit = hashCache.get(entry.id);
  return hit && hit.size === entry.size && hit.modified === entry.modified ? hit.hex : null;
}

function pruneHashCache() {
  for (const id of [...hashCache.keys()]) {
    if (!store.get(id)) hashCache.delete(id);
  }
}

function filterDupReport(result) {
  const groups = result.groups
    .map((group) => ({ ...group, members: group.members.filter((member) => store.get(member.id)) }))
    .filter((group) => group.members.length > 1);
  return { ...result, groups };
}

function setHashField(hex) {
  let wrapper = null;
  for (const node of metadata.querySelectorAll(".files-meta-field")) {
    if (node.querySelector("dt")?.textContent === "SHA-256") {
      wrapper = node;
      break;
    }
  }
  if (!wrapper) {
    wrapper = field("SHA-256", hex);
    wrapper.querySelector("dd").classList.add("files-hash-value");
    metadata.append(wrapper);
  } else {
    wrapper.querySelector("dd").textContent = hex;
  }
}

function cancelHash() {
  const job = hashJob;
  hashJob = null;
  job?.controller.abort();
}

async function hashLocalFile(id, requestSignal) {
  const entry = store.get(id);
  if (!entry) return { ok: false, error: "Unknown or stale file ID." };
  if (filesPanel.hidden) return { ok: false, error: "Open the Files workspace first." };
  if (requestSignal?.aborted) return { ok: false, error: "Hashing canceled." };
  if (hashJob || dupController) return { ok: false, error: "A file hash or duplicate scan is already running." };
  const showProgress = store.activeId() === id;
  const cached = cachedHash(entry);
  if (cached) {
    if (showProgress) {
      setHashField(cached);
      setStatus("SHA-256 from cache");
    }
    return { ok: true, id, size: entry.size, sha256: cached, cached: true };
  }
  const controller = new AbortController();
  const signal = requestSignal ? AbortSignal.any([controller.signal, requestSignal]) : controller.signal;
  hashJob = { controller, id };
  hashButton.disabled = true;
  if (showProgress) setStatus("Hashing SHA-256…");
  try {
    const hex = await sha256File(entry.file, {
      signal,
      onProgress: (done, total) => {
        if (showProgress && hashJob?.controller === controller && !signal.aborted) {
          setStatus(`Hashing SHA-256 · ${formatBytes(done)} / ${formatBytes(total)}`);
        }
      },
    });
    if (hashJob?.controller !== controller || signal.aborted || !store.get(id)) {
      return { ok: false, error: "Hashing canceled." };
    }
    hashCache.set(id, { size: entry.size, modified: entry.modified, hex });
    if (showProgress) {
      setHashField(hex);
      setStatus("SHA-256 computed locally");
    }
    return { ok: true, id, size: entry.size, sha256: hex, cached: false };
  } catch (error) {
    const canceled = signal.aborted || error?.name === "AbortError";
    if (showProgress && hashJob?.controller === controller && !dupController) {
      if (canceled) setStatus("Hashing canceled");
      else setStatus(error?.message || "Hashing failed", true);
    }
    return { ok: false, error: canceled ? "Hashing canceled." : "Hashing failed." };
  } finally {
    if (hashJob?.controller === controller) hashJob = null;
    hashButton.disabled = !store.activeId() || Boolean(hashJob) || Boolean(dupController);
  }
}

function renderDuplicateReport(result, focus = true) {
  ++selectionRevision;
  dupReport = result;
  releasePreview();
  const box = element("section", "files-zip");
  const files = result.groups.reduce((sum, group) => sum + group.members.length, 0);
  const title = element("h3", "", result.groups.length
    ? `Exact duplicate groups · ${result.groups.length} (${files} files)`
    : "No exact duplicates");
  title.tabIndex = -1;
  box.append(title, element("p", "files-note",
    "SHA-256 over full contents, hashed locally. Same bytes with different names or paths count as duplicates."),
    element("p", "files-note", `Hashed ${result.hashed} of ${result.scanned} files · ${formatBytes(result.hashedBytes)}.`));
  for (const group of result.groups) {
    const groupBox = element("div", "files-dup-group");
    const hashLine = element("p", "files-note", `SHA-256 ${group.hash} · ${formatBytes(group.size)}`);
    hashLine.dataset.i18nSkip = "";
    const members = element("ul", "files-dup-members");
    for (const member of group.members) {
      const item = element("li", "", member.path);
      item.dataset.i18nSkip = "";
      members.append(item);
    }
    groupBox.append(hashLine, members);
    box.append(groupBox);
  }
  if (result.groups.length) {
    const select = element("button", "button compact", "Select all but one copy per group");
    select.type = "button";
    select.addEventListener("click", () => {
      const ids = [];
      for (const group of result.groups) {
        const current = group.members.map((member) => member.id).filter((id) => store.get(id));
        for (const id of current.slice(1)) ids.push(id);
      }
      if (ids.length && store.setSelection(ids)) {
        setStatus(`Selected ${ids.length} duplicate copies; one copy per group stays unselected.`);
      }
    });
    box.append(select);
  }
  preview.append(box);
  if (focus) title.focus();
}

async function runDuplicateScan(requestSignal) {
  if (filesPanel.hidden) return { ok: false, error: "Open the Files workspace first." };
  if (requestSignal?.aborted) return { ok: false, error: "Duplicate scan canceled." };
  if (dupController) return { ok: false, error: "A duplicate scan is already running." };
  const items = store.visible().map((entry) => store.get(entry.id)).filter(Boolean);
  if (items.length < 2) return { ok: false, error: "Open at least two local files." };
  if (zipController || zipJobs.size > 0) {
    const error = "Finish or cancel the running archive job before scanning.";
    setStatus(error, true);
    return { ok: false, error };
  }
  cancelHash();
  const controller = new AbortController();
  const signal = requestSignal ? AbortSignal.any([controller.signal, requestSignal]) : controller.signal;
  dupController = controller;
  dupScanIds = items.map((item) => item.id).join("\n");
  dupScanActiveId = store.activeId();
  dupReport = null;
  lastDupResult = null;
  lastDupScanActiveId = null;
  dupRestorePending = false;
  const scanRevision = ++selectionRevision;
  releasePreview();
  emptyPreview("Scanning for exact duplicates…");
  renderList();
  setStatus(`Hashing ${items.length} files for exact duplicates…`);
  let outcome = null;
  try {
    const result = await findDuplicateGroups(items, {
      signal,
      onProgress: (index, total, done, size) => {
        if (dupController === controller && !signal.aborted) {
          setStatus(`Hashing ${index}/${total} · ${formatBytes(done)} of ${formatBytes(size)}`);
        }
      },
    });
    signal.throwIfAborted();
    const files = result.groups.reduce((sum, group) => sum + group.members.length, 0);
    lastDupResult = result;
    lastDupScanActiveId = dupScanActiveId;
    lastDupScanIds = dupScanIds;
    if (selectionRevision === scanRevision && !filesPanel.hidden) renderDuplicateReport(result);
    setStatus(result.groups.length
      ? `${result.groups.length} duplicate groups · ${files} files`
      : `No exact duplicates among ${result.scanned} files`);
    return { ok: true, ...result };
  } catch (error) {
    if (signal.aborted || error?.name === "AbortError") outcome = { message: "Duplicate scan canceled." };
    else outcome = { message: error?.message || "Duplicate scan failed.", failed: true };
    return { ok: false, error: outcome.failed ? "Duplicate scan failed." : outcome.message };
  } finally {
    if (dupController === controller) {
      dupController = null;
      renderList();
      if (!dupReport && selectionRevision === scanRevision) {
        if (filesPanel.hidden) {
          dupRestorePending = true;
        } else {
          const restore = showActive();
          const restoreRevision = selectionRevision;
          if (outcome) restore.then(() => {
            if (!dupController && hashJob?.id !== store.activeId()
              && selectionRevision === restoreRevision && !filesPanel.hidden) {
              setStatus(outcome.message, Boolean(outcome.failed));
            }
          });
        }
      }
    }
  }
}

function currentVisible() {
  return store.visible({ query, folder, sort: sortBy });
}

function iconFor(entry) {
  const name = entry.name.toLowerCase();
  if (/\.(?:png|jpe?g|gif|webp|avif|jxl|heic|qoi)$/u.test(name)) return "▧";
  if (/\.(?:mp3|aac|adts|opus|ogg|flac|wav|m4a)$/u.test(name)) return "♫";
  if (/\.(?:mp4|webm|mov|mkv)$/u.test(name)) return "▶";
  if (/\.(?:zip|rar|7z|tar|gz|xz|iso)$/u.test(name)) return "▣";
  return "▤";
}

let renderedRows = [];
let renderedFileNote = "";
let renderedFolders = [];
let renderedFolderPath = "";
const expandedFolders = new Set();

function folderButton(path, label, destination) {
  const button = element("button", "button compact", label);
  button.type = "button";
  button.dataset.folderPath = path;
  if (path) {
    button.dataset.i18nSkip = "";
    button.title = path;
  }
  if (path === folder) button.setAttribute("aria-current", "location");
  button.addEventListener("click", () => {
    for (let branch = path; branch; branch = branch.slice(0, Math.max(0, branch.lastIndexOf("/")))) {
      if (!expandedFolders.has(branch)) {
        expandedFolders.add(branch);
        renderedFolderPath = null;
      }
    }
    folder = path;
    renderList();
    const current = destination.querySelector('[aria-current="location"]');
    (current || folderPath.querySelector('[aria-current="location"]')).focus();
  });
  return button;
}

function renderFolderNavigation(available) {
  folderNavigation.hidden = !available.length;
  if (renderedFolderPath === folder && available.length === renderedFolders.length
    && available.every((path, index) => path === renderedFolders[index])) return;
  renderedFolders = available;
  renderedFolderPath = folder;
  const parts = folder ? folder.split("/") : [];
  const ancestors = [""];
  for (const part of parts) {
    const parent = ancestors.at(-1);
    ancestors.push(parent ? `${parent}/${part}` : part);
  }
  const crumbs = parts.length > 5 ? ["", ancestors[1], null, ...ancestors.slice(-4)] : ancestors;
  folderPath.replaceChildren(...crumbs.map((path) => path === null ? element("span", "", "…")
    : folderButton(path, path ? path.split("/").at(-1) : "All folders", folderPath)));

  for (const path of expandedFolders) {
    if (!available.some((leaf) => leaf.startsWith(path + "/"))) expandedFolders.delete(path);
  }
  renderFolderTree(available);
}

function renderFolderTree(available, focusPath) {
  const root = document.createElement("ul");
  const levels = [[root, childFolders(available, "")]];
  let nextFocus;
  while (levels.length) {
    const [level, paths] = levels.pop();
    for (const path of paths) {
      const item = document.createElement("li");
      const label = path.split("/").at(-1);
      const row = element("div", "files-folder-row");
      const children = childFolders(available, path);
      const expanded = expandedFolders.has(path);
      if (children.length) {
        const toggle = element("button", "button compact files-folder-toggle", expanded ? "▾" : "▸");
        toggle.type = "button";
        toggle.setAttribute("aria-label", "Folder: " + label);
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.addEventListener("click", () => {
          if (expanded) expandedFolders.delete(path);
          else expandedFolders.add(path);
          renderFolderTree(available, path);
        });
        if (focusPath === path) nextFocus = toggle;
        row.append(toggle);
      }
      row.append(folderButton(path, label, folderTree));
      item.append(row);
      if (children.length && expanded) {
        const childList = document.createElement("ul");
        item.append(childList);
        levels.push([childList, children]);
      }
      level.append(item);
    }
  }
  folderTree.replaceChildren(root);
  nextFocus?.focus();
}

function rebuildFileRows(entries, note) {
  const ids = entries.map((entry) => entry.id);
  const fragment = document.createDocumentFragment();
  renderedRows = entries.map((entry) => {
    const row = element("div", "files-row");
    const checkbox = element("input", "files-checkbox");
    checkbox.type = "checkbox";
    checkbox.setAttribute("aria-label", "Select " + entry.name);
    checkbox.addEventListener("change", () => {
      store.choose(entry.id, { toggle: true, focus: false });
    });
    const button = element("button", "files-item");
    button.type = "button";
    const name = element("span", "files-item-name", entry.name);
    name.dataset.i18nSkip = "";
    button.append(
      element("span", "files-item-icon", iconFor(entry)),
      name,
      element("span", "files-item-size", formatBytes(entry.size)),
    );
    if (entry.folder) {
      const pathLabel = element("small", "files-item-path", entry.folder);
      pathLabel.dataset.i18nSkip = "";
      button.append(pathLabel);
    }
    button.addEventListener("click", (event) => {
      store.choose(entry.id, {
        toggle: event.ctrlKey || event.metaKey,
        range: event.shiftKey,
        visibleIds: ids,
      });
      if (store.activeId() === entry.id
        && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (dupReport) showActive();
        else if (lastDupResult && entry.id === lastDupScanActiveId) {
          renderDuplicateReport(filterDupReport(lastDupResult));
        }
      }
    });
    button.addEventListener("dblclick", () => openDialog());
    row.append(checkbox, button);
    fragment.append(row);
    return { id: entry.id, row, checkbox, button, active: null, selected: null };
  });
  if (note) fragment.append(element("p", "files-note", note));
  renderedFileNote = note;
  list.replaceChildren(fragment);
}

function renderList() {
  const available = store.folders();
  while (folder && !available.some((path) => path === folder || path.startsWith(folder + "/"))) {
    folder = folder.slice(0, Math.max(0, folder.lastIndexOf("/")));
  }
  const entries = currentVisible();
  const note = entries.length ? "" : store.count()
    ? "No files match the current filters."
    : "Add files to begin.";
  if (note !== renderedFileNote || entries.length !== renderedRows.length
    || entries.some((entry, index) => entry.id !== renderedRows[index].id)) {
    rebuildFileRows(entries, note);
  }
  entries.forEach((entry, index) => {
    const rendered = renderedRows[index];
    if (entry.active !== rendered.active) {
      rendered.row.classList.toggle("files-row-active", entry.active);
      rendered.button.setAttribute("aria-current", String(entry.active));
      rendered.active = entry.active;
    }
    if (entry.selected !== rendered.selected) {
      rendered.row.classList.toggle("files-row-selected", entry.selected);
      rendered.checkbox.checked = entry.selected;
      rendered.selected = entry.selected;
    }
  });
  list.classList.toggle("files-list-grid", viewMode === "grid");
  const selectedCount = store.selectedIds().length;
  count.textContent = store.count() + " · " + selectedCount + " selected";
  selectionSize.hidden = !selectedCount;
  selectionSize.textContent = selectedCount ? " · " + formatBytes(store.selectionSize()) : "";
  clearButton.disabled = store.count() === 0;
  removeButton.disabled = selectedCount === 0;
  previewButton.disabled = !store.activeId();
  inspectButton.disabled = previewButton.disabled;
  selectVisible.disabled = !entries.length;
  packZipButton.disabled = selectedCount === 0 || Boolean(zipController);
  compressionSelect.disabled = Boolean(zipController);
  encryptionSelect.disabled = Boolean(zipController);
  par2CreateButton.disabled = selectedCount === 0 || Boolean(zipController) || Boolean(par2JobController);
  par2RedundancySelect.disabled = Boolean(par2JobController);
  duplicatesButton.disabled = dupController ? false
    : store.count() < 2 || Boolean(zipController) || zipJobs.size > 0;
  duplicatesButton.textContent = dupController ? "Cancel scan" : "Find duplicates";
  hashButton.disabled = !store.activeId() || Boolean(hashJob) || Boolean(dupController);

  renderFolderNavigation(available);
  viewList.setAttribute("aria-pressed", String(viewMode === "list"));
  viewGrid.setAttribute("aria-pressed", String(viewMode === "grid"));
}

function downloadArchiveEntry(bytes, name) {
  const url = URL.createObjectURL(bytes);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function isCompressedTar(file, info) {
  return info.signature === "gzip" && /(?:\.tar\.gz|\.tgz)$/iu.test(file.name);
}

async function showArchiveContents(file, format, revision, target, prepared = null, password = "") {
  const zip = format === "zip";
  const iso = format === "iso";
  const wasm = Boolean(prepared);
  const result = prepared || (zip ? await readZipIndex(file)
    : iso ? await readIsoIndex(file, () => isCurrentPreview(target, revision))
    : await readTarIndex(file, () => isCurrentPreview(target, revision)));
  if (!isCurrentPreview(target, revision)) return;
  const tree = createZipTree(result.entries);
  const label = wasm ? (format === "sevenz" ? "7z" : "RAR") : zip
    ? (result.zip64 || result.entries.some(entry => entry.zip64) ? "ZIP64" : "ZIP")
    : iso ? "ISO 9660" : "TAR";
  const depth = nestedPreviews.get(target)?.depth ?? 0;
  const hasAes = zip && result.entries.some(entry => entry.aes && !zipEntryEligibility(entry));
  const box = element("section", "files-zip");
  const title = element("h3", "", `${label} contents · ${tree.total} entries`);
  title.tabIndex = -1;
  let integrityNote = "TAR checks headers only; file data has no checksum.";
  if (iso) integrityNote = "ISO 9660 checks volume descriptors only; file data has no checksum.";
  if (zip) integrityNote = hasAes
    ? "Preview and extraction verify ZIP AES authentication or CRC-32 locally."
    : "Preview and extraction check CRC-32 locally.";
  if (format === "tar.gz") integrityNote = "Gzip CRC-32 and expanded size verified.";
  if (wasm) integrityNote = "7-Zip verifies decoded entries locally. Solid archives may require decoding preceding entries. Individual extraction up to 32 MiB.";
  const note = element("p", "files-note",
    `Preview entries up to ${formatBytes(MAX_ARCHIVE_PREVIEW_BYTES)}. ${integrityNote}`);
  const warning = tree.skipped
    ? element("p", "files-unsafe-label", `${tree.skipped} unsafe, ambiguous or unsupported entries hidden.`)
    : null;
  const breadcrumb = element("nav", "files-zip-breadcrumbs");
  breadcrumb.setAttribute("aria-label", label + " folder navigation");
  const tools = element("div", "files-zip-actions");
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", label + " archive actions");
  const verifyChecked = element("button", "button compact", "Verify checked");
  const extractChecked = element("button", "button compact", "Extract checked to folder");
  const downloadAllZip = element("button", "button compact", "Download all as ZIP");
  const cancel = element("button", "button compact", "Cancel extraction");
  const status = element("span", "files-zip-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  for (const button of [verifyChecked, extractChecked, downloadAllZip, cancel]) button.type = "button";
  verifyChecked.disabled = true;
  extractChecked.disabled = true;
  extractChecked.hidden = typeof globalThis.showDirectoryPicker !== "function";
  cancel.hidden = true;
  downloadAllZip.hidden = !wasm;
  if (wasm) extractChecked.textContent = "Extract all to folder";
  const zipKeyInput = hasAes ? element("input", "") : null;
  if (zipKeyInput) {
    zipKeyInput.type = "password";
    zipKeyInput.autocomplete = "off";
    zipKeyInput.placeholder = "ZIP password";
    zipKeyInput.setAttribute("aria-label", "ZIP password");
    zipKeyInput.maxLength = 1024;
    tools.append(zipKeyInput);
  }
  tools.append(verifyChecked, extractChecked, downloadAllZip, cancel, status);
  const listNode = element("ol", "files-zip-list");
  const entryDetails = element("dl", "files-zip-entry-details");
  entryDetails.hidden = true;
  const entryView = element("section", "files-zip-entry-preview");
  entryView.hidden = true;
  const entryHeader = element("div", "files-zip-entry-preview-header");
  const entryTitle = element("h3", "");
  entryTitle.dataset.i18nSkip = "";
  const backToArchive = element("button", "button compact", "Back to " + label);
  backToArchive.type = "button";
  entryHeader.append(backToArchive, entryTitle);
  const entryStatus = element("p", "files-note");
  entryStatus.setAttribute("role", "status");
  const entryBody = element("div", "files-zip-entry-preview-body");
  entryView.append(entryHeader, entryStatus, entryBody);
  box.append(title, note);
  if (warning) box.append(warning);
  box.append(breadcrumb);
  if (wasm) verifyChecked.hidden = true;
  if (zip || wasm) box.append(tools);
  box.append(listNode, entryDetails);
  target.append(box, entryView);

  function archiveDestinationPlan(outputs) {
    const plan = planZipEntries(result.entries.map((entry, i) => ({
      id: entry.index, path: entry.name, directory: entry.directory,
      file: new Blob(outputs && !entry.directory ? [outputs[i]] : []),
    })));
    if (plan.items.some((item, i) => item.path !== result.entries[i].name + (item.directory ? "/" : ""))) {
      throw new Error("Archive destinations are ambiguous.");
    }
    return plan;
  }
  let batchReason = wasm && (tree.skipped ? "Batch extraction requires a complete safe file tree."
    : wasmArchiveBatchReason(result.entries));
  if (wasm && !batchReason) {
    try { archiveDestinationPlan(); }
    catch (error) { batchReason = error?.message || "Unsupported archive destination paths."; }
  }
  if (wasm && batchReason) status.textContent = batchReason;
  const checked = new Set();
  let entryController = null;
  let previewedEntry = null;
  let entryToolButton = null;
  const selectedEntries = () => [...checked].map((id) => result.entries[id]);
  function refreshActions() {
    const running = zipJobs.has(target);
    verifyChecked.disabled = !checked.size || running;
    extractChecked.disabled = (wasm ? Boolean(batchReason) : !checked.size) || running;
    downloadAllZip.disabled = Boolean(batchReason) || running;
    if (entryToolButton) entryToolButton.disabled = running || openingTool;
    for (const button of listNode.querySelectorAll(".files-zip-preview-button")) button.disabled = running;
  }
  function report(message) {
    if (!isCurrentPreview(target, revision)) return;
    status.textContent = globalThis.BenchI18n?.t(message) || message;
  }
  function beginJob(controller, showCancel = true) {
    zipJobs.set(target, { controller, committing: false });
    cancel.hidden = !showCancel;
    cancel.disabled = false;
    refreshActions();
    renderList();
  }
  function finishJob(controller) {
    if (zipJobs.get(target)?.controller !== controller) return;
    zipJobs.delete(target);
    cancel.hidden = true;
    archiveViews.get(target)?.refreshActions();
    renderList();
  }
  cancel.addEventListener("click", () => {
    const job = zipJobs.get(target);
    if (job && !job.committing) job.controller.abort();
  });

  function clearEntryToolButton() {
    entryToolButton?.remove();
    entryToolButton = null;
  }

  async function openEntryInTool(button, action, file, isCurrent) {
    if (openingTool) return;
    openingTool = true;
    button.disabled = true;
    const reportStatus = (message, failed = false) => {
      if (!isCurrent()) return;
      entryStatus.textContent = message;
      entryStatus.classList.toggle("files-error", failed);
    };
    reportStatus("Opening in specialist tool…");
    try {
      // Close the originating modal before activating the next workspace.
      const sheet = dialog.contains(button) ? dialog : inspectorSheet;
      await dispatchToTool(action, file, { doc: document, sheet, setStatus: reportStatus });
    } finally {
      openingTool = false;
      // The user may have moved to another entry meanwhile; refresh whichever button is live.
      refreshArchiveActions();
    }
  }

  function closeEntryPreview(restoreFocus = false) {
    if (!entryController) return;
    const controller = entryController;
    controller.abort();
    entryController = null;
    clearEntryToolButton();
    nestedPreviews.delete(entryBody);
    releasePreview(entryBody);
    entryView.hidden = true;
    box.hidden = false;
    if (restoreFocus) {
      finishJob(controller);
      const trigger = listNode.querySelector(`[data-preview-entry="${previewedEntry}"]`);
      (trigger && !trigger.disabled ? trigger : title).focus();
    }
    previewedEntry = null;
  }
  archiveViews.set(target, {
    close() {
      if (zipKeyInput) zipKeyInput.value = "";
      closeEntryPreview();
    },
    refreshActions,
  });
  backToArchive.addEventListener("click", () => closeEntryPreview(true));

  async function previewArchiveEntry(entry, item) {
    if (!isCurrentPreview(target, revision) || zipJobs.has(target)) return;
    const zipPassword = zipKeyInput?.value || "";
    if (entry.aes && !zipPassword) {
      report("Enter this archive’s ZIP password.");
      zipKeyInput.focus();
      return;
    }
    const controller = new AbortController();
    entryController = controller;
    previewedEntry = item.sourceIndex;
    const isCurrent = () => !controller.signal.aborted && isCurrentPreview(target, revision);
    clearEntryToolButton();
    entryTitle.textContent = item.path;
    entryStatus.classList.remove("files-error");
    entryStatus.textContent = "Preparing preview…";
    box.hidden = true;
    entryView.hidden = false;
    backToArchive.focus();
    beginJob(controller, false);
    // Bound output allocated before the inflater callback. Stored entries skip inflation.
    const limits = (entry.aes?.method ?? entry.method) === 8
      ? { ...ZIP_PREVIEW_LIMITS, chunkBytes: 4 * 1024 } : ZIP_PREVIEW_LIMITS;
    try {
      const output = zip ? (await extractZipEntry(file, entry, {
        zipApi: globalThis.fflate,
        sink: createMemoryExtractSink({ maxBytes: MAX_ARCHIVE_PREVIEW_BYTES }),
        signal: controller.signal,
        directoryOffset: result.directoryOffset,
        limits, password: zipPassword,
      })).output : wasm ? await runWasmArchiveJob(file, "extract", { entry, password, signal: controller.signal })
        : file.slice(entry.start, entry.start + entry.originalSize);
      if (!isCurrent()) return;
      const extracted = new File([output], item.name);
      const info = await inspectLocalFile(extracted);
      if (!isCurrent()) return;
      const action = resolveFileTool(info, extracted.size);
      if (action) {
        clearEntryToolButton();
        const button = element("button", "button compact", action.label);
        button.type = "button";
        button.disabled = zipJobs.has(target) || openingTool;
        button.addEventListener("click", () => {
          if (openingTool || zipJobs.has(target) || !isCurrent()) return;
          void openEntryInTool(button, action, extracted, isCurrent);
        });
        entryToolButton = button;
        entryHeader.append(button);
      }
      if (info.format === "pdf" && info.signature === "pdf") {
        await renderPdfEntryPreview(extracted, entryBody, isCurrent, controller.signal);
      } else if (action?.mode === "pdf") {
        emptyPreview("Converted to PDF locally when opened in the PDF tools.", entryBody);
      } else if (["zip", "tar", "sevenz", "rar", "iso"].includes(info.format) || isCompressedTar(extracted, info)) {
        if (depth >= MAX_NESTED_ARCHIVES) {
          emptyPreview("Nested archive depth limit reached. Extract this archive to browse it separately.", entryBody);
        } else {
          nestedPreviews.set(entryBody, { isCurrent, depth: depth + 1 });
          await renderPreview(extracted, info, revision, entryBody);
        }
      } else {
        await renderFileContent(extracted, info, entryBody, isCurrent, controller.signal, true);
      }
      if (isCurrent()) entryStatus.textContent = zip
        ? (entry.aes ? "ZIP AES authenticated" : "CRC-32 verified")
        : wasm ? "Entry decoded locally" : iso ? "ISO 9660 descriptor checked" : "TAR header checked";
    } catch (error) {
      if (isCurrent()) entryStatus.textContent = `Preview unavailable. ${error?.message || error}`;
    } finally {
      finishJob(controller);
    }
  }

  async function runEntries(items, mode) {
    if (!isCurrentPreview(target, revision) || zipJobs.has(target)) return;
    try {
      planZipExtraction(items);
    } catch (error) {
      report(error.message || "Unsupported ZIP selection.");
      return;
    }
    const zipPassword = zipKeyInput?.value || "";
    if (items.some(entry => entry.aes) && !zipPassword) {
      report("Enter this archive’s ZIP password.");
      zipKeyInput.focus();
      return;
    }
    const controller = new AbortController();
    beginJob(controller);
    let finished = 0;
    try {
      let root = null;
      const destination = mode === "folder"
        ? await globalThis.showDirectoryPicker({ mode: "readwrite" }) : null;
      const unique = destination && (globalThis.crypto?.randomUUID?.() || String(Date.now()));
      for (const entry of items) {
        if (controller.signal.aborted) throw new DOMException("Canceled.", "AbortError");
        let sink;
        if (mode === "verify") sink = createVerifySink();
        else if (mode === "folder") {
          const parts = entry.name.replaceAll("\\", "/").split("/");
          let writable;
          async function openOutput() {
            if (writable) return writable;
            controller.signal.throwIfAborted();
            root ??= await destination.getDirectoryHandle("DocBench-extract-" + unique.slice(0, 12), { create: true });
            let folder = root;
            for (const part of parts.slice(0, -1)) {
              folder = await folder.getDirectoryHandle(part, { create: true });
            }
            const handle = await folder.getFileHandle(parts.at(-1), { create: true });
            writable = await handle.createWritable();
            return writable;
          }
          sink = {
            write: async (bytes) => (await openOutput()).write(bytes),
            close: async () => (await openOutput()).close(),
            abort: () => writable?.abort(),
          };
        } else if (globalThis.isSecureContext
          && typeof globalThis.showSaveFilePicker === "function") {
          const handle = await globalThis.showSaveFilePicker({
            suggestedName: entry.name.replaceAll("\\", "/").split("/").at(-1),
          });
          const writable = await handle.createWritable();
          sink = {
            write: (bytes) => writable.write(bytes),
            close: () => writable.close(),
            abort: () => writable.abort(),
          };
        } else if (entry.originalSize <= ZIP_EXTRACT_LIMITS.memoryBytes) {
          sink = createMemoryExtractSink();
        } else {
          throw new Error("This browser requires native saving for large ZIP entries.");
        }
        const job = zipJobs.get(target);
        if (job) job.committing = false;
        const outcome = await extractZipEntry(file, entry, {
          zipApi: globalThis.fflate, sink, signal: controller.signal, password: zipPassword,
          directoryOffset: result.directoryOffset,
          onProgress: ({ phase, outputBytes, outputTotal }) => {
            const active = zipJobs.get(target);
            if (phase === "committing" && active) {
              active.committing = true;
              cancel.disabled = true;
              report("Finalizing extracted file…");
            } else if (phase !== "committing") {
              report(`Checking ZIP data · ${finished + 1}/${items.length} · ${formatBytes(outputBytes)} / ${formatBytes(outputTotal)}`);
            }
          },
        });
        if (mode === "download" && outcome.output) {
          downloadArchiveEntry(outcome.output, entry.name.replaceAll("\\", "/").split("/").at(-1));
        }
        finished += 1;
        if (job) job.committing = false;
        cancel.disabled = false;
      }
      const check = items.some(entry => entry.aes) ? "integrity check passed" : "CRC-32 verified";
      report(`Verified ${finished} ZIP ${finished === 1 ? "entry" : "entries"} · ${check}.`);
    } catch (error) {
      report(error?.name === "AbortError"
        ? `ZIP operation canceled · ${finished} completed.`
        : `ZIP operation failed · ${finished} completed · ${error?.message || error}`);
    } finally {
      finishJob(controller);
    }
  }

  async function downloadWasmEntry(entry, item) {
    if (!isCurrentPreview(target, revision) || zipJobs.has(target)) return;
    const controller = new AbortController();
    beginJob(controller);
    report("Decoding archive entry…");
    try {
      const output = await runWasmArchiveJob(file, "extract", { entry, password, signal: controller.signal });
      if (!controller.signal.aborted && isCurrentPreview(target, revision)) {
        downloadArchiveEntry(new Blob([output]), item.name);
        report("Entry decoded locally.");
      }
    } catch (error) {
      report(error?.name === "AbortError" ? "Archive operation canceled." : error?.message || "Extraction failed.");
    } finally {
      finishJob(controller);
    }
  }

  verifyChecked.addEventListener("click", () => void runEntries(selectedEntries(), "verify"));
  async function extractWasmBatch(toFolder) {
    if (!isCurrentPreview(target, revision) || zipJobs.has(target) || batchReason) return;
    const controller = new AbortController();
    beginJob(controller);
    let finished = 0;
    try {
      const destination = toFolder ? await globalThis.showDirectoryPicker({ mode: "readwrite" }) : null;
      controller.signal.throwIfAborted();
      report("Decoding archive contents…");
      const outputs = await runWasmArchiveJob(file, "extractAll", { entries: result.entries, password, signal: controller.signal });
      controller.signal.throwIfAborted();
      // Reuse the same destination plan; keep explicit empty directories.
      const plan = archiveDestinationPlan(outputs);
      if (destination) {
        const unique = globalThis.crypto?.randomUUID?.() || String(Date.now());
        const root = await destination.getDirectoryHandle("DocBench-extract-" + unique.slice(0, 12), { create: true });
        for (const item of plan.items) {
          controller.signal.throwIfAborted();
          const parts = item.path.replace(/\/$/u, "").split("/");
          let folder = root;
          for (const part of parts.slice(0, item.directory ? parts.length : -1)) folder = await folder.getDirectoryHandle(part, { create: true });
          if (item.directory) { finished += 1; continue; }
          const handle = await folder.getFileHandle(parts.at(-1), { create: true });
          const writable = await handle.createWritable();
          try {
            await writable.write(item.file);
            controller.signal.throwIfAborted();
            await writable.close();
            finished += 1;
            report(`Extracted ${finished}/${plan.items.length} entries.`);
          } catch (error) {
            await writable.abort().catch(() => {});
            throw error;
          }
        }
      } else {
        report("Packaging decoded files as ZIP…");
        const packed = await packZip(plan.items, { zipApi: globalThis.fflate, sink: createMemoryZipSink(),
          signal: controller.signal, profile: "store" });
        controller.signal.throwIfAborted();
        if (isCurrentPreview(target, revision)) downloadArchiveEntry(packed.output, file.name.replace(/\\.(?:7z|rar)$/iu, "") + ".zip");
        finished = plan.items.length;
      }
      report(`Decoded ${finished} entries locally.`);
    } catch (error) {
      report(`Archive operation ${controller.signal.aborted || error?.name === "AbortError" ? "canceled" : "failed"} · ${finished} completed.`);
    } finally {
      finishJob(controller);
    }
  }

  extractChecked.addEventListener("click", () => wasm ? void extractWasmBatch(true) : void runEntries(selectedEntries(), "folder"));
  downloadAllZip.addEventListener("click", () => void extractWasmBatch(false));

  function navigate(path, moveFocus = false) {
    if (!isCurrentPreview(target, revision)) return;
    const view = tree.list(path);
    if (!view) return;
    closeEntryPreview();
    entryDetails.hidden = true;
    entryDetails.replaceChildren();
    breadcrumb.replaceChildren();
    const trail = [{ label: "Archive root", path: "" }];
    if (path) {
      const parts = path.split("/");
      for (let i = 0; i < parts.length; i += 1) {
        trail.push({ label: parts[i], path: parts.slice(0, i + 1).join("/") });
      }
    }
    for (const [index, step] of trail.entries()) {
      if (index) breadcrumb.append(element("span", "files-zip-separator", "/"));
      const link = element("button", "files-zip-breadcrumb", step.label);
      link.type = "button";
      if (index) link.dataset.i18nSkip = "";
      link.disabled = step.path === path;
      link.addEventListener("click", () => navigate(step.path, true));
      breadcrumb.append(link);
    }
    listNode.replaceChildren();
    if (view.parentPath !== null) {
      const row = element("li", "files-zip-folder");
      const up = element("button", "files-zip-entry-button", "↰ Go up");
      up.type = "button";
      up.addEventListener("click", () => navigate(view.parentPath, true));
      row.append(up);
      listNode.append(row);
    }
    for (const folder of view.folders) {
      const row = element("li", "files-zip-folder");
      const button = element("button", "files-zip-entry-button");
      button.type = "button";
      const folderLabel = element("span", "files-zip-name", folder.name + "/");
      folderLabel.dataset.i18nSkip = "";
      button.append(element("span", "files-zip-icon", "▣ "), folderLabel);
      button.setAttribute("aria-label", `Open ${label} folder ${folder.name}`);
      button.addEventListener("click", () => navigate(folder.path, true));
      row.append(button);
      listNode.append(row);
    }
    for (const item of view.files) {
      const entry = result.entries[item.sourceIndex];
      const reason = zip ? zipEntryEligibility(entry) : wasm ? wasmArchiveEntryReason(entry) : null;
      const row = element("li", "files-zip-file");
      const name = element("button", "files-zip-entry-button", item.name);
      name.type = "button";
      name.dataset.i18nSkip = "";
      name.addEventListener("click", () => {
        if (!isCurrentPreview(target, revision)) return;
        entryDetails.replaceChildren();
        const properties = zip ? [
          ["Path", item.path],
          ["Original size", formatBytes(item.originalSize)],
          ["Compressed size", formatBytes(item.compressedSize)],
          ["Method", String(entry.aes?.method ?? item.method)],
          ["Encrypted", entry.aes ? `AES-${64 + entry.aes.strength * 64}` : item.encrypted ? "Yes" : "No"],
          ["ZIP64", item.zip64 || result.zip64 ? "Yes" : "No"],
          ["Extraction", reason || (entry.aes ? "Supported · AES authentication checked" : "Supported · CRC-32 checked")],
        ] : [["Path", item.path], ["Size", formatBytes(item.originalSize)]];
        for (const [keyName, value] of properties) {
          const field = element("div", "files-zip-property");
          const key = element("dt", "", keyName);
          const data = element("dd", "", value);
          if (keyName === "Path") data.dataset.i18nSkip = "";
          field.append(key, data);
          entryDetails.append(field);
        }
        entryDetails.hidden = false;
      });
      const size = element("small", "", reason || (zip
        ? `${formatBytes(item.originalSize)} · method ${entry.aes?.method ?? item.method}` : formatBytes(item.originalSize)));
      row.append(name, size);
      if (!reason) {
        const actions = element("div", "files-zip-row-actions");
        if (zip) {
          const checkbox = element("input", "files-zip-checkbox");
          checkbox.type = "checkbox";
          checkbox.checked = checked.has(item.sourceIndex);
          checkbox.setAttribute("aria-label", "Select ZIP entry " + item.name);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) checked.add(item.sourceIndex);
            else checked.delete(item.sourceIndex);
            refreshActions();
          });
          actions.append(checkbox);
        }
        const download = element("button", "button compact", "Extract file");
        download.type = "button";
        if (zip ? !zipEntryEligibility(entry, ZIP_PREVIEW_LIMITS) : item.originalSize <= MAX_ARCHIVE_PREVIEW_BYTES) {
          const openEntry = element("button", "button compact files-zip-preview-button", "Preview entry");
          openEntry.type = "button";
          openEntry.disabled = zipJobs.has(target);
          openEntry.setAttribute("aria-label", "Preview entry: " + item.name);
          openEntry.dataset.previewEntry = String(item.sourceIndex);
          openEntry.addEventListener("click", () => void previewArchiveEntry(entry, item));
          actions.append(openEntry);
        }
        if (zip) {
          const verify = element("button", "button compact", entry.aes ? "Verify integrity" : "Verify CRC");
          verify.type = "button";
          verify.addEventListener("click", () => void runEntries([entry], "verify"));
          download.addEventListener("click", () => void runEntries([entry], "download"));
          actions.append(verify);
        } else if (wasm) {
          download.addEventListener("click", () => void downloadWasmEntry(entry, item));
        } else {
          download.addEventListener("click", () => {
            if (isCurrentPreview(target, revision)) {
              downloadArchiveEntry(file.slice(entry.start, entry.start + entry.originalSize), item.name);
            }
          });
        }
        actions.append(download);
        row.append(actions);
      }
      listNode.append(row);
    }
    if (!view.folders.length && !view.files.length) {
      listNode.append(element("li", "files-zip-empty", "No entries in this folder."));
    }
    if (moveFocus) {
      (listNode.querySelector(".files-zip-entry-button")
        || breadcrumb.querySelector(".files-zip-breadcrumb:not(:disabled)"))?.focus();
    }
  }
  navigate("");
  refreshActions();
}


const MEDIA_MIME = Object.freeze({
  jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", bmp: "image/bmp",
  ico: "image/x-icon", jxl: "image/jxl", heic: "image/heic",
  heif: "image/heif", tiff: "image/tiff", qoi: "image/qoi",
  mp3: "audio/mpeg", aac: "audio/aac", opus: "audio/ogg", vorbis: "audio/ogg",
  flac: "audio/flac", wav: "audio/wav", aiff: "audio/aiff",
  ogg: "audio/ogg", m4a: "audio/mp4",
  mp4: "video/mp4", webm: "video/webm",
  mov: "video/quicktime", matroska: "video/x-matroska",
});

function playAudioDock() {
  const selection = activeAudioTool;
  const entry = store.get(selection?.id);
  if (!entry || entry.id !== store.activeId() || !AUDIO_FORMATS.has(selection.format)) return;
  closeAudioDock();
  const blob = entry.file.slice(0, entry.file.size, MEDIA_MIME[selection.format]);
  audioDockUrl = URL.createObjectURL(blob);
  audioDockId = entry.id;
  audioDockTitle.dataset.i18nSkip = "";
  audioDockTitle.textContent = entry.path;
  audioDockPlayer.src = audioDockUrl;
  audioDock.hidden = false;
  preview.querySelector("audio")?.pause();
  dialogBody.querySelector("audio")?.pause();
  const started = audioDockPlayer.play();
  if (inspectorSheet.open) {
    inspectorSheet.close();
    audioDock.scrollIntoView({ block: "nearest" });
    audioDockPlayer.focus({ preventScroll: true });
  }
  if (started && typeof started.catch === "function") {
    void started.catch(() => {
      if (audioDockId === entry.id) audioDockStatus.textContent = "Press Play to start audio.";
    });
  }
}

async function decodeQoiPreview(file, target, image, note, isCurrent, signal) {
  if (!isCurrent() || !target.contains(image) || signal?.aborted) return;
  const controller = new AbortController();
  qoiJobs.get(target)?.abort();
  qoiJobs.set(target, controller);
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const current = () => isCurrent() && !controller.signal.aborted && target.contains(image);
  let worker;
  let workerUrl;
  let timeout;
  let onAbort;
  try {
    image.hidden = true;
    note.textContent = "Decoding QOI locally…";
    note.setAttribute("role", "status");
    const buffer = await file.arrayBuffer();
    if (!current()) return;
    const expected = readQoiHeader(new Uint8Array(buffer));
    const source = globalThis.__docbenchQoiWorkerSource;
    if (typeof source === "string" && source) {
      workerUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    }
    worker = workerUrl
      ? new Worker(workerUrl, { name: "docbench-qoi" })
      : new Worker("/qoi-worker.mjs", { type: "module", name: "docbench-qoi" });
    const output = await new Promise((resolve, reject) => {
      onAbort = () => reject(new DOMException("QOI preview canceled.", "AbortError"));
      controller.signal.addEventListener("abort", onAbort, { once: true });
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = () => reject(new Error("QOI worker unavailable."));
      timeout = setTimeout(() => reject(new Error("QOI preview timed out.")), 30_000);
      worker.postMessage(buffer, [buffer]);
    });
    if (!current()) return;
    if (output?.error || output?.width !== expected.width || output?.height !== expected.height
      || !(output.pixels instanceof Uint8ClampedArray)
      || output.pixels.length !== expected.width * expected.height * 4) {
      throw new Error("Invalid QOI output.");
    }
    const canvas = document.createElement("canvas");
    canvas.className = "files-media";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", image.alt);
    canvas.width = expected.width;
    canvas.height = expected.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable.");
    context.putImageData(new ImageData(output.pixels, canvas.width, canvas.height), 0, 0);
    image.replaceWith(canvas);
    note.textContent = "QOI decoded locally. The original file is unchanged.";
  } catch {
    if (current()) {
      image.remove();
      note.textContent = "QOI preview unavailable: invalid, oversized or unsupported image.";
    }
  } finally {
    worker?.terminate();
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    clearTimeout(timeout);
    if (onAbort) controller.signal.removeEventListener("abort", onAbort);
    signal?.removeEventListener("abort", abort);
    if (qoiJobs.get(target) === controller) qoiJobs.delete(target);
  }
}

function mediaPreview(file, format, target, isCurrent, signal) {
  // Passive MIME + concrete media element. Never embed SVG or active documents.
  const blob = file.slice(0, file.size, MEDIA_MIME[format]);
  const url = URL.createObjectURL(blob);
  previewUrls.set(target, url);
  const fallback = element("p", "files-note", "Native browser preview. Codec availability varies.");
  const onError = () => {
    if (isCurrent()) {
      fallback.textContent = "This browser cannot decode the preview. The original file is unchanged.";
    }
  };
  if (IMAGE_FORMATS.has(format)) {
    const image = document.createElement("img");
    image.className = "files-media";
    image.alt = `Preview of ${file.name || "local image"}`;
    image.decoding = "async";
    image.addEventListener("error", format === "qoi"
      ? () => void decodeQoiPreview(file, target, image, fallback, isCurrent, signal)
      : onError, { once: true });
    image.src = url;
    target.append(image, fallback);
    return;
  }
  if (AUDIO_FORMATS.has(format)) {
    const audio = document.createElement("audio");
    audio.className = "files-media";
    audio.controls = true;
    audio.preload = "metadata";
    audio.addEventListener("error", onError, { once: true });
    audio.src = url;
    target.append(audio, fallback);
    return;
  }
  const video = document.createElement("video");
  video.className = "files-media";
  video.controls = true;
  video.preload = "metadata";
  video.playsInline = true;
  video.addEventListener("error", onError, { once: true });
  video.src = url;
  target.append(video, fallback);
}

async function renderWasmArchive(file, info, revision, target, password = "") {
  releasePreview(target);
  const form = element("form", "files-zip-actions");
  const field = element("input", "");
  field.type = "password";
  field.autocomplete = "off";
  field.placeholder = "Archive password (optional)";
  field.setAttribute("aria-label", field.placeholder);
  field.maxLength = 1024;
  const unlock = element("button", "button compact", "Unlock / reopen");
  unlock.type = "submit";
  form.append(field, unlock);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const supplied = field.value;
    field.value = "";
    void renderWasmArchive(file, info, revision, target, supplied);
  });
  const pending = element("p", "files-note", "Opening archive locally…");
  pending.setAttribute("role", "status");
  target.append(form, pending);
  const controller = new AbortController();
  gzipReads.set(target, controller);
  try {
    const result = await runWasmArchiveJob(file, "list", { password, signal: controller.signal });
    if (controller.signal.aborted || !isCurrentPreview(target, revision)) return;
    pending.remove();
    await showArchiveContents(file, info.format, revision, target, result, password);
  } catch (error) {
    if (!controller.signal.aborted && isCurrentPreview(target, revision)) {
      pending.textContent = error?.message || "Archive index unavailable.";
    }
  } finally {
    if (gzipReads.get(target) === controller) gzipReads.delete(target);
  }
}

async function renderPreview(file, info, revision, target = preview) {
  if (!isCurrentPreview(target, revision)) return;
  releasePreview(target);
  const isCurrent = () => isCurrentPreview(target, revision);
  if (info.signature === "sevenz" || info.signature === "rar") {
    await renderWasmArchive(file, info, revision, target);
    return;
  }
  const compressedTar = isCompressedTar(file, info);
  if (info.format === "zip" || info.format === "tar" || info.format === "iso" || compressedTar) {
    let controller;
    let pending;
    try {
      if (compressedTar) {
        controller = new AbortController();
        gzipReads.set(target, controller);
        pending = element("p", "files-note", "Opening gzip-compressed TAR…");
        pending.setAttribute("role", "status");
        target.append(pending);
        const tar = await decompressGzipTar(file, controller.signal);
        if (!isCurrent()) return;
        pending.remove();
        await showArchiveContents(tar, "tar.gz", revision, target);
      } else {
        await showArchiveContents(file, info.format, revision, target);
      }
    } catch (error) {
      pending?.remove();
      if (isCurrent()) emptyPreview(error.message || "Archive index unavailable.", target);
    } finally {
      if (controller && gzipReads.get(target) === controller) gzipReads.delete(target);
    }
    return;
  }
  await renderFileContent(file, info, target, isCurrent);
}

let pdfJsModule = null;

function pdfAsset(name, fallback) {
  return globalThis.__docbenchPdfAssets?.[name] || fallback;
}

async function ensurePdfJs() {
  if (pdfJsModule) return pdfJsModule;
  pdfJsModule = await import(pdfAsset("pdfModuleUrl", "/vendor/pdfjs/pdf.mjs"));
  pdfJsModule.GlobalWorkerOptions.workerSrc = pdfAsset("pdfWorkerUrl", "/vendor/pdfjs/pdf.worker.mjs");
  return pdfJsModule;
}

async function renderPdfEntryPreview(file, target, isCurrent, signal) {
  let loadingTask = null;
  const onAbort = () => loadingTask?.destroy().catch(() => {});
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const pdfjs = await ensurePdfJs();
    if (!isCurrent()) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isCurrent()) return;
    loadingTask = pdfjs.getDocument({ data: bytes, enableScripting: false, isEvalSupported: false });
    const pdf = await loadingTask.promise;
    if (!isCurrent()) return;
    const page = await pdf.getPage(1);
    if (!isCurrent()) return;
    const base = page.getViewport({ scale: 1 });
    const maxWidth = Math.max(280, Math.min(720, target.clientWidth || 640));
    const pixelRatio = Math.min(2, globalThis.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: Math.min(2, maxWidth / base.width) * pixelRatio });
    const canvas = element("canvas", "files-pdf-page");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    canvas.style.width = `${Math.ceil(viewport.width / pixelRatio)}px`;
    const context = canvas.getContext("2d", { alpha: false });
    await page.render({ canvasContext: context, viewport, background: "#ffffff" }).promise;
    if (!isCurrent()) return;
    target.append(
      element("p", "files-note", `Page 1 of ${pdf.numPages}, rendered locally from the archive entry. Open in PDF tools for the full document.`),
      canvas,
    );
  } catch (error) {
    if (isCurrent()) emptyPreview(`PDF preview unavailable. ${error?.message || error}`, target);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    loadingTask?.destroy().catch(() => {});
  }
}

function textDiagnosticsPanel(source, isCurrent, signal, target, truncated) {
  const wrap = element("div", "files-diagnostics");
  const button = element("button", "button compact", "Run text diagnostics");
  button.type = "button";
  const result = element("div", "files-diagnostics-result");
  result.hidden = true;
  button.addEventListener("click", () => {
    if (!isCurrent()) return;
    button.disabled = true;
    result.hidden = false;
    runTextDiagnostics(source, result, isCurrent, signal, target, button, truncated);
  });
  wrap.append(button, result);
  return wrap;
}

const severityRankOrder = (severity) => (severity === "high" ? 0 : severity === "medium" ? 1 : 2);

async function runTextDiagnostics(source, result, isCurrent, signal, target, button, truncated) {
  result.replaceChildren(element("p", "files-note", "Running diagnostics…"));
  const fmt = new Intl.NumberFormat();
  try {
    const stats = countDocumentStats(source);
    // Report the real UTF-8 size of the shown preview, not the LF-normalized serialization.
    const previewBytes = new TextEncoder().encode(source).byteLength;
    const inspector = globalThis.DocBenchTextInspector;
    const findings = inspector ? inspector.scanText(source) : [];
    const summary = inspector ? inspector.summarizeFindings(findings) : { high: 0, medium: 0, low: 0 };
    if (!isCurrent()) return;
    const list = element("ul", "files-findings");
    const shown = [...findings].sort((a, b) => severityRankOrder(a.severity) - severityRankOrder(b.severity) || a.offset - b.offset);
    for (const finding of shown) {
      const item = element("li", `severity-${finding.severity}`, "");
      item.textContent = `${finding.severity} · ${finding.label} · offset ${finding.offset}`;
      list.append(item);
    }
    result.replaceChildren(
      element("p", "files-note", `${fmt.format(stats.words)} words · ${fmt.format(stats.characters)} chars · ${fmt.format(previewBytes)} bytes${truncated ? ` (first ${formatBytes(MAX_TEXT_BYTES)} of the entry)` : ""}`),
      element("p", "files-note", `Findings: ${summary.high} high · ${summary.medium} medium · ${summary.low} low · showing ${shown.length}${findings.truncated ? " (scan truncated)" : ""}`),
      list,
    );
  } catch (error) {
    button.disabled = false;
    if (isCurrent()) result.replaceChildren(element("p", "files-note", `Diagnostics failed. ${error?.message || error}`));
    return;
  }
  const assets = globalThis.__docbenchTokenizerAssets || {};
  const liteModuleUrl = assets.liteUrl || "/vendor/js-tiktoken/lite.js";
  const rankModuleUrl = assets.rankUrl || "/vendor/js-tiktoken/ranks/o200k_base.js";
  const tokenNote = element("p", "files-note", "Token count: counting…");
  result.append(tokenNote);
  let worker;
  let blobUrl = "";
  try {
    const portableSource = globalThis.__docbenchTokenWorkerSource;
    if (typeof portableSource === "string" && portableSource) {
      blobUrl = URL.createObjectURL(new Blob([portableSource], { type: "text/javascript" }));
      worker = new Worker(blobUrl, { type: "module", name: "docbench-entry-stats" });
    } else {
      worker = new Worker("/token-counter-worker.mjs", { type: "module", name: "docbench-entry-stats" });
    }
  } catch {
    tokenNote.textContent = "Token count unavailable.";
    button.disabled = false;
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    return;
  }
  const cleanup = () => {
    worker.terminate();
    diagnosticsWorkers.delete(target);
    signal?.removeEventListener("abort", onAbort);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    button.disabled = false;
  };
  const onAbort = () => cleanup();
  signal?.addEventListener("abort", onAbort, { once: true });
  diagnosticsWorkers.set(target, { worker, blobUrl });
  worker.onmessage = (event) => {
    const data = event.data;
    if (!data || data.revision !== 1) return;
    if (data.type === "tokens") tokenNote.textContent = `Tokens: ${fmt.format(data.count)} · o200k`;
    else tokenNote.textContent = "Token count unavailable.";
    cleanup();
  };
  worker.onerror = () => {
    tokenNote.textContent = "Token count unavailable.";
    cleanup();
  };
  worker.postMessage({ type: "tokens", revision: 1, text: source, liteModuleUrl, rankModuleUrl });
}

async function renderFileContent(file, info, target, isCurrent, signal = null, archivePreview = false) {
  if (IMAGE_FORMATS.has(info.format)) {
    if (file.size > MAX_IMAGE_BYTES) {
      emptyPreview(`Image preview disabled above ${formatBytes(MAX_IMAGE_BYTES)} to protect browser memory.`, target);
    } else {
      if (info.format === "qoi") {
        try {
          readQoiHeader(new Uint8Array(await file.slice(0, 14).arrayBuffer()), file.size);
        } catch {
          if (isCurrent()) emptyPreview("QOI preview unavailable: invalid, oversized or unsupported image.", target);
          return;
        }
        if (!isCurrent() || signal?.aborted) return;
      }
      mediaPreview(file, info.format, target, isCurrent, signal);
    }
    return;
  }
  if (AUDIO_FORMATS.has(info.format)) {
    mediaPreview(file, info.format, target, isCurrent);
    return;
  }
  if (VIDEO_FORMATS.has(info.format)) {
    mediaPreview(file, info.format, target, isCurrent);
    return;
  }
  if (isTextFile(info)) {
    const source = await file.slice(0, MAX_TEXT_BYTES).text();
    if (!isCurrent()) return;
    const box = element("pre", "files-text", source);
    target.append(box);
    if (file.size > MAX_TEXT_BYTES) {
      target.prepend(element("p", "files-note", `Text preview limited to ${formatBytes(MAX_TEXT_BYTES)}.`));
    }
    if (info.format === "svg") {
      target.prepend(element("p", "files-note", "SVG shown as source only; external references are not loaded."));
    }
    if (archivePreview) target.prepend(textDiagnosticsPanel(source, isCurrent, signal, target, file.size > MAX_TEXT_BYTES));
    return;
  }
  if (info.format === "pdf" || info.format === "docx") {
    emptyPreview("Use the PDF workspace for document operations. This inspector leaves the file untouched.", target);
    return;
  }
  const bytes = new Uint8Array(await file.slice(0, MAX_HEX_BYTES).arrayBuffer());
  if (!isCurrent()) return;
  if (!bytes.length) {
    emptyPreview("Empty file.", target);
    return;
  }
  const lines = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const chunk = bytes.subarray(offset, offset + 16);
    const hex = [...chunk].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
    const ascii = [...chunk].map((byte) => byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".").join("");
    lines.push(`${offset.toString(16).padStart(6, "0")}  ${hex.padEnd(47)}  ${ascii}`);
  }
  target.append(element("p", "files-note", `Hex header, first ${formatBytes(bytes.length)}. No decoder selected.`), element("pre", "files-hex", lines.join("\n")));
}

function updateTool(entry, info) {
  activeTool = null;
  activeAudioTool = null;
  toolActions.hidden = !entry;
  toolButton.hidden = true;
  audioOpenButton.hidden = true;
  if (!entry || !info) return;

  if (AUDIO_FORMATS.has(info.format)) {
    activeAudioTool = { id: entry.id, format: info.format };
    audioOpenButton.hidden = false;
    toolActions.hidden = false;
  }
  const action = resolveFileTool(info, entry.size);
  if (!action) return;
  activeTool = { ...action, id: entry.id };
  toolButton.textContent = action.label;
  toolButton.hidden = false;
  toolActions.hidden = false;
}

let openingTool = false;
function refreshArchiveActions() {
  for (const view of archiveViews.values()) view.refreshActions();
}
async function openInTool() {
  const entry = store.get(store.activeId());
  if (openingTool || !activeTool || !entry || activeTool.id !== entry.id) return;
  const action = { ...activeTool };
  openingTool = true;
  toolButton.disabled = true;
  setStatus("Opening in specialist tool…");
  try {
    await dispatchToTool(action, entry.file, { doc: document, sheet: inspectorSheet, setStatus });
  } finally {
    openingTool = false;
    toolButton.disabled = false;
    refreshArchiveActions();
  }
}

async function showActive() {
  const activeId = store.activeId();
  cancelHash();
  resetEmbeddedMetadata();
  resetAudioSignal();
  resetMp3Index();
  mp3IndexButton.hidden = true;
  signalButton.hidden = true;
  signalOptions.hidden = true;
  signalMode.value = "prefix";
  signalWindow.hidden = true;
  signalScopeNote.hidden = true;
  signalStart.value = "0";
  signalDuration.value = "15";
  updatePar2Panel();
  embeddedKind = "";
  embeddedButton.hidden = true;
  dupRestorePending = false;
  dupReport = null;
  updateTool(null, null);
  if (activeRendered !== activeId) {
    if (dialog.open) dialog.close();
    releasePreview(dialogBody);
    activeRendered = activeId;
  }
  const revision = ++selectionRevision;
  const inspection = ++inspectorRevision;
  releasePreview();
  metadata.replaceChildren();
  globalThis.benchFormatReference?.render(fileReference, "");
  if (!activeId) {
    if (inspectorSheet.open) inspectorSheet.close();
    heading.removeAttribute("data-i18n-skip");
    heading.textContent = "Choose a file";
    setStatus("Files remain on this device.");
    toolActions.hidden = true;
    hashButton.hidden = true;
    emptyPreview("Open files or drop them here to inspect their headers.");
    return;
  }

  const entry = store.get(activeId);
  if (!entry) return;
  toolActions.hidden = false;
  hashButton.hidden = false;
  hashButton.disabled = Boolean(hashJob) || Boolean(dupController);
  const file = entry.file;
  heading.dataset.i18nSkip = "";
  heading.textContent = entry.path;
  if (!dupController) setStatus("Inspecting…");
  const start = performance.now();
  try {
    const info = await inspectLocalFile(file);
    if (inspection !== inspectorRevision || store.activeId() !== activeId) return;
    appendMetadata(info, performance.now() - start);
    embeddedKind = metadataKind(info.format) || (!info.mismatch ? metadataKind(info.extensionHint) : "");
    embeddedButton.hidden = !embeddedKind;
    mp3IndexButton.hidden = info.format !== "mp3" && (info.mismatch || info.extensionHint !== "mp3");
    signalButton.hidden = !signalSupported(info);
    signalOptions.hidden = signalButton.hidden;
    const cached = cachedHash(entry);
    if (cached) setHashField(cached);
    const format = info.format === "zip" && info.extensionHint === "docx"
      ? "docx" : info.format || globalThis.DocBenchTextFormats.formatHintFromFilename(file.name) || "";
    globalThis.benchFormatReference?.render(fileReference, format);
    updateTool(entry, info);
    metadata.prepend(field("Virtual path", entry.path));
    if (revision === selectionRevision && !dupController && hashJob?.id !== activeId && !dupReport) {
      setStatus(info.mismatch ? "Signature mismatch" : info.label, info.mismatch);
    }
    await renderPreview(file, info, revision);
  } catch (error) {
    if (revision !== selectionRevision || store.activeId() !== activeId) return;
    if (!dupController && hashJob?.id !== activeId) setStatus("Inspection failed", true);
    emptyPreview(error.message || "Could not read the file.");
  }
}

function updateDialogNavigation() {
  const index = dialogIds.indexOf(dialogId);
  dialogPrevious.disabled = index <= 0;
  dialogNext.disabled = index < 0 || index >= dialogIds.length - 1;
  dialogPosition.textContent = index >= 0 ? `${index + 1} / ${dialogIds.length}` : "";
}

async function showDialogEntry(id) {
  if (!dialog.open) return;
  const entry = store.get(id);
  if (!entry) {
    dialog.close();
    return;
  }
  const revision = ++dialogRevision;
  dialogId = id;
  dialogHeading.dataset.i18nSkip = "";
  dialogHeading.textContent = entry.path;
  updateDialogNavigation();
  releasePreview(dialogBody);
  emptyPreview("Preparing preview…", dialogBody);
  try {
    const info = await inspectLocalFile(entry.file);
    if (!isCurrentPreview(dialogBody, revision)) return;
    await renderPreview(entry.file, info, revision, dialogBody);
  } catch (error) {
    if (!isCurrentPreview(dialogBody, revision)) return;
    releasePreview(dialogBody);
    emptyPreview(error.message || "Preview unavailable.", dialogBody);
  }
}

function navigateDialog(step) {
  const next = adjacentVisibleId(dialogIds, dialogId, step);
  if (next) void showDialogEntry(next);
}

function openDialog() {
  if (dialog.open) return;
  const currentId = store.activeId();
  if (!currentId || !store.get(currentId)) return;
  dialogIds = currentVisible().map((entry) => entry.id);
  if (!dialogIds.includes(currentId)) dialogIds = [currentId];
  dialogFocusReturn = document.activeElement;
  dialog.showModal();
  void showDialogEntry(currentId);
}

function addFiles(input) {
  const result = store.addFiles(input);
  if (result.skipped) setStatus("Only " + result.ids.length + " files added. Queue limit: 100.", true);
}

let zipStatusSource = "";
function setZipStatus(message) {
  zipStatusSource = message;
  zipStatus.textContent = globalThis.BenchI18n?.t(message) || message;
}
window.addEventListener("bench:languagechange", () => {
  if (zipStatusSource) setZipStatus(zipStatusSource);
});

async function packSelectedZip(password = "") {
  if (zipController) return;
  let selected;
  try {
    selected = planZipEntries(store.selectedIds().map((id) => store.get(id)));
  } catch (error) {
    setZipStatus(error?.message || "Invalid ZIP selection.");
    return;
  }
  const nativeSave = globalThis.isSecureContext
    && typeof globalThis.showSaveFilePicker === "function";
  if (!nativeSave && selected.totalBytes > ZIP_PACK_LIMITS.maxMemorySourceBytes) {
    setZipStatus("This browser supports ZIP downloads up to 56 MiB of source files.");
    return;
  }
  if (!password && (!globalThis.fflate?.ZipDeflate || !globalThis.fflate?.ZipPassThrough)) {
    setZipStatus("Local ZIP compression is unavailable.");
    return;
  }

  const controller = new AbortController();
  zipController = controller;
  cancelZipButton.hidden = false;
  zipProgress.hidden = false;
  zipProgress.value = 0;
  setZipStatus("Preparing ZIP…");
  const filename = password ? "docbench-files-encrypted.zip" : "docbench-files.zip";
  renderList();
  try {
    let sink;
    if (nativeSave) {
      let handle;
      try {
        handle = await globalThis.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: "ZIP archive", accept: { "application/zip": [".zip"] } }],
        });
      } catch (error) {
        if (error?.name === "AbortError") {
          setZipStatus("ZIP export canceled.");
          return;
        }
        throw error;
      }
      if (controller.signal.aborted) {
        setZipStatus("ZIP export canceled.");
        return;
      }
      const writable = await handle.createWritable();
      sink = {
        write: (bytes) => writable.write(bytes),
        close: () => writable.close(),
        abort: () => writable.abort(),
      };
    } else {
      sink = createMemoryZipSink();
    }
    const writer = password ? packZipAes : packZip;
    const result = await writer(selected.items, {
      password, zipApi: globalThis.fflate, sink, signal: controller.signal,
      profile: compressionSelect.value,
      maxSourceBytes: nativeSave ? ZIP_PACK_LIMITS.maxSourceBytes : ZIP_PACK_LIMITS.maxMemorySourceBytes,
      maxOutputBytes: nativeSave ? ZIP_PACK_LIMITS.maxStreamBytes : ZIP_PACK_LIMITS.maxMemoryBytes,
      onProgress: ({ phase, filesDone, filesTotal, bytesDone, bytesTotal }) => {
        if (phase === "committing") {
          zipFinalizing = true;
          cancelZipButton.hidden = true;
          setZipStatus("Finalizing ZIP…");
          return;
        }
        zipProgress.value = Math.round(100 * (bytesTotal ? bytesDone / bytesTotal : filesDone / filesTotal));
        setZipStatus(`Packing ZIP · ${filesDone}/${filesTotal} files · ${formatBytes(bytesDone)} / ${formatBytes(bytesTotal)}`);
      },
    });
    if (!nativeSave) {
      const url = URL.createObjectURL(result.output);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
    zipProgress.value = 100;
    setZipStatus(`ZIP saved · ${result.files} files · ${formatBytes(result.outputBytes)}`);
  } catch (error) {
    setZipStatus(controller.signal.aborted || error?.name === "AbortError"
      ? "ZIP packing canceled." : `ZIP failed: ${error?.message || String(error)}`);
  } finally {
    zipController = null;
    zipFinalizing = false;
    cancelZipButton.hidden = true;
    zipProgress.hidden = true;
    renderList();
  }
}

function clearZipPassword() {
  zipExportPassword.value = "";
  zipExportConfirm.value = "";
  zipPasswordError.hidden = true;
  zipPasswordError.textContent = "";
}

packZipButton.addEventListener("click", () => {
  if (zipController) return;
  if (encryptionSelect.value === "aes256") {
    clearZipPassword();
    zipPasswordDialog.showModal();
    zipExportPassword.focus();
  } else {
    void packSelectedZip();
  }
});
zipPasswordForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const password = zipExportPassword.value;
  if (!password || password !== zipExportConfirm.value || password.length > 1024) {
    zipPasswordError.textContent = "Passwords must match and contain 1–1024 characters.";
    zipPasswordError.hidden = false;
    zipExportConfirm.focus();
    return;
  }
  clearZipPassword();
  zipPasswordDialog.close();
  void packSelectedZip(password);
});
getNode("#files-zip-password-cancel").addEventListener("click", () => zipPasswordDialog.close());
zipPasswordDialog.addEventListener("close", clearZipPassword);
window.addEventListener("pagehide", clearZipPassword);
cancelZipButton.addEventListener("click", () => {
  if (!zipFinalizing) zipController?.abort();
});

let par2JobStatusSource = "";
function setPar2JobStatus(message) {
  par2JobStatusSource = message;
  par2JobStatus.textContent = globalThis.BenchI18n?.t(message) || message;
}
window.addEventListener("bench:languagechange", () => {
  if (par2JobStatusSource) setPar2JobStatus(par2JobStatusSource);
});

function setPar2PanelStatus(message) {
  par2Status.textContent = globalThis.BenchI18n?.t(message) || message;
}

let par2PanelBase = null;
function updatePar2Panel() {
  if (par2Importing > 0) return; // importing outputs/repairs must not disturb the panel
  const activeId = store.activeId();
  const entry = activeId ? store.get(activeId) : null;
  const show = Boolean(entry && isPar2FileName(entry.name));
  const base = show ? par2BaseName(entry.path || entry.name) : null;
  const changed = base !== par2PanelBase;
  if (changed) {
    // Switching sets (or leaving the panel) invalidates any running job.
    par2PanelController?.abort();
    par2PanelBase = base;
    par2LastVerify = null;
    par2Results.replaceChildren();
  }
  par2Panel.hidden = !show;
  if (!show) return;
  par2VerifyButton.disabled = Boolean(par2PanelController);
  par2RepairButton.disabled = Boolean(par2PanelController)
    || !par2LastVerify || !par2LastVerify.some((row) => row.missing || row.ok === false);
  if (changed) setPar2PanelStatus(`Verify ${base} plus its volumes and source files from this list.`);
}

function renderPar2Results(rows) {
  par2Results.replaceChildren();
  for (const row of rows) {
    const item = element("li", "files-par2-row");
    const label = row.missing
      ? `${row.name} · missing`
      : row.ok ? `${row.name} · OK` : `${row.name} · ${row.damaged ?? 0} damaged slices`;
    item.append(element("span", "", label));
    if (row.missing || row.ok === false) item.classList.add("files-par2-bad");
    par2Results.append(item);
  }
}

async function createPar2FromSelection() {
  if (par2JobController) return;
  const spark = globalThis.SparkMD5;
  if (!spark?.ArrayBuffer?.hash) {
    setPar2JobStatus("PAR2 needs the local spark-md5 module, which failed to load.");
    return;
  }
  const selected = store.selectedIds().map((id) => store.get(id)).filter(Boolean);
  if (!selected.length) return;
  const stem = selected[0].name.replace(/\.[^.]*$/u, "");
  const baseName = selected.length === 1 && stem ? stem : "docbench-files";
  const controller = new AbortController();
  par2JobController = controller;
  cancelPar2Button.hidden = false;
  renderList();
  // Ask for the destination up front: the directory picker needs transient
  // user activation, which generation could outlast.
  const directorySave = globalThis.isSecureContext && typeof globalThis.showDirectoryPicker === "function";
  let directory = null;
  if (directorySave) {
    try {
      directory = await globalThis.showDirectoryPicker({ mode: "readwrite" });
    } catch (error) {
      par2JobController = null;
      cancelPar2Button.hidden = true;
      renderList();
      if (error?.name === "AbortError") setPar2JobStatus("PAR2 export canceled.");
      else setPar2JobStatus(`PAR2 failed: ${error?.message || String(error)}`);
      return;
    }
    if (controller.signal.aborted) return;
  }
  par2Progress.hidden = false;
  par2Progress.value = 0;
  setPar2JobStatus("Generating PAR2 parity…");
  try {
    const created = await createPar2(
      selected.map((entry) => ({ name: entry.path || entry.name, blob: entry.file })),
      {
        baseName,
        blockSize: 16 * 1024,
        redundancy: Number(par2RedundancySelect.value) || 0.1,
        spark,
        signal: controller.signal,
        onProgress: ({ phase, done, total }) => {
          if (phase === "packets") {
            setPar2JobStatus("Writing PAR2 packets…");
            return;
          }
          par2Progress.value = Math.round(100 * (done / Math.max(1, total)));
          setPar2JobStatus(phase === "hash"
            ? `Hashing files · ${done}/${total}`
            : `Computing recovery slices · ${done}/${total}`);
        },
      },
    );
    const outputs = [{ name: created.baseName, blob: created.base }, ...created.volumes];
    if (directory) {
      for (const output of outputs) {
        const handle = await directory.getFileHandle(output.name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(output.blob);
        await writable.close();
      }
    } else {
      for (const output of outputs) downloadArchiveEntry(output.blob, output.name);
    }
    par2Progress.value = 100;
    setPar2JobStatus(`PAR2 saved · ${outputs.length} files · ${created.report.recoverySlices} recovery slices · ${formatBytes(created.report.recoveryBytes)}`);
  } catch (error) {
    setPar2JobStatus(controller.signal.aborted || error?.name === "AbortError"
      ? "PAR2 generation canceled." : `PAR2 failed: ${error?.message || String(error)}`);
  } finally {
    par2JobController = null;
    cancelPar2Button.hidden = true;
    par2Progress.hidden = true;
    renderList();
  }
}

async function runPar2Verify() {
  const activeId = store.activeId();
  const entry = activeId ? store.get(activeId) : null;
  if (!entry || !isPar2FileName(entry.name) || par2PanelController) return;
  const controller = new AbortController();
  par2PanelController = controller;
  par2VerifyButton.disabled = true;
  par2RepairButton.disabled = true;
  par2Results.replaceChildren();
  setPar2PanelStatus("Reading PAR2 index…");
  const result = await par2Workspace.verifySet(activeId, { signal: controller.signal });
  const aborted = controller.signal.aborted;
  par2PanelController = null;
  if (aborted) return; // updatePar2Panel already reset the panel
  par2VerifyButton.disabled = false;
  if (!result.ok) {
    setPar2PanelStatus(result.canceled ? "PAR2 verify canceled." : `PAR2 verify failed: ${result.error}`);
    return;
  }
  const rows = result.files.map((file) => ({
    name: file.name, missing: !file.present, ok: file.ok, damaged: file.damagedSlices,
  }));
  par2LastVerify = rows;
  renderPar2Results(rows);
  const damaged = rows.filter((row) => row.missing || row.ok === false);
  par2RepairButton.disabled = damaged.length === 0;
  setPar2PanelStatus(damaged.length === 0
    ? `All ${rows.length} files are correct.`
    : `${damaged.length} of ${rows.length} files are damaged or missing.`);
}

async function runPar2Repair() {
  const activeId = store.activeId();
  if (!activeId || par2PanelController) return;
  const controller = new AbortController();
  par2PanelController = controller;
  par2VerifyButton.disabled = true;
  par2RepairButton.disabled = true;
  setPar2PanelStatus("Repairing from recovery slices…");
  const result = await par2Workspace.repairSet(activeId, { signal: controller.signal });
  const aborted = controller.signal.aborted;
  par2PanelController = null;
  if (aborted) return; // updatePar2Panel already reset the panel
  par2VerifyButton.disabled = false;
  if (par2LastVerify) {
    par2RepairButton.disabled = !par2LastVerify.some((row) => row.missing || row.ok === false);
  }
  if (!result.canRepair) {
    setPar2PanelStatus(result.error ? `PAR2 repair failed: ${result.error}` : `Cannot repair: ${result.reason}`);
    return;
  }
  par2Results.replaceChildren();
  for (const repaired of result.files) {
    const item = element("li", "files-par2-row");
    item.append(element("span", "", repaired.repaired
      ? `${repaired.name} · repaired ${repaired.repairedSlices} slices`
      : `${repaired.name} · ${repaired.ok ? "OK" : "unrepaired"}`));
    if (!repaired.ok) item.classList.add("files-par2-bad");
    if (repaired.importedId) {
      const save = element("button", "button compact", "Save repaired");
      save.type = "button";
      save.addEventListener("click", () => void saveRepairedFile({
        name: repaired.importedName || repaired.name,
        blob: store.get(repaired.importedId)?.file,
      }));
      item.append(save);
    }
    par2Results.append(item);
  }
  if (result.importErrors?.length) {
    setPar2PanelStatus(`Repair complete but ${result.importErrors.length} file(s) not added to the list (queue full?). Originals left untouched.`);
    return;
  }
  setPar2PanelStatus(result.ok
    ? `Repair complete · ${result.repaired} file(s) added to the list. Originals left untouched.`
    : "Repair finished with unrepaired files.");
}

async function saveRepairedFile(repaired) {
  const nativeSave = globalThis.isSecureContext && typeof globalThis.showSaveFilePicker === "function";
  if (nativeSave) {
    try {
      const handle = await globalThis.showSaveFilePicker({
        suggestedName: repaired.name,
        types: [{ description: "Repaired file", accept: { "application/octet-stream": [".bin"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(repaired.blob);
      await writable.close();
      setPar2PanelStatus(`Saved repaired ${repaired.name}. Original left untouched.`);
    } catch (error) {
      if (error?.name !== "AbortError") setPar2PanelStatus(`Save failed: ${error?.message || String(error)}`);
    }
    return;
  }
  downloadArchiveEntry(repaired.blob, repaired.name);
  setPar2PanelStatus(`Downloaded repaired ${repaired.name}. Original left untouched.`);
}

par2CreateButton.addEventListener("click", () => void createPar2FromSelection());
cancelPar2Button.addEventListener("click", () => par2JobController?.abort());
par2VerifyButton.addEventListener("click", () => void runPar2Verify());
par2RepairButton.addEventListener("click", () => void runPar2Repair());
toolButton.addEventListener("click", openInTool);
audioOpenButton.addEventListener("click", playAudioDock);
getNode("#files-audio-close").addEventListener("click", closeAudioDock);
audioDockPlayer.addEventListener("error", () => {
  if (audioDockId) audioDockStatus.textContent = "This browser cannot play the selected audio codec.";
});
getNode("#files-new-document").addEventListener("click", () => {
  const newButton = getNode("#new-button");
  if (!newButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))) return;
  document.dispatchEvent(new CustomEvent("docbench:activate-workspace", {
    detail: { mode: "document" },
  }));
});
getNode("#files-open").addEventListener("click", () => fileInput.click());
getNode("#files-open-folder").addEventListener("click", () => folderInput.click());
fileInput.addEventListener("change", () => {
  addFiles(fileInput.files);
  fileInput.value = "";
});
folderInput.addEventListener("change", () => {
  addFiles(folderInput.files);
  folderInput.value = "";
});
clearButton.addEventListener("click", () => store.clear());
removeButton.addEventListener("click", () => store.remove(store.selectedIds()));
previewButton.addEventListener("click", openDialog);
if (typeof inspectorSheet.showModal === "function") {
  inspectButton.addEventListener("click", () => {
    if (filesPanel.hidden || inspectButton.hidden || inspectButton.disabled || inspectorSheet.open) return;
    inspectButton.focus({ preventScroll: true });
    inspectorSheet.showModal();
    inspectorSheet.scrollTop = 0;
    syncInspectorStatus();
  });
  inspectorClose.addEventListener("click", () => inspectorSheet.close());
  inspectorSheet.addEventListener("close", syncInspectorStatus);
  inspectorSheet.addEventListener("click", (event) => {
    if (event.target === inspectorSheet && event.clientY < inspectorSheet.getBoundingClientRect().top) {
      inspectorSheet.close();
    }
  });
  if (inspectorViewport.addEventListener) inspectorViewport.addEventListener("change", syncInspectorLayout);
  else inspectorViewport.addListener(syncInspectorLayout);
  syncInspectorLayout();
}
getNode("#files-dialog-close").addEventListener("click", () => dialog.close());
dialogPrevious.addEventListener("click", () => navigateDialog(-1));
dialogNext.addEventListener("click", () => navigateDialog(1));
dialog.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey
    || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  if (event.target instanceof Element
    && event.target.closest("audio, video, input, select, textarea, [contenteditable]")) return;
  event.preventDefault();
  navigateDialog(event.key === "ArrowRight" ? 1 : -1);
});
dialog.addEventListener("close", () => {
  dialogRevision += 1;
  dialogIds = [];
  dialogId = null;
  releasePreview(dialogBody);
  dialogPosition.textContent = "";
  const focusTarget = dialogFocusReturn;
  dialogFocusReturn = null;
  // A specialist handoff has already moved focus to its visible mode tab.
  if (filesPanel.hidden) return;
  if (focusTarget instanceof HTMLElement && focusTarget.isConnected
    && !focusTarget.disabled && !focusTarget.closest("[hidden]")) focusTarget.focus();
  else if (!previewButton.disabled) previewButton.focus();
});
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});
search.addEventListener("input", () => {
  query = search.value;
  renderList();
});
sort.addEventListener("change", () => {
  sortBy = sort.value;
  renderList();
});
viewList.addEventListener("click", () => { viewMode = "list"; renderList(); });
viewGrid.addEventListener("click", () => { viewMode = "grid"; renderList(); });
selectVisible.addEventListener("click", () => {
  store.setSelection(currentVisible().map((entry) => entry.id));
});
duplicatesButton.addEventListener("click", () => {
  if (dupController) dupController.abort();
  else void runDuplicateScan();
});
hashButton.addEventListener("click", () => void hashLocalFile(store.activeId()));
embeddedButton.addEventListener("click", () => void readActiveMetadata());
signalButton.addEventListener("click", () => void readActiveAudioSignal());
mp3IndexButton.addEventListener("click", () => void checkActiveMp3Index());
mp3IndexDownload.addEventListener("click", () => {
  const copy = mp3IndexCopy;
  if (!copy || store.activeId() !== copy.id || store.get(copy.id)?.file !== copy.file) return;
  downloadArchiveEntry(copy.blob, copy.name);
});
signalMode.addEventListener("change", () => {
  signalWindow.hidden = signalMode.value !== "window";
  signalScopeNote.hidden = signalMode.value === "prefix";
});
bindFileDrop(getNode("#files-drop-zone"), addFiles);
bindFileDrop(list, addFiles);
store.subscribe(() => {
  if (audioDockId && !store.get(audioDockId)) closeAudioDock();
  pruneHashCache();
  if (hashJob && !store.get(hashJob.id)) cancelHash();
  if (dupController || lastDupResult) {
    const visibleIds = store.visible().map((entry) => entry.id).join("\n");
    if (dupController && visibleIds !== dupScanIds) dupController.abort();
    if (lastDupResult && visibleIds !== lastDupScanIds) lastDupResult = null;
  }
  renderList();
  if (dupReport) {
    const fresh = filterDupReport(dupReport);
    if (JSON.stringify(fresh.groups) !== JSON.stringify(dupReport.groups)) renderDuplicateReport(fresh, false);
    else dupReport = fresh;
  }
  if (activeRendered !== store.activeId()) showActive();
});
new MutationObserver(() => {
  if (filesPanel.hidden && inspectorSheet.open) inspectorSheet.close();
  if (filesPanel.hidden && audioDockId) closeAudioDock();
  if (filesPanel.hidden && !zipFinalizing) zipController?.abort();
  if (filesPanel.hidden) {
    cancelHash();
    resetEmbeddedMetadata();
    resetAudioSignal();
    resetMp3Index();
    dupController?.abort();
    par2JobController?.abort();
    par2PanelController?.abort();
  }
  if (filesPanel.hidden) {
    archiveViews.get(preview)?.close();
    archiveViews.get(dialogBody)?.close();
  }
  if (!filesPanel.hidden && dupRestorePending) {
    dupRestorePending = false;
    showActive();
  }
}).observe(filesPanel, { attributes: true, attributeFilter: ["hidden"] });
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  if (!zipFinalizing) zipController?.abort();
  par2JobController?.abort();
  par2PanelController?.abort();
  cancelHash();
  resetEmbeddedMetadata();
  resetAudioSignal();
  resetMp3Index();
  dupController?.abort();
  closeAudioDock();
  releasePreview();
  releasePreview(dialogBody);
  store.clear();
});
const nativeIngress = createFileIngress(store, {
  canImport: () => !openingTool,
  resetView: () => {
    query = "";
    search.value = "";
    folder = "";
    renderList();
  },
  activateFiles: () => document.dispatchEvent(new CustomEvent("docbench:activate-workspace", {
    detail: { mode: "files" },
  })),
});
globalThis.DocBenchFiles = Object.freeze({
  ...nativeIngress,
  snapshot: (options) => store.snapshot(options),
  inspect: async (id) => {
    const entry = store.get(id);
    if (!entry) return { ok: false, error: "Unknown or stale file ID." };
    const info = await inspectLocalFile(entry.file);
    return { ok: true, id, format: info.format, family: info.family,
      size: info.size, mismatch: Boolean(info.mismatch),
      evidence: info.evidence, signature: info.signature || null };
  },
  hashSha256: hashLocalFile,
  findDuplicates: runDuplicateScan,
  select: (ids) => store.setSelection(ids),
  focus: (id) => store.setActive(id),
  capabilities: () => Object.freeze({
    kind: "files",
    maxFiles: MAX_FILES,
    hash: "sha256",
    duplicates: true,
    par2: par2WorkspaceCapabilities(),
  }),
  par2Verify: (id, signal) => par2Workspace.verifySet(id, { signal }),
  par2Repair: (id, signal) => par2Workspace.repairSet(id, { signal }),
  par2Create: (ids, options) => par2Workspace.createSet(ids, options || {}),
  archiveList: (id, options, signal) => archiveWorkspace.listArchive(id, { ...(options || {}), signal }),
  readEmbeddedMetadata,
  analyzeAudioSignal,
});
document.dispatchEvent(new Event("docbench:files-ready"));
renderList();
showActive();
