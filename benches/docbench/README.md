# [Docbench](https://docbench.bartek.lol/)

[![Bench CI](https://github.com/travnie/twojstar/actions/workflows/benches-release.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/benches-release.yml)  
[![pdfjs-dist](https://img.shields.io/badge/pdfjs-dist-CB3837?logo=npm&logoColor=white&style=flat-square)](https://www.npmjs.com/package/pdfjs-dist) [![pdf-lib](https://img.shields.io/badge/pdf-lib-CB3837?logo=npm&logoColor=white&style=flat-square)](https://www.npmjs.com/package/@cantoo/pdf-lib) [![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?logo=cloudflareworkers&logoColor=white&style=flat-square)](https://developers.cloudflare.com/workers/)

Local-first file workbench with document and PDF tools. Files is the starting explorer; supported text, PDF and DOCX entries open contextually in existing tools. **User files remain in the browser**: never silently upload, rename or rewrite originals. Preserving PDF bookmarks, metadata, attachments and text/EOL fidelity is a release boundary.

## Implemented

- **Documents:** open HTTPS UTF-8 text URLs up to 5 MiB (CORS required); edit CSV and HTML as plain source. Preview/edit TXT, Markdown, JSON/JSONC/JSONL, XML/YAML/TOML, SVG (source editing with a script-inert rendered graphic next to the XML tree), scripts/configs and playlists; safe HTML rendering; direct save where supported, otherwise download. TXT/Markdown and structured JSON merges; conflict reporting without number coercion. JSON tools appear for JSON-family formats, with local conversion between JSON, JSONC, JSON5 and JSONL. JSONL maps to an array; conversion removes comments and preserves JSON numeric lexemes. The Documents editor provides Undo/Redo toolbar buttons and Ctrl/Cmd+Z / Ctrl+Y or Ctrl/Cmd+Shift+Z shortcuts, with bounded in-memory history. Repeated Backspace is grouped; formatting, JSON transformations and WebMCP edits are covered. History resets when loading, merging or creating a document, and does not reverse saved disk writes. Inspection-guided text repairs can preview and explicitly apply removal of suspicious directional, control and invisible characters, with optional unusual-space normalization and one-step undo. Truncated scans and context-dependent findings stay manual.
- **PDF:** DOCX↔PDF (structure-first PDF→DOCX, not pixel-perfect), merge/split, reorder/delete, extract, bookmarks, metadata, attachments and optimization. Verify structure and attachments before downloads.
- **Files (home):** local folder/drop import, search/sort, independent selection and preview, signature/MIME and metadata inspection (including disk images: ISO 9660/UDF via a bounded volume-descriptor read at sector 16, plus QCOW2, VDI, VHDX headers and IMG/VHD extension hints); ZIP/ZIP64 and ISO 9660 folder navigation, selective extraction with CRC-32 or WinZip AES authentication (stored/DEFLATE entries), and local ZIP packing for up to 100 selected files. ZIP exports preserve safe folder paths, rename duplicate names, show progress and support cancellation. Compression profiles: Smart (store known precompressed formats, DEFLATE remaining entries), Store, Fast, Balanced and Maximum. Native Save As streams large output (up to 512 MiB source); download fallback is capped at 56 MiB source and 64 MiB output, with no ZIP64 output. Optional AES-256 content encryption uses the existing zip.js worker; entry names remain visible and passwords are not stored. Responsive explorer, preview and inspector panes. Context actions open text/PDF editors or the existing DOCX→PDF converter; unsupported files remain inspectable without pretending to be editable. Image preview ≤48 MiB, text preview ≤128 KiB; QOI uses a bounded local JS worker when native decode fails (16 Mi pixels, 8,192 px per side). Other unsupported codecs remain inspectable. Text entries inside archives get an on-demand diagnostics panel (word/character/byte stats, o200k token count in a lazy worker, Unicode/control-character findings from the shared text inspector), bounded to the previewed 128 KiB. The read-only modal can navigate the filtered visible list with Previous/Next or arrow keys (media controls keep their own keys); each preview cancels stale reads and releases media URLs on change or close. Audio can play in an explicit mini-player while browsing other files; removing the source, leaving Files or closing the player revokes its object URL. The inspector computes a SHA-256 digest on demand with a bounded chunked local read (cached per file), and Find duplicates groups byte-identical files by size plus full-content SHA-256, rendering a report and offering selection of all but one copy per group.
- **WebMCP:** workspace snapshots, visible selection, per-file SHA-256 and
  exact duplicate reports from the same UI and file store. Diagnostic results
  include opaque IDs, sizes and digests. Text repair previews return category
  counts, offsets, codepoints and operation examples. Apply repairs in the
  document UI. No arbitrary filesystem paths or system pickers. PAR2 ships
  as `list_file_capabilities`, `par2_verify`, `par2_repair` and
  `par2_create` over the same workspace adapter (`public/par2-workspace.mjs`)
  as the visible panel: verify returns per-file slice/MD5 status, repair adds
  reconstructed files under `.repaired` names (originals untouched), create
  imports the generated `.par2` + volumes into the workspace. Results are
  typed and bounded — never raw file content. `list_archive_entries` lists
  ZIP/TAR/TAR.GZ/ISO 9660/7z/RAR entries by file ID (`public/workspace-inspect.mjs`,
  same index engines as the preview), and `read_embedded_metadata` returns
  bounded EXIF/media fields with GPS coordinates only on explicit opt-in and
  never cover bytes.

The text editor toolbar keeps Open file, New, Find, Copy, Undo/Redo and Save or
Download visible. More holds the remaining import, inspection, wrapping and
export actions. Find and replace
matches literal text, supports case matching and groups Replace all as one undo
within the editor's existing history limit.

On phones, File details opens the active file's inspector as a bottom sheet.
The same file properties and contextual actions appear inline on wider screens.

**Read embedded metadata** runs locally on demand. Inspect EXIF, orientation,
ICC profile names and embedded GPS in supported JPEG, TIFF, PNG and HEIF
images. Read tags, cover art, codecs, dimensions and track properties in
supported audio/video containers: codec IDs/parameters, recorded track bitrates,
color information and dispositions, track/disc numbers. First four listed
video tracks also get coded geometry, pixel aspect/flip and bounded packet
timing (sampled PTS cadence, gap range, packet count and container-marked
keys). Target 256 packets, hard cap 288 per track, 1.5 s soft sampling
deadline; no full-file CFR/VFR verdict or decoding. Single-audio-track
files get additional codec profile, reported bitrate, lossless bit depth, tag
format, composer and ReplayGain where present; AIFF (technical fields only)
and WavPack metadata use the supplementary reader. No playback promise for
additional codecs. For Ogg, check page CRCs, sequence discontinuities, missing
final EOS flags (only after a complete CRC-valid scan), and invalid/truncated
page boundaries. Scan at most 2 MiB / 256 pages. For little-endian RIFF/WAVE,
check up to 256 top-level chunk headers, declared bounds, padding extent and
simple PCM/float frame alignment; skip payloads and unknown chunks. Both have
a 750 ms soft deadline, with the original 10 s worker deadline; no decoding,
whole-file integrity guarantee or automatic repair. Findings survive metadata
parser rejection. RF64/RIFX and nested WAVE chunk contents are not checked.
For native FLAC and MPEG Layer III, skip up to 16 leading ID3v2 extents
(including footer checks); scan up to 2 MiB of audio / 256 frame spans,
with the same soft deadline. MP3: exact header-derived boundaries, CBR/VBR
indexes (first unprotected Xing/Info frame, compare counts only on complete
single-chain scans), ID3v1 tail recognition. No MP3 payload/CRC verification;
free-format, other MPEG layers, VBRI and other tail tags not validated.
FLAC: top-level metadata extents, inferred consecutive CRC-8 frame headers
and CRC-16 spans; compare final declared sample count when known. CRC is
not a subframe syntax check, cannot rule out appended zero bytes or
guarantee valid audio; decoded STREAMINFO MD5 not checked.
Covers up to 2 MiB, first 16 media tracks, one shared
24 MiB media read budget and 48 MiB image limit. No geocoding or metadata edits.
[exifr source](https://github.com/MikeKovarik/exifr/tree/v7.1.3) ·
[Mediabunny source](https://github.com/Vanilagy/mediabunny/tree/v1.66.8) ·
[music-metadata source](https://github.com/Borewit/music-metadata).

ZIP and single-volume ZIP64 folder previews read the central directory by range
(up to 2,000 entries). Stored and DEFLATE entries support CRC-32 verification
and WinZip AES AE-1/AE-2 (128/192/256-bit). Passwords stay in the current preview.
Up to 8 MiB per previewed entry and three nested archive levels. PDF entries
render their first page locally in the entry preview (entries above 8 MiB fall
back to extraction); rendering resources are released on Back or cancel and the
active PDF editor document is never touched. Back restores
the parent folder and selection. Extraction checks local metadata, sizes,
compression ratios and integrity. Up to 64 MiB per entry, 32 MiB per compressed
AES payload and 48 MiB for memory downloads. Native Save As for larger output.
Folder extraction writes to a new dedicated folder. ZipCrypto, split archives
and other ZIP methods are unsupported.

TAR browses and downloads regular files from POSIX ustar, basic GNU TAR,
and POSIX PAX with UTF-8 paths and size overrides. PAX applies global and
per-entry headers, with a 64 KiB per-header and 2 MiB total metadata budget.
Previews up to 8 MiB. Checks header checksums. Skips links, special files and
unsafe paths. `.tar.gz` and `.tgz`
use local browser gzip decoding before indexing, with a 32 MiB limit on both
compressed and expanded data. Gzip CRC-32 and size must pass before entries
appear. Single gzip member. GNU long-name ('L') records override the next
entry's path within the same metadata budget as PAX (64 KiB per record,
2 MiB total) and keep the usual path validation; 'K' link-target records are
skipped together with their links. Sparse files require another reader.

7z and RAR: pinned 7-Zip 26.06 WASM decoder, tree navigation, password input, file
preview and extraction. Batch extraction to a new folder or download as ZIP.
Limits: 32 MiB archive input and extracted entry, 128 MiB total expanded data,
8 MiB preview, 2,000 index entries, 100 entries / 32 MiB output per batch.
Decoder jobs time out after 30 seconds. The pinned WASM binary is SHA-256
verified before execution. Unsupported methods and damaged archives fail closed.
Links/special files and ambiguous paths are not exported. WASM internal
dictionary memory is engine-dependent.

PAR2 verify, repair and parity generation: `public/par2-index.mjs` walks
PAR2 v2 packet headers of the main `.par2` plus `.volNN+MM.par2` volumes
without loading recovery payloads (512 MiB per-volume header-walk budget,
100k packets, 2,000 files, 32,768 source blocks per set).
`public/par2-verify.mjs` checks per-slice CRC-32 and MD5-16k (every slice is
zero-padded to the block size, as PAR2 hashes it) plus the full-file MD5 via
spark-md5 3.0.2 (MIT). Cross-checked against CLI fixtures generated by
par2cmdline-turbo v1.5.0. `public/gf16.mjs` + `public/par2-repair.mjs` add
CLI-compatible repair: damaged/missing slices are reconstructed from recovery
slices by GF(2^16) Vandermonde inversion (primitive polynomial 0x1100B, generator
2, little-endian 16-bit words, PAR2 coprime-log base sequence), present blocks
move to the right-hand side, and every reconstructed file is re-verified
(slice CRC-32/MD5-16k + full MD5) before being returned as a new Blob — the
damaged original is never overwritten. Cross-checked against par2cmdline-turbo:
repaired files pass `par2 v`. `public/par2-create.mjs` generates standard
`.par2` index + `.volNN+MM.par2` volumes locally (same GF(2^16) math, encoder
side: recovery slice e is the XOR of source blocks scaled by the coprime-log
coefficient for exponent e; every packet MD5 covers bytes 32..end, IFSC stores
slice MD5 then CRC-32, each slice zero-padded to the block size).
Cross-checked the other direction too: sets created in the browser pass
`par2 v` and `par2 r` from par2cmdline-turbo v1.5.0. Verify/repair budgets:
512 MiB source data, 256 MiB recovery payload, 4,096 damaged blocks.
Generation budgets: 2,000 files, 32,768 source blocks, 256 MiB recovery,
512 MiB source, block size 16 B–16 MiB (multiple of 4). In the Files
workspace, "Create PAR2" generates a set from the selected files
(redundancy select, saved to a chosen folder via the directory picker or
downloaded, with progress and cancel). Selecting a `.par2` file shows a
PAR2 panel with Verify and Repair; repaired files are exported through an
explicit save dialog or download and never overwrite the damaged original.

## Security

URL opening needs HTTPS connections in the HTML CSP. Any injected script could use those connections; protect the page against script injection. Other assets retain their restricted policy.

## Source map

| Concern | Source |
| --- | --- |
| File selection/preview | `public/file-store.mjs`, `public/file-routing.mjs`, `public/files-workspace.mjs` |
| Signature/MIME detection and header inspection | `public/file-signatures.mjs` |
| Embedded image/media metadata | `public/file-metadata.mjs`, `public/file-metadata-worker.mjs` |
| Local SHA-256 hashing and duplicate grouping | `public/file-hash.mjs` |
| Local ZIP packing | `public/zip-pack.mjs` |
| Archive indexes and folder tree | `public/zip-index.mjs`, `public/tar-index.mjs`, `public/zip-tree.mjs` |
| 7z/RAR job runner | `public/archive-engine.mjs` |
| 7z/RAR CLI | `public/archive-7zip-core.mjs`, `public/archive-worker.mjs` |
| ZIP validation/extraction and AES worker | `public/zip-extract.mjs`, `public/zip-aes-worker.js` |
| PAR2 index, verify, repair and generation | `public/par2-index.mjs`, `public/par2-verify.mjs`, `public/gf16.mjs`, `public/par2-repair.mjs`, `public/par2-create.mjs` |
| Browser WebMCP tools and discovery | `public/webmcp.js`, [Bench agent discovery](../shared/agent-discovery.ts) |
| Document formats, merges and JSON conversion | `public/document-formats.js`, `public/document-merge.mjs`, `public/document-json-convert.mjs` |
| Undo/Redo | `public/document-history.js` |
| History model | `public/document-history-core.js` |
| PDF/editor features | `public/pdf-app.mjs`, `public/pdf-core.mjs`, `public/docx-converter.mjs`, `public/pdf-to-docx.mjs`, `public/document-enhancements.mjs` |
| Shared file ingress | [`../shared/local-files.js`](../shared/local-files.js); generated consumer copy, **do not edit** |
| Roadmap and engine evaluation | [File Workbench](FILE_WORKBENCH.md#practical-sequencing) |
| ChatGPT plugin | [`plugin/`](plugin/) / [`CHATGPT_PLUGIN.md`](plugin/CHATGPT_PLUGIN.md) |

```sh
cd benches
npm ci
npm run check:docbench
npm run dev --workspace=docbench
```

Build also produces ignored `public/portable.html`. Cloudflare Workers Builds:
root `benches`, commands `npm run build:docbench`, `npm run deploy:docbench`,
`npm run preview:docbench`. Watch `benches/docbench/**`, `benches/shared/**`,
`benches/scripts/**`, `benches/package.json` and `benches/package-lock.json`.

## Embedded file ingress (v1)

Android and other first-party shells can pass a browser `File` to
`globalThis.DocBenchFiles.importFile(file)`. Check for `DocBenchFiles.version === 1`
first; when absent, subscribe with `document.addEventListener` to the one-shot
`docbench:files-ready` event and recheck the interface (the event is dispatched
on `document` and is not replayed). This synchronous API returns `{ ok: true, id }` on acceptance or
`{ ok: false, error }` when the shared queue is full, the file is invalid,
or a specialist file open is still pending. In the last case, retry the import.
`DocBenchFiles.version === 1` identifies the contract. It imports into the
**existing** Files store, clears filters and opens Files; the user can then
inspect or explicitly open a supported editor/converter. No file bytes leave the
browser, no original is overwritten and no element IDs are part of this API.

Older portable builds do not expose this method. Native clients may retain a
legacy picker fallback until their pinned offline Bench is updated. Update the
Kanarek staging commit and all three portable hashes together only after
cross-app import/export checks pass.
