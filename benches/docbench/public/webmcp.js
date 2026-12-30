"use strict";

(() => {

  const context = document.modelContext;
  if (!context?.registerTool) return;

  const registration = globalThis.BenchWebMcp?.createRegistrationLifecycle(context, "Docbench");
  if (!registration) return;
  const { register } = registration;

  const editor = document.querySelector("#editor");
  const formatSelect = document.querySelector("#format-select");
  const eolSelect = document.querySelector("#eol-select");
  const statusBadge = document.querySelector("#status-badge");
  const preview = document.querySelector("#preview");
  const filenameLabel = document.querySelector("#filename-label");
  const documentFormats = globalThis.DocBenchTextFormats?.formatIds
    || ["txt", "md", "json", "jsonc", "json5", "jsonl", "yaml", "xml"];
  const allowedFormats = new Set(documentFormats);

  if (!editor || !formatSelect || !eolSelect || !statusBadge || !preview) return;

  async function prepareCurrentFormat() {
    const format = formatSelect.value;
    const text = editor.value;
    try {
      await globalThis.DocBenchRuntimes.load(format);
    } catch (error) {
      return error.message;
    }
    if (format !== formatSelect.value || text !== editor.value) return "Document changed while loading its parser.";
    return "";
  }

  const validateThroughUi = async () => {
    const error = await prepareCurrentFormat();
    if (error) return { ready: false, error };
    const validateButton = document.querySelector("#validate-button");
    if (!validateButton) return { ready: false, ok: false };
    validateButton.click();
    return { ready: true, ok: !statusBadge.classList.contains("bad") };
  };

  const snapshot = ({ includeText = false } = {}) => {
    const value = editor.value;
    const result = {
      filename: filenameLabel?.textContent || "",
      format: formatSelect.value,
      lineEndings: eolSelect.value,
      status: statusBadge.textContent || "",
      preview: (preview.textContent || "").slice(0, 5000),
      lines: value.split("\n").length,
      characters: value.length,
    };
    if (includeText) {
      result.text = value.slice(0, 50000);
      result.textTruncated = value.length > 50000;
    }
    return result;
  };


  // The Files module loads after this classic script in both hosted and portable builds.
  // Expose the existing visible workspace state, never a second file store.
  let filesToolsRegistered = false;
  function registerFilesTools() {
    const files = globalThis.DocBenchFiles;
    if (filesToolsRegistered || !files) return;
    filesToolsRegistered = true;

    register({
      name: "read_file_workspace",
      title: "Read Docbench Files workspace",
      description: "Read bounded local file queue metadata. Names and paths are hidden unless explicitly requested.",
      inputSchema: {
        type: "object",
        properties: {
          includeNames: { type: "boolean", default: false },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 30 },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute({ includeNames = false, limit = 30 } = {}) {
        if (typeof includeNames !== "boolean" || !Number.isInteger(limit) || limit < 1 || limit > 100) {
          return { ok: false, error: "Invalid includeNames or limit." };
        }
        return { ok: true, ...files.snapshot({ includeNames, limit }) };
      },
    });

    register({
      name: "inspect_local_file",
      title: "Inspect local file header",
      description: "Inspect a user-imported file by short-lived ID. Returns format/evidence only, not source bytes or filename.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", maxLength: 128 } },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ id } = {}) {
        if (typeof id !== "string" || id.length > 128) {
          return { ok: false, error: "Invalid file ID." };
        }
        return files.inspect(id);
      },
    });

    register({
      name: "sha256_local_file",
      title: "Compute local file SHA-256",
      description: "Compute the SHA-256 of a file already imported into the open Files workspace. Use a file ID from read_file_workspace. Returns the ID, digest, size and cache status.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", minLength: 1, maxLength: 128 } },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async execute(input = {}, { signal } = {}) {
        const id = input?.id;
        if (typeof id !== "string" || !id || id.length > 128 || Object.keys(input).length !== 1) {
          return { ok: false, error: "Invalid file ID." };
        }
        return files.hashSha256(id, signal);
      },
    });

    register({
      name: "find_duplicate_files",
      title: "Find exact local file duplicates",
      description: "Scan the imported Files queue and replace the current preview with a duplicate report. Returns grouped file IDs, sizes and SHA-256 digests.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: false },
      async execute(input = {}, { signal } = {}) {
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) {
          return { ok: false, error: "This tool takes no arguments." };
        }
        const result = await files.findDuplicates(signal);
        if (!result.ok) return result;
        return {
          ok: true, scanned: result.scanned, hashed: result.hashed, hashedBytes: result.hashedBytes,
          groups: result.groups.map(({ hash, size, members }) => ({
            sha256: hash, size, fileIds: members.map(({ id }) => id),
          })),
        };
      },
    });

    register({
      name: "select_local_files",
      title: "Select Docbench Files entries",
      description: "Update the visible local file selection by IDs. Does not open OS file pickers or read contents.",
      inputSchema: {
        type: "object",
        properties: {
          ids: { type: "array", maxItems: 100, items: { type: "string", maxLength: 128 } },
        },
        required: ["ids"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute({ ids } = {}) {
        if (!Array.isArray(ids) || ids.length > 100
          || ids.some((id) => typeof id !== "string" || id.length > 128)) {
          return { ok: false, error: "Invalid file IDs." };
        }
        if (!files.select(ids)) return { ok: false, error: "Unknown or stale file ID." };
        return { ok: true, ...files.snapshot() };
      },
    });

    register({
      name: "focus_local_file",
      title: "Focus Docbench file inspector",
      description: "Focus an imported file by ID using the existing Files UI, without selecting extra files.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", maxLength: 128 } },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute({ id } = {}) {
        if (typeof id !== "string" || id.length > 128 || !files.focus(id)) {
          return { ok: false, error: "Unknown or stale file ID." };
        }
        return { ok: true, ...files.snapshot() };
      },
    });

    register({
      name: "list_file_capabilities",
      title: "List Docbench Files capabilities",
      description: "Report observed Files capabilities and limits (hashing, duplicates, PAR2 verify/create/repair). Returns what actually ships, not wishlist items.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
      execute(input = {}) {
        if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) {
          return { ok: false, error: "This tool takes no arguments." };
        }
        if (typeof files.capabilities !== "function") return { ok: false, error: "Files capabilities are unavailable." };
        return { ok: true, ...files.capabilities() };
      },
    });

    register({
      name: "par2_verify",
      title: "Verify a PAR2 set in the Files workspace",
      description: "Verify the PAR2 set of a .par2 file ID against source files in the same workspace (base plus .volNN+MM.par2 volumes, matched by path). Returns per-file slice/full-MD5 status; file names come from the PAR2 metadata and no file content is returned.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", maxLength: 128 } },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ id } = {}, { signal } = {}) {
        if (typeof id !== "string" || !id || id.length > 128) return { ok: false, error: "Invalid file ID." };
        return files.par2Verify(id, signal);
      },
    });

    register({
      name: "par2_repair",
      title: "Repair a PAR2 set in the Files workspace",
      description: "Reconstruct damaged or missing files of a PAR2 set and add each repaired file to the workspace under a .repaired name; originals are never overwritten. Returns typed per-file results with the new file IDs.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", maxLength: 128 } },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      async execute({ id } = {}, { signal } = {}) {
        if (typeof id !== "string" || !id || id.length > 128) return { ok: false, error: "Invalid file ID." };
        return files.par2Repair(id, signal);
      },
    });

    register({
      name: "par2_create",
      title: "Create PAR2 parity for workspace files",
      description: "Generate a standard .par2 index plus .volNN+MM.par2 volumes for the given workspace file IDs and add them to the workspace. Returns the generation report and the new file IDs; no source content is returned.",
      inputSchema: {
        type: "object",
        properties: {
          ids: { type: "array", maxItems: 2000, items: { type: "string", maxLength: 128 } },
          redundancy: { type: "number", minimum: 0, maximum: 1, default: 0.1 },
          baseName: { type: "string", maxLength: 200 },
        },
        required: ["ids"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      async execute({ ids, redundancy = 0.1, baseName } = {}, { signal } = {}) {
        if (!Array.isArray(ids) || !ids.length || ids.length > 2000
          || ids.some((id) => typeof id !== "string" || !id || id.length > 128)) {
          return { ok: false, error: "ids must be 1..2000 workspace file IDs." };
        }
        if (!(typeof redundancy === "number" && redundancy >= 0 && redundancy <= 1)) {
          return { ok: false, error: "redundancy must be a number between 0 and 1." };
        }
        if (baseName !== undefined && (typeof baseName !== "string" || !baseName || baseName.length > 200)) {
          return { ok: false, error: "Invalid baseName." };
        }
        return files.par2Create(ids, { redundancy, baseName, signal });
      },
    });

    register({
      name: "list_archive_entries",
      title: "List archive entries in the Files workspace",
      description: "List entries of a ZIP, TAR, TAR.GZ, ISO 9660, 7z or RAR file already imported into the Files workspace, by file ID. Returns bounded metadata only (names, sizes, flags) — never entry content. Encrypted 7z/RAR headers may need a password.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", maxLength: 128 },
          password: { type: "string", maxLength: 256 },
          maxEntries: { type: "integer", minimum: 1, maximum: 2000, default: 2000 },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ id, password, maxEntries } = {}, { signal } = {}) {
        if (typeof id !== "string" || !id || id.length > 128) return { ok: false, error: "Invalid file ID." };
        return files.archiveList(id, { password, maxEntries }, signal);
      },
    });

    register({
      name: "read_embedded_metadata",
      title: "Read embedded metadata of a workspace file",
      description: "Read bounded embedded metadata (EXIF/media tags) of an image or media file in the Files workspace, by file ID. GPS coordinates require explicit includeGps opt-in; cover art bytes are never returned.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", maxLength: 128 },
          includeGps: { type: "boolean", default: false },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ id, includeGps = false } = {}, { signal } = {}) {
        if (typeof id !== "string" || !id || id.length > 128) return { ok: false, error: "Invalid file ID." };
        if (typeof includeGps !== "boolean") return { ok: false, error: "includeGps must be a boolean." };
        return files.readEmbeddedMetadata(id, { includeGps }, signal);
      },
    });
    register({
      name: "analyze_audio_signal",
      title: "Analyze a workspace file's primary audio signal",
      description: "Decode a bounded prefix, selected timestamp window, or full-track pass of the primary audio track and return per-channel peak, RMS, DC, quiet runs, near-full-scale samples, impulse candidates and timestamp gaps. Full native FLAC may compare decoded PCM MD5. No PCM or waveform bytes; browser codec support varies. Findings are not proof of damage.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", maxLength: 128 },
          mode: { type: "string", enum: ["prefix", "window", "full"], default: "prefix" },
          startSeconds: { type: "number", minimum: 0, maximum: 86400 },
          durationSeconds: { type: "number", minimum: 1, maximum: 300 },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute({ id, mode = "prefix", startSeconds, durationSeconds } = {}, { signal } = {}) {
        if (typeof id !== "string" || !id || id.length > 128) return { ok: false, error: "Invalid file ID." };
        return files.analyzeAudioSignal(id, signal, { mode, startSeconds, durationSeconds });
      },
    });
  }
  document.addEventListener("docbench:files-ready", registerFilesTools, { once: true });
  registerFilesTools();

  register({
    name: "read_document",
    title: "Read Docbench document",
    description: "Read the current Docbench document state and optionally its text without changing it.",
    inputSchema: {
      type: "object",
      properties: { includeText: { type: "boolean", default: false } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute({ includeText = false } = {}) {
      return snapshot({ includeText });
    },
  });


  for (const [name, title, action] of [
    ["undo_document", "Undo last document edit", "undo"],
    ["redo_document", "Redo document edit", "redo"],
  ]) {
    register({
      name,
      title,
      description: "Use the visible Documents editor history. Local only; cannot restore another opened file.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute() {
        const history = globalThis.DocBenchDocumentHistory;
        if (!history) return { ok: false, error: "Document history is unavailable." };
        const changed = history[action]();
        return { ok: changed, changed, ...history.status() };
      },
    });
  }

  register({
    name: "set_document_text",
    title: "Set Docbench document text",
    description: "Replace the document editor text and optionally select its format using the existing Docbench UI state.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", maxLength: 500000 },
        format: { type: "string", enum: documentFormats },
      },
      required: ["text"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, untrustedContentHint: true },
    async execute({ text, format } = {}) {
      if (typeof text !== "string" || text.length > 500000) {
        return { ok: false, error: "text must be a string of at most 500000 characters." };
      }
      if (format !== undefined && !allowedFormats.has(format)) {
        return { ok: false, error: `format must be one of: ${documentFormats.join(", ")}.` };
      }
      const setTextAndFormat = () => {
        editor.value = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        if (format) {
          formatSelect.value = format;
          formatSelect.dispatchEvent(new Event("change", { bubbles: true }));
        }
        eolSelect.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const history = globalThis.DocBenchDocumentHistory;
      if (history?.transaction) history.transaction(setTextAndFormat);
      else setTextAndFormat();
      const validation = await validateThroughUi();
      if (!validation.ready) return { ok: false, error: validation.error || "Document validator is not ready." };
      return { ok: validation.ok, ...snapshot({ includeText: true }) };
    },
  });

  register({
    name: "validate_document",
    title: "Validate Docbench document",
    description: "Validate or inspect the current supported Docbench text format and update the visible result.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    async execute() {
      const validation = await validateThroughUi();
      if (!validation.ready) return { ok: false, error: validation.error || "Document validator is not ready." };
      return { ok: validation.ok, ...snapshot() };
    },
  });

  register({
    name: "format_document",
    title: "Format Docbench document",
    description: "Auto-format the current document with Docbench's existing formatter and return the resulting text and status.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, untrustedContentHint: true },
    async execute() {
      const error = await prepareCurrentFormat();
      if (error) return { ok: false, error };
      const before = editor.value;
      document.querySelector("#format-button")?.click();
      const result = snapshot({ includeText: true });
      const failed = statusBadge.dataset.formatResult === "failed";
      return { ok: !failed, changed: editor.value !== before, ...result };
    },
  });


  register({
    name: "preview_document_repairs",
    title: "Preview Docbench text repairs",
    description: "Plan exact-offset text repairs without changing the editor. Returns counts and bounded codepoint/offset descriptions, never document contents. Applying requires user review in Docbench.",
    inputSchema: {
      type: "object",
      properties: {
        groups: {
          type: "array", maxItems: 4, uniqueItems: true,
          items: { type: "string", enum: ["bidi", "controls", "invisible", "spaces"] },
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute({ groups } = {}) {
      const repair = globalThis.DocBenchTextRepair;
      const inspect = globalThis.DocBenchTextInspector;
      if (!repair?.planRepairs || !inspect?.scanText) {
        return { ok: false, error: "Text repair engine is not ready." };
      }
      if (groups !== undefined && (!Array.isArray(groups) || groups.length > 4
        || new Set(groups).size !== groups.length
        || groups.some((group) => !repair.groups.some((item) => item.id === group)))) {
        return { ok: false, error: "Invalid repair groups." };
      }
      const source = editor.value;
      const findings = inspect.scanText(source);
      const plan = repair.planRepairs(source, findings, groups);
      return {
        ok: !plan.blocked,
        blocked: plan.blocked,
        reason: plan.reason,
        categories: plan.counts,
        proposed: plan.changes.length,
        examples: plan.changes.slice(0, 30).map((change) => ({
          group: change.group,
          codepoint: change.codepoint,
          offset: change.offset,
          operation: change.replacement ? "replace_with_space" : "remove",
        })),
        examplesTruncated: plan.changes.length > 30,
      };
    },
  });

  register({
    name: "inspect_document",
    title: "Inspect Docbench document",
    description: "Read Docbench's local text-safety inspection for hidden characters, markers and prompt-injection-like patterns without changing the document.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute() {
      const inspector = globalThis.DocBenchTextInspector;
      if (!inspector?.scanText || !inspector?.summarizeFindings) {
        return { ok: false, error: "Text inspector is not ready." };
      }
      const findings = inspector.scanText(editor.value);
      return {
        ok: true,
        count: findings.length,
        truncated: Boolean(findings.truncated || findings.length > 100),
        summary: inspector.summarizeFindings(findings),
        findings: findings.slice(0, 100).map((finding) => ({
          severity: finding.severity,
          label: finding.label,
          detail: finding.detail,
          line: finding.line,
          column: finding.column,
          offset: finding.offset,
          length: finding.length,
        })),
      };
    },
  });
})();
