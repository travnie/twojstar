# Doc Bench

> Local-first file workbench with contextual text, PDF and DOCX tools. Source files remain in the browser.

Doc Bench runs at https://docbench.bartek.lol/.

- [File formats and local tool capabilities](https://docbench.bartek.lol/formats/)

## Files (start here)

- Import local files and folders, then search, sort, inspect detected signatures and preview without uploads. Disk images (ISO 9660, UDF, QCOW2, VDI, VHD, VHDX, raw IMG) are recognized by header signatures where present, plus a bounded volume-descriptor read at sector 16 for ISO 9660/UDF.
- Open supported text and PDF files in their specialist tools; convert DOCX through the existing local converter.
- Preview images, audio, video and archive contents, including ZIP64, WinZip AES, ISO 9660 disk images and nested archives. Unsupported formats still show bounded properties and diagnostics.
- Hash files on demand with SHA-256 in the inspector; find exact duplicates (size + SHA-256) across the list with a report and bulk selection.
- Removing items from the workspace does not delete source files on disk.

## Documents

- Edit arbitrary UTF-8 text and recognize TXT/Markdown, JSON-family, YAML/TOML/XML/SVG, INI/config, Batch/CMD, PowerShell, shell/dotfiles, .env and M3U/M3U8/PLS playlist files, with conservative content detection for generic or unknown filenames.
- Validate and format structured text, plus minify or explicitly repair JSON-family documents; scripts and loose configs remain raw to avoid unsafe rewrites.
- Save directly back to an opened file only when the browser grants a writable file handle; otherwise use Save as or download an edited copy.
- Inspect Markdown, JSON-family formats, YAML, TOML and XML with richer tree previews; SVG source renders as a script-inert graphic next to its XML tree.
- Undo/Redo changes in the editor using toolbar controls or Ctrl/Cmd+Z,
  Ctrl+Y and Ctrl/Cmd+Shift+Z. Held Backspace is one reversible step.
  History resets on open/merge/new; Undo never reverses disk writes.
- Review text-inspection repairs for hidden separators, bidi and control
  characters. Normalize unusual spaces only when selected. Inspect changes
  before Apply; Undo is available. Truncated/contextual findings stay manual.
- Preserve UTF-8 BOM and LF, CRLF or CR line endings unless deliberately changed.
- Merge TXT/Markdown in picker order into a new document. Mixed input becomes Markdown.
- Smart-merge JSON/JSONC objects recursively or concatenate root arrays.
  Keep original number text. Later files win scalar and nested type conflicts.
  Count all conflicts and list the first 100 conflict paths. Validate and
  concatenate JSONL/NDJSON records.
  JSON5 remains outside smart merge.
- Save back to a selected local file in supported browsers or download the result.

## PDFs

- Convert DOCX to PDF locally, then continue editing the converted PDF in the same workspace.
- Export the current PDF to DOCX with page order and text preserved; PDF bookmarks become Word headings/bookmarks.
- Preview PDFs locally.
- Merge files and reorder or delete pages.
- Inspect and edit bookmark trees while remapping targets after page changes.
- Apply lossless optimization, optional lossy image recompression and Fast Web View.
- Rebuild and verify the result before download.

## Privacy and agent access

Files stay in the browser; the application has no telemetry. On WebMCP
hosts, `read_document`, `set_document_text`, `validate_document`,
`format_document`, `inspect_document` and read-only
`preview_document_repairs`, `undo_document` and `redo_document` use
the visible editor state.
Repair previews return counts, offsets, codepoints and operations, not
source text; applying repairs requires the visible UI. Other tool results
can contain document text and follow the host/model data-handling policy.

In the open Files workspace, call `read_file_workspace` for local file IDs.
`sha256_local_file` takes an ID and shares the inspector's digest cache.
`find_duplicate_files` runs the visible scan over the imported queue and
returns groups with IDs, sizes and SHA-256 digests. Results omit names, paths
and file bytes.

## Links

- [Application](https://docbench.bartek.lol/)
- [Concise LLM guide](https://docbench.bartek.lol/llms.txt)
- [Full LLM guide](https://docbench.bartek.lol/llms-full.txt)
- [Source](https://github.com/travnie/twojstar/tree/main/benches/docbench)
- [Portable builds](https://github.com/travnie/twojstar/releases/latest)
