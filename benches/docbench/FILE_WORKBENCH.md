# File Workbench: research and direction

Product direction and engine evaluation. Shipping status: [README](README.md). Active work sequence: [Practical sequencing](#practical-sequencing).

Docbench is already a **local-first document and PDF studio**: expand the existing application into a general-purpose file workbench, not a parallel app, forked editor or second file library. Preserve current document fidelity rules and browser-only file handling.

"Bench" can also mean **hands-on experiments with competing engines**, not a stopwatch contest: compile, run on real files, keep only genuinely useful discoveries.

## Desired experience

- Open a local file without uploading it; detect type via magic/signatures, structure and extension, with confidence and warnings on disagreement.
- Common inspector for name, size, MIME/container/codec, checksums, properties, timestamps, encoding, color/audio properties, format-specific metadata.
- Open an archive as a tree without extracting everything where the format permits. Preview selected nested entries with **existing** Docbench PDF, document and text viewers or the new image/audio viewers.
- Inspect, selectively extract, extract all, create and update archives where the engine supports it; expose format, level, method and encryption options conditionally rather than promising unsupported combinations.
- Support browser-native formats and modern alternatives, not merely historic JPEG/MP3/ZIP defaults. Missing browser decode must not mean missing metadata.
- Keep Save as/download and the existing writable File System Access path where available; handle Android's more limited picker/storage APIs explicitly.
- Optional offline/portable use; no mandatory backend, accounts or cloud sync.

## Explorer and manager experience

**Initial Files-first shell (2026-11-09):** Files opens by default, with responsive explorer/preview/inspector panes and contextual links to the existing text editor, PDF tools and DOCX converter. Shared file store handles up to 100 files, bounded header inspection, preview, multiselection and read-only ZIP listing.

Also shipped: tree navigation with breadcrumbs, selective extraction, ZIP packing from a selection, batch extraction for 7z/RAR, embedded metadata inspector (EXIF/ICC/GPS, media tags, cover art). Remaining work: numbered list under [Practical sequencing](#practical-sequencing).

- **Desktop:** source/tree and breadcrumbs on the left; searchable sortable file table or thumbnail grid in the center; contextual inspector on the right. Resize/collapse panels without replacing document editing features.
- **Mobile:** one main pane, a selection toolbar, a bottom-sheet inspector and fullscreen preview on demand. Never require hover or desktop-only shortcuts.
- **Selection:** distinguish focused/previewed item from selected items. Use checkbox/tap selection, Shift range, Ctrl/Cmd toggle and explicit Select all *visible*. Keep selection stable after search, sorting and view switching. Always show batch count, total bytes and action eligibility.
- **Preview:** single click/tap can open a lightbox for images, mini-player for audio, or video/document viewer; Escape, backdrop, focus restoration, next/previous navigation and keyboard accessibility are mandatory. A docked mini-player may persist while browsing without keeping abandoned Blob URLs. Cancel superseded previews and use an active-item generation token to reject late async results. Unsupported formats show metadata, not a blank panel.
- **Actions:** create ZIP from selected files; inspect/compare/hash, extract selected archive entries, and export a report. Queue operations with progress, cancel, validation and honest partial failure states. Do not expose destructive filesystem actions without a writable, explicit user grant.
- **Source types:** local Files/Blobs, picker/dropped directories, read-only virtual archive entries, transient OPFS results. All must use the *same* explorer and preview components; do not fork them per archive codec.
- **Scale:** virtualize very large lists and generate thumbnails only for visible rows. Do not preload every file, preview, image decoder or WAV stream.

**Browser permissions:**
- Prefer standard file pickers/drag-and-drop. Offer `showDirectoryPicker()` only in a supported **secure context** (HTTPS or localhost) with user activation; offline `file://` builds need a fallback.
- `webkitdirectory` can import folders without persistent handles. For dropped folders, traverse `DataTransferItem` directory entries using supported APIs and preserve relative paths; the current shared `bindFileDrop` exposes only a flat `File[]` and must not be treated as a directory-tree parser.
- Firefox and Safari do not support the full File System Access picker family. Android pickers and directory handling need explicit tests; a read-only imported folder is **not** a filesystem mount.
- Never imply the web page can browse or rewrite the device's entire disk. See [browser support](https://web-platform-dx.github.io/web-features-explorer/features/file-system-access/).

### Internal contract

Keep one canonical **virtual file model**, independent of UI frameworks:

- **Opaque entry ID** unique across all simultaneously mounted sources, plus explicit mount/source identity and lifetime. Never derive identity from a logical path alone: two archives can both contain `notes.txt`. Store display name, relative path, parent, source kind, immutable Blob snapshot or bounded read/stream adapter, MIME/signature provenance, size/timestamps and capabilities without eagerly copying complete file contents.
- Entry operations: `readRange`, `stream`, `inspect`, `preview`, `listChildren`, `extract` and `export`, each gated by adapter capabilities. Preview adapters return an explicit bounded Blob URL or supported streaming media source with MIME, cancellation and disposal. Native media elements cannot consume a raw arbitrary stream; use a tested MediaSource route or bounded temporary file, otherwise report unsupported rather than buffer an entire archive entry. Do not make a read-only ZIP index look like a full archive editor.
- Keep **selection state separate from active preview**, stable across list reordering and filtering. A batch `createArchive` action consumes a validated selected-ID snapshot, resolves entries, preserves safe relative paths and handles name collisions deterministically. Never implement per-entry `pack`.
- For writable directory handles, pin `File` snapshots per job or revalidate source version/content before publishing an archive or report; abort if a source changes after validation. Do not pretend size/timestamp checks alone guarantee immutable contents.
- File work occurs in lazy task-specific modules and Web Workers. Worker requests include cancellation and byte/entry/time budgets. Revoke object URLs; clean temporary OPFS data; never read whole GB-scale archives merely to populate thumbnails or the file tree.
- Reuse the existing shared Bench primitives for truly common functionality (local file drop, sizes, maybe later job progress/notifications). Keep each Bench's shell, permission boundary, styling and Cloudflare Worker separate.

### Beyond ordinary preview: file diagnostics

These are candidate *utilities*, not promises of shipped detection accuracy:

- **Text/code:** carry the existing token counter, hidden-Unicode/control-char inspection, encoding/EOL checks and format validation into the explorer; compare versions, spot duplicate content and report suspicious byte/name mismatches with deterministic evidence.
- **Archives:** compression ratios, duplicate names, traversal and symlink warnings, encrypted entries, structure map, safe nested previews and a reproducibility/round-trip report. Size estimates must not claim ZIP64 support until the selected engine actually supports it.
- **Images:** EXIF/GPS privacy inspection, ICC/orientation, palette and histograms; side-by-side difference, perceptual duplicate candidates, visually lossless export comparisons and codec size/quality bake-offs.
- **Audio:** codec/tag/cover-art inspector, container/packet integrity, waveform/spectrogram, clipping, long-silence detection, channel/bitrate analysis, volume comparison, and optional local salvage/trim/convert. Distinguish structural evidence from signal heuristics; never overwrite originals or silently discard data.
- **Video:** stream/track inventory, dimensions/rotation, duration, timecode, poster frames and metadata anomalies; avoid implying every codec can play merely because its container can be read.
- **Cross-format:** hashes, exact-duplicate grouping, a comparison view, audit export, and **local benchmark runs** recording engine, version, browser, resource usage and correctness. All warnings are explainable heuristics, not a malware verdict or guarantee of corruption detection.

### Format exploration matrix

These are **investigation targets**, not a claim of existing implementation. Track each format separately as detect / metadata / preview or playback / extract / encode or pack / encrypted support / tested browsers.

- **Archives/containers**
  - First: ZIP/ZIP64 (AES and non-Deflate methods), 7z, RAR/RAR5, TAR, gzip, bzip2, xz and zstd.
  - Later: multi-volume, solid and password-protected archives; CAB, UDF, AR/CPIO, WIM/DMG and read-only exploration of other disk images (ISO 9660 browsing shipped; Joliet names are not decoded, and cooked images whose records the two parsers read differently - multi-extent, extended-attribute - are rejected rather than listed).
- **Images**
  - First: JPEG, PNG/APNG, GIF, WebP, AVIF, SVG, BMP, TIFF and ICO.
  - Later: **JPEG XL (JXL)**, HEIF/HEIC, QOI, animated/multipage images, camera RAW; color profiles and orientation.
- **Audio**
  - First: **MP3 and Opus** (Ogg Opus / WebM Opus), Vorbis, FLAC, WAV/PCM, AAC/M4A and AIFF.
  - Later: ALAC, WavPack, additional supported codecs, waveforms, spectrograms and album art.
- **Existing documents**
  - First: TXT, Markdown, JSON-family, YAML/XML, PDF, DOCX and currently supported configs/playlists.
  - Later: route archive entries into current preview/editing tools; preserve existing fidelity guarantees.
- **Metadata**
  - First: hashes, signatures, MIME, timestamps, EXIF, XMP, IPTC, ICC, ID3, Vorbis comments and container/codec data.
  - Later: compare embedded versus filesystem metadata; report unknown fields; display privacy-sensitive GPS explicitly.

"Supports Opus" must distinguish container from codec; likewise JPEG XL preview may need WASM even when a browser understands JPEG. Do not conflate **detection**, **decoding**, **rendering**, **encoding** and **lossless metadata extraction**.

Native API support varies across Chrome, Firefox, Safari and Android.

## Experiment routing across the Bench family

Docbench is not the final destination for every good idea; the existing [Bench workspace](../README.md#source-boundaries) is the routing map:

- **Docbench:** archives, file trees, document editing, standalone file inspection, local conversion, metadata and cross-format operations.
- **Codebench:** QR/barcode generation, image/scanner input, SVG/canvas and raster output, color/palette tooling, image safety, optical decoding. A graphics library may be more useful here than in a general image viewer.
- **Streambench:** live audio/video, radio, playlists, player state, HLS, stream/track diagnostics and metadata. Try promising media, waveform and container candidates here when they serve live playback better than a local-file inspector.
- **Shared Bench primitives:** file/Blob ingress, bounded diagnostics, capability schemas, WebMCP registration, progress/cancel or preview conventions **only after two real consumers justify sharing**. Each Bench owns its UI, Cloudflare Worker, security policy, browser permissions and release flow. No copied engines or second canonical registry.
- **Candidate afterlife:** failed or ill-fitting Docbench prototypes may move to Codebench/Streambench with their notes and fixtures. A candidate can also remain an optional experiment, not a permanent dependency.

Experiment with language and ecosystem *where useful* - technology choices live under [UI and language experiments](#ui-and-language-experiments).

Test a tiny compiled slice before any wholesale migration. Measure practical integration and learning value, not novelty for its own sake.

### Practical admission check

1. **Does it compile?** Reproducible, pinned source and basic build in CI. If it needs extra runtime features, state those limits and stop early.
2. **Does it run?** Open a real file or stream in the deployed/static build, not only in an isolated language playground. Preserve CSP, offline/single-file portable output and lazy loading where applicable.
3. **Does it feel useful?** Try normal clicks, touch, open/close, playback, batch failures and navigating back on a phone and a desktop. Prefer practical success and a usable feature over millisecond rankings.
4. **Does it preserve data/privacy?** Bounded input, readable errors, cancellation, cleanup, no silent uploads, destructive actions or unsupported-format promises. Archive safety and document fidelity remain hard gates regardless of hobby/experiment status.
5. **Where does it fit?** Adopt into the owner Bench, share only a genuinely reusable primitive, or keep the exploration notes and move on. No compulsory 20-run performance tournament before prototyping.

## Proposed architecture

**Data plane:** user browser, local `File`/`Blob`/streams, Web Workers and on-demand WebAssembly. **Docbench file operations stay browser-only: files are not uploaded.**

- Cloudflare Worker serves the UI/assets and narrow API endpoints that do not receive file contents; its memory/CPU quota is not a browser processing limit.
- A server-only conversion would require a separate, explicitly approved future product change with visible upload consent, retention/deletion policy and matching updates to the local-first contract here and in the [ChatGPT file viewer plan](plugin/CHATGPT_PLUGIN.md). R2/Containers are **not** authorized or in scope for this workbench implementation.

**UI plane:** evolve the existing Docbench shell; start with the Files explorer as an isolated, mountable UI surface rather than rewrite the PDF and document editors. Svelte 5 is the leading candidate, subject to a measured prototype and normal/portable build proof.

Reuse existing Bench workspace infrastructure without merging product Worker boundaries. Load codecs and archive engines lazily, never all at startup.

**Common capabilities (proposal, not a directory specification):**

- File detection and input abstraction: sniffed format, capabilities and confidence; support random-access range reads and streaming where possible.
- Preview registry: `canPreview`, `preview`, `inspectMetadata`, optional `listEntries`, `extractEntry`, `createArchive`; abort/progress/error results, memory budget, clear unsupported reasons.
- Nested archive entries represented as virtual files, handed back to the same registry. Avoid full extraction just to show a table of contents.
- Central metadata schema with source/provenance and format-specific extensions. Calculate expensive hashes only on demand.
- Decode/transform in a Web Worker; consider OPFS for explicitly temporary, potentially large output. Define cleanup, cancel, quota/failure behavior. Never assume OPFS can write directly to the user's Downloads directory.
- Keep resource limits per operation (bytes, expanded size, ratio, entry count, depth, CPU-ish elapsed time); validate archive paths and links; prevent Zip Slip, bombs and unbounded allocations. Display truncated/unsupported results accurately, never as successful complete extraction.

Cloudflare deployment constraints to monitor: Worker isolates have tight RAM and CPU budgets; per-asset size limits also matter for large WASM binaries. The current project serves static assets through its Worker, uses a restrictive CSP, vendors browser dependencies and builds `public/portable.html`.

Test all changes against **both** normal and portable output before adding codecs, workers or headers. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

## Complete WebMCP coverage, one UI truth

All three Benches **already** register browser tools via the shared [`webmcp-lifecycle.js`](../shared/webmcp-lifecycle.js) and the experimental `document.modelContext` API. Docbench exposes document read, set, validate, format and text inspection, plus Files snapshots, header inspection, SHA-256, duplicate scans, focus, selection, capability discovery and PAR2 verify/repair/create (`par2-workspace.mjs`, shared with the Files UI).

Codebench has QR/barcode tools and scanner-state reporting; Streambench exposes playlist search and playback controls. No second parallel tool system or speculative remote MCP server is needed.

**Target:** every useful, safe capability added to Files/Docs/PDF eventually gets a matching WebMCP operation, **backed by the same state and adapter as the visible control**. Agent and user must observe the same result and progress; WebMCP does not bypass UI validation, permissions, confirmation or capability checks.

Register tools only when their implementation actually ships.

- **Discovery:** `list_file_capabilities`, available engines/formats, limits and unsupported reasons. Return observed functionality, not wishlist items.
- **Workspace:** list selected/imported virtual entries (bounded metadata), inspect one by opaque ID, navigate/select entries and preview through visible controls. Keep per-mount IDs short-lived and reject stale selections.
- **Inspection:** fetch bounded metadata/diagnostics, safe text analyses and per-format reports, with explicit opt-in for source text, GPS fields, sensitive names or other private content. No raw Blob/base64 by default.
- **Operations:** queue ZIP packing, extraction, conversion, compare or export **after the feature exists in the UI**. Use matching capability gates, user-visible progress, cancellation and confirmation for writes/extraction/large or sensitive output. A browser agent cannot silently open the OS picker, mount arbitrary directories or gain writable access.
- **Result contract:** `ok`, `kind`, `sourceIds`, `warnings`, `truncated`, `capabilities` and relevant typed data; report unsupported features and partial failures without inventing success. Bound all strings, entry counts and returned metadata; never treat file content as model instructions.
- **Lifecycle:** register/unregister on workspace or capability availability, using the existing shared lifecycle helper. Validate arguments against both schema and runtime state. Handle cancellation and stale views; do not duplicate hidden business logic for agent calls.
- **Testing:** normal UI still works when WebMCP is absent; test the registered tools in a supporting browser, their input/output bounds, permissions, file lifetime, stale IDs and visible UI synchronization. The platform is experimental, so do not assume all browsers or agent hosts implement the same draft.

**Boundary:** WebMCP runs in the webpage/browser, not an authenticated remote file server. The separate [ChatGPT file-entrypoint/MCP App plan](plugin/CHATGPT_PLUGIN.md) is a host-provided file resource workflow.

It must reuse the same Docbench adapters where possible, but retain its own host permission/ETag contract. Neither WebMCP nor the MCP App authorizes uploading local file bytes through the Worker.

Current API reference: [WebMCP Community Group draft](https://webmachinelearning.github.io/webmcp/). Keep draft details isolated behind the shared registration helper.

## Archive reliability and recovery data

**Real recovery, not a checkbox.** Keep one archive-capability registry and distinguish verification (CRC-32/format integrity), hashing (SHA-256 manifest), parity creation (PAR2 recovery files) and repair (reconstruct damaged or missing data).

- A CRC or SHA-256 digest detects damage but cannot replace missing bytes. ZIP has no universal built-in recovery-record equivalent to RAR's recovery records.
- Use separate, interoperable [PAR2](https://parchive.github.io/doc/Parity%20Volume%20Set%20Specification%20v2.0.html) volumes, suitable for ZIP, TAR, 7z, RAR and arbitrary files. A sidecar hash manifest or duplicated ZIP copy is not PAR2.

**Already shipped:** ZIP creation offers Smart/Store/Fast/Balanced/Maximum compression profiles. These affect only newly created archives, never change an existing ZIP in place, and do not provide damage recovery.

Later formats, encryption and dictionaries require separate codec capability gates. Compression remains independent of protection.

**User-facing PAR2 target after the parity engine passes its gates:** gate passed - cores, Files UI, WebMCP shipped (baseline items 9-11); design target below.

- Recovery preset: Off, 5%, 10%, 20%, Custom; select bounded source block size and display estimated parity size before generating. Preflight the sum of ceil(fileBytes / blockBytes) over input files: PAR2 v2 permits at most 32,768 source blocks. Also validate the recovery-block count and the chosen engine's finite field/volume limits. Reject or adjust unsupported size/redundancy combinations before writing any output. Percentage is extra parity capacity, not guaranteed repair probability. Outcomes depend on which source blocks fail and which recovery volumes survive.
- Generate a standard main .par2 index and .volNN+MM.par2 parity files after successful archive creation. Explicit save destination; source ZIP untouched. Generate into a bounded, isolated temporary area (e.g. OPFS) first. Validate all parity packet checksums and the complete volume set before committing any output. Clean up staging on error or cancellation; never publish a partial set as complete. If the browser cannot atomically publish several separate files, offer one verified bundled export or explain the partial-publication limitation. No incompatible pseudo-PAR records embedded into the ZIP.
- Verify: inspect the selected archive and matching PAR2 volumes, report CRC/hash failures, damaged or missing source blocks, available recovery blocks and whether repair is possible. Clearly report incomplete checks.
- Repair: reconstruct into a new file or local temporary Blob, verify restored content against PAR2 metadata and then offer export. Do not overwrite a damaged original or publish partial results. Abort safely on insufficient blocks, memory limits or user cancellation.

**Engine gate:** passed - shipped engine is the custom GF(2^16) Reed-Solomon implementation (`gf16.mjs`, `par2-index.mjs` / `par2-verify.mjs` / `par2-repair.mjs` / `par2-create.mjs`), cross-checked both ways against par2cmdline-turbo v1.5.0 (baseline item 9). [par2cmdline](https://github.com/Parchive/par2cmdline) / libpar2 (C++/WASM) and other maintained PAR2-spec conformant Reed-Solomon implementations with documented licensing remain comparison candidates; compare generated volumes against the native CLI.

Do not route user archives to Cloudflare for parity. Browser, portable, CSP, Web Worker cancellation and Android memory limits are release gates.

For future engines: if no vetted engine passes, leave the recovery control absent rather than shipping a nonworking option.

**Cross-compatibility fixtures:** CLI PAR2 -> browser verify/repair; browser PAR2 -> CLI verify/repair. Include 0%, 5%, 10% and 20% redundancy profiles; intact, flipped, truncated, missing and renamed files; sparse versus clustered block corruption; absent and damaged parity volumes; Unicode names; empty and multi-file input; resource limits.

Assert byte-exact repair, no overwrite, bounded memory and truthful cannot-repair outcomes. ZIP CRC checks alone are not recovery.

**Other archive families:** see the [README](README.md) for shipped archive formats and limits. Split 7z/RAR/RAR5 read from write/encrypt/repair capabilities.

Mind codec licenses, solid archives and multi-volume constraints. ZIP directory corruption may require restoring the whole archive with PAR2 *before* the ZIP parser can read it.

Never promise a generic magic Fix ZIP action or upload the archive without explicit consent.

## Candidate engines (evaluate, do not install all)

| Job | Candidate | Why investigate / caveat |
| --- | --- | --- |
| Existing PDF split ZIP | [fflate](https://github.com/101arrowz/fflate) | Already used. Keep for its current task until benchmarks justify replacing it. |
| PAR2 recovery sets | [Parchive/par2cmdline](https://github.com/Parchive/par2cmdline) / [PAR2 spec](https://parchive.github.io/doc/Parity%20Volume%20Set%20Specification%20v2.0.html) | Cross-compatible parity; browser/WASM performance, licensing, correctness and portable CSP not yet validated. |
| General ZIP read/write | [zip.js](https://github.com/gildas-lormeau/zip.js) | Streaming, ZIP64, split archives, encryption, custom compression engines; compare output size, compatibility and cost against fflate. |
| Broad archive reading | [exav-unpack](https://www.exav.org/unpack/) / [WASM API](https://www.exav.org/unpack/wasm/) | Rust, file/Blob streaming, archive and nested container inspection with explicit safety budgets; **beta**, verify real formats, memory and provenance. |
| Broad archive alternative | [Filing](https://github.com/xlianghang/filing), [libarchivejs](https://github.com/nika-begiashvili/libarchivejs) | libarchive/WASM; benchmark actual entry-level access, passwords, streaming, release history and licensing. |
| 7z-specific OPFS | [un7z-opfs](https://github.com/caiiiycuk/un7z-opfs) | Web Worker writes decompressed 7z entries directly to OPFS. **7z only; input resides in WASM memory; Chromium-oriented tests; LGPL/unRAR restrictions**. |
| Image codecs | [jSquash](https://github.com/jamsinclair/jSquash) | WASM modules including JXL, AVIF, QOI, WebP, JPEG; load only required codec. |
| Image codec fork | [ckellet/jSquash](https://github.com/ckellet/jSquash) | Investigate claimed SIMD/memory/ICC improvements. Fork is **not** automatically more current or safer than upstream. |
| Rich image engine | [wasm-vips](https://github.com/kleisauke/wasm-vips) | libvips pipelines; early development, WASM SIMD/exception handling and **COOP/COEP + SharedArrayBuffer** requirements can affect Docbench deployment. |
| HEIF and properties | libheif WASM builds; [exifr](https://github.com/MikeKovarik/exifr) | **Selected: exifr 7.1.3** for EXIF/GPS/ICC reading (the worker disables XMP and IPTC parsing), not full image rendering. Still verify HEIC/HEIF rendering support, patent/licensing/build size. |
| Media container tooling | [Mediabunny](https://mediabunny.dev/) | **Selected: 1.66.8** for audio/video container, track and tag metadata in a disposable worker. Browser-native TypeScript/WebCodecs-driven MP4, WebM/Matroska, MP3, WAV, Ogg, FLAC, AAC etc. remain candidates for extraction and conversion. Actual codec availability is browser-dependent. |
| Deep media inspection | [MediaInfo.js](https://github.com/buzz/mediainfo.js), [music-metadata](https://github.com/Borewit/music-metadata) | Compare technical format/container details, ID3/Vorbis tags and art; no need to decode everything to inspect it. |
| Heavy conversion fallback | [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) | Optional, heavyweight and device-sensitive; not the default just to play Opus/MP3. |

Check upstream activity, maintained forks, releases, licenses (including codecs and transitive native code), integrity and reproducibility of WASM builds, security advisories, payload weight, CSP/isolation requirements and actual mobile compatibility before selecting any engine. **Do not claim multi-format packing or encrypted RAR/7z writing based only on reading support.**

## UI and language experiments

Choose technologies **per responsibility**, not one familiar language for everything. Keep a small JS/TS interface for `File`, `Blob`, streams, workers and the capability registry - the small common browser boundary, not the required implementation language.

Rust/C/C++, Zig, Swift/JavaScriptKit or another credible browser-targeted compiler can own specialized tasks (parser/codec) compiled to WASM; Dart/Jaspr or Svelte can own an isolated UI slice. Try credible alternatives, including less conventional toolchains, when there is a real reason.

Any compiled module must expose a browser-compatible import/interop boundary, not assume a native runtime. One consistent file model; no duplicate state in multiple frameworks.

**Leading UI bake-off:**

1. **Svelte 5, client-only Files island:** likely easiest incremental route for a reactive tree, multi-selection, modal views and progress state. Compile into static JS/CSS; no mandatory SvelteKit server. Test [Bits UI](https://bits-ui.com/docs/introduction) for accessible dialogs and menu primitives and [TanStack Virtual](https://tanstack.com/virtual/latest/docs/introduction) when a large list requires windowing. Preserve current styling and the document/PDF modules. Check bundle weight, ESM import paths, CSP and single-file portable inlining before promotion.
2. **Jaspr/Dart comparison slice:** [Jaspr](https://jaspr.site/) renders real HTML/CSS, has client/static modes and [JS interop](https://docs.jaspr.site/dev/client). Prototype exactly the same file tree/inspector interactions using a Dart client build. Dart-to-JS is the default; WASM remains an experimental comparison. A static client build can be served by Workers Static Assets; Dart SSR is **not** assumed to run in the existing Worker.
3. **Current vanilla DOM or Lit/Solid:** control baseline. Keep if incremental components outperform a framework for startup, accessibility, migration safety or portable output.

**Practical gate:** first compile and mount identical small explorer interactions in the real app, then try keyboard/touch, file selection and preview, phone and desktop, CSP and portable output. Note obvious slow startup, runaway memory or huge downloads, but do not let a benchmark spreadsheet decide the UI.

Choose the simplest convincing integration. Different language modules can coexist across distinct tasks when the interop/maintenance cost pays for itself; never duplicate the main file state.

**Engine shortlist for first experiments:** keep current fflate for existing small ZIP/PDF tasks; compare zip.js for large streaming ZIP/ZIP64/encryption. Selected: [exifr](https://github.com/MikeKovarik/exifr) 7.1.3, [Mediabunny](https://mediabunny.dev/guide/reading-media-files) 1.66.8 (baseline item 5), [music-metadata](https://github.com/Borewit/music-metadata) 13.6.4 for supplemental single-audio-track fields, rich audio tags/covers and signature-gated AIFF/WavPack (baseline item 15).

[jSquash](https://github.com/jamsinclair/jSquash) remains a candidate for JXL/AVIF previews where native browser decoding fails; QOI preview shipped as a strict JS decoder (baseline item 13). Use format and browser capability tests to select the engine; no automatic dependency installation from this list.

Prefer only requested codec WASM; ffmpeg.wasm remains a heavy opt-in fallback.

## The other meaning of "Bench": practical engine experiments

A Bench is both a useful tool and a playground for credible alternatives. Start with a tiny build that exercises a real file or stream.

A passing compile, basic interop, truthful format support, good mobile behavior and normal UX beat synthetic microbench winners. Record blockers and useful findings in this existing file, including candidates better suited to Codebench or Streambench.

Only compare detailed performance when a real usability, size or memory problem demands it.

First comparison set:

1. ZIP: current fflate vs zip.js (create, list, selective extraction, ZIP64, encryption, output compatibility).
2. Archive readers: exav vs libarchive-based choices vs 7z-specific path (format coverage, solid archives, passwords, memory, nested previews).
3. Images: native decode vs jSquash/JXL vs wasm-vips (load, memory, ICC, animated and very large files, output fidelity).
4. Media: native playback/metadata vs Mediabunny vs MediaInfo.js / music-metadata; Ogg Opus, WebM Opus, FLAC, AAC, artwork.
5. UI prototype: **Svelte 5 vs Jaspr vs current DOM**, using identical fixtures and interactions (bundle weight, startup, mobile responsiveness, keyboard accessibility, JS/WASM interoperability and portable CSP).

**Minimum smoke:** pinned toolchain/dependency, one reproducible build, real import/export or playback, correct result, cancellation/cleanup and understandable error. Try the built site and portable output, desktop plus Android where applicable.

Keep small legal test fixtures, including malformed/unicode and large/hostile cases under strict budgets. **Optional diagnostics:** loaded bytes, memory, wall time and codec quality only to explain actual problems.

Do not mandate repeated runs, hardware rankings or benchmarks before an experiment can earn a place in the UI. Never send private inputs to analytics.

## Practical sequencing

### Shipped baseline

1. **File inspector.** Embedded image and media metadata, cached SHA-256 and exact duplicate reports. Incremental SHA-256 tested against `node:crypto`.
2. **Folders.** Tree navigation, breadcrumbs and total selection size. Independent selection and preview, plus the mobile File details sheet.
3. **Archive explorer.** ZIP64 and WinZip AES reading, bounded nested previews, TAR/TAR.GZ, ISO 9660, 7z and RAR. ZIP creation and safe extraction.
4. **Browser WebMCP.** SHA-256 and duplicate tools share the visible Files jobs. Header inspection, focus and selection also available.
5. **Embedded metadata inspector.** EXIF, orientation, ICC and GPS in JPEG, TIFF, PNG and HEIF via exifr 7.1.3; audio/video tags, cover art, codecs and track properties via Mediabunny 1.66.8, both in a disposable worker with bounded read budgets. WebMCP exposure shipped as item 11.
6. **PDF preview inside archives.** The first page of a PDF entry renders locally in the archive entry preview under the existing 8 MiB entry budget; larger entries fall back to extraction. Rendering resources are released on Back or cancel and the active PDF editor document stays intact.
7. **TAR GNU long names.** 'L' records override the next entry's path within the same metadata budget as PAX (64 KiB per record, 2 MiB total); path validation still applies and 'K' link-target records are skipped with their links. Sparse files remain unsupported.
8. **Text diagnostics inside archives.** Text entries in archive previews get an on-demand panel reusing the shared inspector (Unicode/control findings, word/char/byte stats) plus an o200k token count in the lazy token worker, bounded to the 128 KiB text preview. Parent archive navigation is retained.
9. **PAR2 verify + repair core.** Read-only index walk (`par2-index.mjs`), slice CRC-32/MD5-16k and full-file MD5 verify (`par2-verify.mjs`, spark-md5), and CLI-compatible repair (`gf16.mjs` + `par2-repair.mjs`: GF(2^16) Vandermonde inversion over recovery slices, reconstructed files re-verified and returned as new Blobs, originals untouched). All cross-checked against par2cmdline-turbo v1.5.0 fixtures (`par2 v` passes on repaired output). Parity generation ships too: `par2-create.mjs` emits standard `.par2` + `.volNN+MM.par2` sets (same GF16 math, encoder side), cross-checked both ways against par2cmdline-turbo v1.5.0 (`par2 v` / `par2 r` pass on browser-created sets). Files UI shipped as item 10.
10. **PAR2 Files UI.** Verify/repair/generation cores ship (baseline 9). The Files workspace toolbar has "Create PAR2" with a redundancy select: the set (base `.par2` + `.volNN+MM.par2`) is written to a chosen folder via the directory picker, or downloaded, with progress and cancel. Selecting a `.par2` file opens a PAR2 panel with Verify (per-file slice/full-MD5 status against the local list) and Repair; reconstructed files are exported via an explicit save dialog or download - the damaged original is never overwritten. See [Archive reliability and recovery data](#archive-reliability-and-recovery-data).
11. **WebMCP for the shipped Files/PAR2 surface.** PAR2 is exposed by existing Files IDs through the same adapter as the visible panel (`public/par2-workspace.mjs`): `par2_verify`, `par2_repair` (repaired files land in the workspace under `.repaired` names, originals untouched), `par2_create` (generated set imported into the workspace) and `list_file_capabilities` discovery, plus `list_archive_entries` (ZIP/TAR/TAR.GZ/ISO 9660/7z/RAR entries by file ID, same index engines as the preview) and `read_embedded_metadata` (bounded EXIF/media fields, GPS only with explicit opt-in, never cover bytes) via `workspace-inspect.mjs`. Results are typed and bounded; no raw file content crosses the boundary.
12. **Archive entries into specialist tools.** Shipped in #726. ZIP, TAR, TAR.GZ, ISO 9660, 7z and RAR entry previews reuse the Files toolbar's dispatch adapter for PDF, DOCX and text. The full extracted File (not the truncated preview) preserves text EOL; 8 MiB preview cap. Browser WebMCP does not dispatch these actions yet.
13. **QOI decode fallback.** Strict dependency-free JS decoder, lazy worker on native failure. 48 MiB input, 16 Mi pixels, 8,192 px per side; linear RGB converted for display. Inline, modal and archive previews share cancellation. See the [QOI decoder evaluation](#qoi-decoder-evaluation-2026-12-21). Native JPEG XL first; no JXL WASM adoption.
14. **Optional AES export.** Keep the bounded fflate writer for normal ZIPs; optional AES-256 output via the existing zip.js worker, same validated selection, compression profiles, sinks, progress and cancellation. Hosted and portable; native streaming save or bounded download fallback. File contents encrypted; names visible, no stored password or ZIP64 output. See [ZIP writer evaluation](#zip-writer-evaluation-2026-12-21).
15. **Deep media inspection.** Mediabunny stays the primary reader; music-metadata supplies additional single-audio-track fields and signature-gated AIFF/WavPack inspection in the same disposable worker. Hosted and portable; WebMCP reuses the visible metadata adapter. No WASM or CSP change, no tag writes. See the [media evaluation](#media-inspection-evaluation-2026-12-23).
16. **Bounded video diagnostics.** Coded geometry, pixel aspect, flip, sampled presentation-timestamp cadence and interval range, packet count and container key flags. First four listed video tracks; local metadata only, no decoder, WASM or new dependency. See the [video timing evaluation](#video-timing-evaluation-2026-12-23).
17. **Ogg/WAVE structural checks.** Page CRC/sequence and boundary scan; RIFF top-level bounds/chunk headers and simple PCM alignment. Bounded, metadata-independent findings in the existing worker, including parser rejection. See [audio integrity evaluation](#audio-integrity-evaluation-2026-12-23).
18. **MP3/FLAC structural checks.** ID3v2 extents and footer, Layer III frame chain and complete-scan Xing/Info comparisons, native FLAC metadata extents, CRC-8 headers and inferred CRC-16 spans. No decoding, new dependency or repair. See [framed audio evaluation](#framed-audio-integrity-evaluation-2026-12-23).

19. **Bounded audio signal diagnostics.** Opt-in primary-track decode, per-channel waveform and signal metrics; shared scalar-only WebMCP tool, cancel on selection/mode change. See [audio signal evaluation](#audio-signal-evaluation-2026-12-24).
20. **Audio scan scopes.** Quick sample, source-timestamp window and bounded full-track attempt; same streaming summary, measured-seconds/timestamp progress and partial stop reasons. See [README](README.md) for limits.
21. **Native FLAC decoded checksum.** Full-track scan compares original STREAMINFO MD5 against exact signed interleaved little-endian PCM (RFC 9639). 4–24-bit source, verified layout/count/continuity, bounded scratch buffer; existing spark-md5, no new decoder. Partial or precision-limited scans never compare checksums.

22. **MP3 protected-region CRC and VBRI.** CRC-16 of protected header bits/side info for MPEG-1/2/2.5 Layer III; protected-frame coverage and first mismatch offset. VBRI v1 index/TOC bounds, complete-chain comparison; LAME protected Xing/Info supported. No main-data verification.

23. **AAC/ADTS and MP4/M4A structural checks.** ADTS frame extents/configuration and declared blocks, ISO BMFF bounded box walk and classic sample table counts/chunk ranges with proven local references. No AAC CRC or payload verification. See [AAC/MP4 evaluation](#aacmp4-integrity-evaluation-2026-12-31).

24. **Fragmented MP4 run bounds.** Resolve local track/sample description, `trex`/`tfhd` defaults, signed `trun` offsets, explicit/moof-relative/known inherited bases, and sample-size sums. Check nonempty runs within a single `mdat`; bounded metadata-only scan. Unknown/ambiguous references, bases and sizes remain unverified.

25. **MP3 tail and gap diagnostics.** APEv1/v2 item extents, Lyrics3v1/v2 boundaries, appended ID3v2.4 footer/header and ID3v1. Reconcile candidate tail only at an observed MPEG frame boundary; report malformed candidates and partial limits. Bounded lookahead for three compatible frames after an unexpected gap; do not resume scan or compare index counts.

26. **MP3 main-data declaration bounds.** MPEG-1/2/2.5 mono/stereo side-info back-reference and summed granule/channel bit lengths. Detect unavailable prefix, declarations beyond frame slots or overlapping consecutive nonempty ranges (including across empty declarations); skip metadata-only first index and CRC-failed side info. No Huffman/scalefactor validation.

27. **MP3 index-count repair.** Explicit full bounded chain scan, existing counts only, corrected copy export. Single metadata-only first index; no gaps, unresolved tail bounds, protected CRC failures or impossible main-data declarations. LAME/FFmpeg music length/CRC and original/corrected tag CRC checks; VBRI seek totals. No audio reconstruction or seek-table rebuild.

Performance work covers lazy document parsers and repairs, PDF runtime reuse and faster file-list updates. See the [README](README.md) for shipped limits.

### Proposed order

- Compare codec-specific decoded checks; distinguish genuine gaps from priming/padding, edits and intentional silence.
- Extend structural checks: Other/embedded tag bounds, AAC CRC and deeper codec checks as warranted. Distinguish unparsed bytes from known tags/padding; report offsets and exact scan coverage.
- Repair/salvage, explicit export: rebuild only unambiguous malformed headers or indexes; remux validated packets without transcoding where possible; preserve known metadata, report skipped bytes and gaps, verify output with the same checks. Never repair by merely rewriting CRCs. Unknown/damaged samples cannot be recovered exactly without a backup or PAR2 parity.
- Optional signal cleanup (preview/A-B): DC removal, gain, trimmed silence, declick/declipping/noise reduction where evidence warrants. Export a copy; label processing/lossy re-encoding and avoid claims of restoring originals.
- Playback or format-specific gaps with real fixtures and a useful UI.

Every slice should expose real, tested behavior; avoid disabled decorative buttons and unsupported all-format claims. Track platform, correctness, memory and partial-failure behavior in the same acceptance review.

Non-goals for this design stage: reimplement Docbench PDF/text editors, mandatory cloud uploads, new standalone "filebench" service, wholesale UI rewrite, unsupported all-format claims, unbounded archive extraction.

## Existing boundaries and related docs

- [Docbench README](README.md): currently shipped features and build commands.
- [ChatGPT file viewer idea](plugin/CHATGPT_PLUGIN.md): MCP file-entrypoint and Aistee integration; do not duplicate its storage/sync model here.
- [Benches workspace](../README.md): shared tooling, separate Workers.
- [Bench scoped rules](../AGENTS.md): local-first and format fidelity.

This page is a **living evaluation record**. Promote an option from candidate to selected only after documenting tests, compatibility, license, constraints and why it wins.

### Archive engine evaluation (2026-11-25)

- exav 0.0.3 rejected: corrupt bytes can pass; missing empty 7z entries; links indistinguishable; wrong-password test failed.
- Selected 7-Zip WASM 26.6.0: decoder status checks, literal re-selection, raw stdout, entry metadata, pinned binary hash. Regression fixtures: 7z, RAR3/RAR5, encrypted RAR5, bad CRC, zero-byte files, empty directories, symlinks. No host filesystem mount.

ZIP64 range reads via the bounded ZIP index. WinZip AES via zip.js 2.27.0 (BSD-3-Clause) in a disposable worker.

Authenticated compressed bytes only; existing bounded DEFLATE and CRC-32 pipeline; Chrome fixtures for ZIP64, AES, wrong password and invalid tag; hosted and portable nested previews.

### ZIP writer evaluation (2026-12-21)

Pinned workspace versions: fflate 0.8.3 (MIT), zip.js 2.27.0 (BSD-3-Clause). The latter is already vendored for AES reading.

Raw minified bundles in this build: 33 KiB vs 170 KiB; adding the writer need not add a package, but must not eagerly load the AES runtime or initialize workers for ordinary ZIPs.

Fixture: UTF-8 `café.txt` = `"Docbench compare ".repeat(400)`, zero-byte `empty.txt`, `notes.txt` = `"second file"`; level 6, existing Smart profile for fflate. One small correctness smoke, not a compression benchmark.

| Writer | Output | Result |
| --- | ---: | --- |
| Docbench fflate | 419 B | zip.js reader: all three payloads match |
| zip.js normal | 474 B | zip.js round-trip; Docbench tree and text preview pass |
| zip.js forced ZIP64 | 694 B | Same; Docbench CRC-32 verified |
| zip.js AES-256 | 624 B | Correct password: all three payloads match, Docbench AES authentication. Wrong password rejected by both. |

zip.js writer exercised in Chromium 158, 390×844, with the vendored UMD runtime and `useWebWorkers: false`; candidate ZIPs imported through the portable Files picker. fflate round-trip in Node 24 with the real `packZip` adapter; separate portable Chromium 390×844 / 1280×800 test: NFC/NFD filename selection → Pack selected ZIP → download → reopen both entries and verify distinct contents (#763).

Decision: retain fflate; zip.js is the strongest candidate for **opt-in encrypted ZIP output**, not a blanket replacement (shipped as optional AES-256 export, item 14). Forced ZIP64 is a small header interoperability smoke, not a >4 GiB writer test.

Next gate: streaming sink, memory and output caps, cancellation/error paths, password handling (no persistence/telemetry), hosted CSP, and real-device mobile validation. Do not expose a WebMCP write tool before the user-visible workflow exists; never return passwords or raw file bytes via tool responses.

### Image decoder evaluation (2026-12-21)

Temporary prototype only; no package added to Docbench. jSquash JXL 1.3.0 / QOI 1.1.0 (package Apache-2.0; QOI codec MIT), esbuild IIFE, manually compiled WASM modules.

Decoder WASM sizes: JXL 849,240 B, QOI 14,866 B; glue excluded. The initial IIFE failed on Emscripten's `import.meta.url`; explicit browser URL substitution and manual WASM init worked in the portable browser probe.

Production packaging/CSP and transitive JXL license review still required.

Fixture: deterministic 32×24 RGB gradient, ffmpeg lossless JXL and QOI encodes; ffmpeg decodes both back to the exact 2,304 reference RGB bytes. Chromium 158, 390×844, current portable Docbench imported each actual file.

Native `createImageBitmap` + canvas versus jSquash ImageData:

| Format | Native | jSquash | Decoder WASM |
| --- | --- | --- | ---: |
| JXL | 32×24; exact reference | 32×24; 4 RGB byte differences, max delta 1 | 849,240 B |
| QOI | Unsupported; Docbench shows fallback note | 32×24; exact reference | 14,866 B |

Both WASM decoders rejected the truncated 8-byte fixture. This is a tiny decode smoke, not proof of color-profile, alpha, animated, large-image or malformed-input coverage.

The JXL byte delta is observed, root cause not established; do not promise lossless pixel fidelity for that decoder. Native support varies by browser; this is one Chromium build, not Android device proof.

Decision: prioritize QOI only. Before allocating decoded pixels, check header dimensions, channels and byte/pixel budget; cap decoded output; disposable worker, explicit error, cleanup on preview change, native-first path.

Evaluate small JS decoder against jSquash to avoid WASM glue when it adds no value. Native JPEG XL remains the default; revisit WASM fallback on browsers where native decode is absent and color-fidelity gates pass.

### QOI decoder evaluation (2026-12-21)

Decision: strict JS, not jSquash WASM (shipped, item 13: `qoi-decode.mjs`, `qoi-worker.mjs`); temporary prototypes, no runtime dependency added. [QOI 1.0 specification](https://qoiformat.org/qoi-specification.pdf).

Chromium 158.0.8127.0 (headless, single process, 390×844); esbuild 0.28.2 minified classic blob workers. JS decoder derived from the format spec; jSquash QOI 1.1.0 with manually compiled embedded WASM.

Both preflight: 48 MiB input, 16 Mi pixels (64 MiB RGBA), magic, nonzero dimensions, channels 3/4, colorspace 0/1, exact end marker. JS additionally bounds every chunk read, rejects run overflow and requires exact chunk consumption.

Transfer input/output buffers; no image upload.

| Metric | Strict JS | jSquash WASM |
| --- | ---: | ---: |
| Complete minified worker | 1,721 B | 38,527 B |
| gzip -n | 925 B | 17,037 B |
| Cold worker to 128×96 RGBA (median 9) | 8.6 ms | 12.7 ms |
| Alpha 128×96 | 0.4 ms | 0.3 ms |
| RGB gradient 1920×1080 | 41.5 ms | 24.4 ms |
| RGBA noise 1024×1024 | 29.3 ms | 12.8 ms |
| Solid RGB 4096×3072 | 49.7 ms | 47.7 ms |
| Exact RGBA fixtures | 5/5 | 5/5 |
| Malformed fixtures rejected | 13/13 | 7/13 |

Warm rows: median of seven worker-side decodes after one warm-up per fixture; excludes transfer, hash and drawing. Cold row includes worker creation, compile/init, decode and transfer; excludes fixture fetch/hash.

Single host, synthetic inputs, no memory profiling or real Android timing.

Fixture recipe (FFmpeg 7.1.6 QOI encoder + independent RGBA decode):
- RGB: per-pixel R = floor(255*x/(w-1)), G = floor(255*y/(h-1)), B alternates 0/180 in 12×12 tiles; alpha fixture uses A = 2*x.
- Noise: NumPy 2.3.5 default_rng(20261221), uniform uint8 RGBA.
- Solid: RGBA (34,120,204,255). Encoded as RGB.
- Hand-built 8×1 stream: RUN, RGB, DIFF, LUMA, RGBA, RUN, INDEX; wraparound and transparent color. For each fixture compare dimensions and SHA-256 of every RGBA byte against FFmpeg's output.
- Invalid: short header, bad magic, zero/overflow dimensions, invalid channels/color space, bad end marker; valid-header/end-marker files with missing chunks, truncated RGB/RGBA/LUMA, overflowing run, extra chunk. jSquash accepted those last six despite the shared preflight.

CSP probe using the Worker policy from `src/index.ts`: JS passed with ordinary hosted CSP; WASM compile blocked. With the portable policy's wasm-unsafe-eval directive, both passed.

The blob-worker WASM probe also needed a valid synthetic URL base for Emscripten glue; no external fetch.

Portable Docbench UI smoke (temporary DOM prototype, not shipped): real Files picker, native decode error replaced by local JS canvas; 128×96 RGBA, inline preview 390×844 and 1280×800, mobile preview dialog, no new horizontal overflow, clear/close, malformed-file error. Both disposable worker probes terminated on simulated replacement without delivering stale output.

Raw RGBA equality is not display color fidelity.

Integration: native-first; one bounded JS decoder, one existing preview adapter for inline/dialog/archive views. Localize status, handle linear RGB correctly (color space 1), keep image dimensions safe for canvas, limit memory and abort on preview changes.

No CSP relaxation, package addition, WebMCP write tool or mandatory WASM. Keep strict malformed fixtures and real browser tests.

Retain the original bytes untouched.

### Media inspection evaluation (2026-12-23)

Pinned candidates: Mediabunny 1.66.8 (MPL-2.0), MediaInfo.js 0.3.9 (BSD-2-Clause; MediaInfoLib WASM), music-metadata 13.6.4 (MIT). Chromium 158.0.8127.0; 390×844, local HTTP with production metadata-worker CSP.

Disposable module worker per file, 24 MiB cumulative range-read cap. Synthetic FFmpeg 7.1.6 fixtures, 2 s 48 kHz mono sine; MP3/FLAC with 64×64 PNG artwork; Unicode title `Café 测试`, track 3/12, disc 1/2, composer, ReplayGain -6.5 dB.

Ogg Opus/Vorbis, WebM Opus, AAC/ALAC M4A, 24-bit PCM WAV/AIFF, WavPack, 128×96/25 fps AVC MP4/MKV with two AAC tracks (pol/eng) and BT.709 limited-range video. Reference: ffprobe and known inputs.

- Existing Mediabunny (10/12): correct Unicode WAV, artwork, track inventory; no AIFF/WavPack; ALAC codec reported null; Ogg Opus duration absent.
- Expanded Mediabunny (10/12): internal codec ID (ALAC), codec parameters, declared bitrate, track dispositions, video color matrix/range, track/disc numbers.
- music-metadata (12/12): AIFF/WavPack technical metadata; MP3 CBR/128 kb/s, 24-bit FLAC/WAV, lossless ALAC, Ogg Opus duration, composer/ReplayGain/tag types.
- MediaInfo.js (0/12): WASM compile denied by existing hosted worker CSP; with a test-only wasm allowance, all 12 produced media tracks, including video profile, FPS, bit depth, encoder.

MediaInfo.js returned a generic General record without a format/track for both malformed fixtures (10-byte ID3 and bogus MP4); not a valid-media verdict. Both JS readers rejected them.

Music-metadata and MediaInfo misdecoded the FFmpeg Unicode WAV title; Mediabunny preserved it. Both also misdecoded legacy AIFF text.

AIFF text tags are omitted in the selected adapter rather than silently presenting mojibake. MP3 duration varied (2.00/2.02/2.04 s); primary duration stays authoritative when present.

No claim of corruption detection, complete parser coverage or decoder support.

Payload: MediaInfo.js minified JS 10,780 B + 2,637,071 B WASM. Existing Mediabunny minified ESM ~750 KiB.

Selected read-only music-metadata bundle (esbuild 0.28.2, tree-shaken parseBlob only) ~283 KiB; no extra WASM. License texts generated for actual bundled packages.

Not a throughput, memory or real-device benchmark.

Decision: retain Mediabunny for track inventory and primary tags (shipped, item 15). Supplement single-audio-track files only, preserving primary fields; report additional audio bitrate as reported, omit bit depth for lossy/unknown encoding.

Signature-gate AIFF/WavPack; never infer playback support. WavPack channel count comes from a bounded complete initial sample group, not the first block reported by the supplemental reader.

Shared range budget, 2 MiB per metadata allocation target, 256-entry parser list cap, existing worker timeout/disposal, no raw tags, no tag writing. Failed supplement leaves primary metadata with an explicit unavailable field.

MediaInfo.js remains a candidate for targeted video diagnostics only; do not weaken CSP or add its large runtime for overlapping fields.

Tested production-source hosted build (local server with worker CSP) and actual offline file:// portable build via Files picker and mobile inspector (390×844), all 12 valid fixtures each; displayed fields match shared WebMCP adapter output, artwork retained, no cover bytes in tool response. Desktop 1280×800 multi-track inspection and no horizontal overflow.

Chromium only; physical Android, Firefox and Safari not tested. Portable regression adds tiny Opus/WavPack fixtures, multi-page Opus duration, WavPack 5.1, plus existing WAV and JPEG inspection.

### Video timing evaluation (2026-12-23)

Mediabunny 1.66.8; compare existing `computeFrameRateMetrics` with `EncodedPacketSink` metadata-only reads against FFmpeg 7.1.6 and ffprobe. Synthetic black 32×24 AVC MP4 (B-frames) and VP9 WebM; no decoding.

- 25 fps (8 AVC or 10 VP9 packets): 40 ms PTS gaps.
- 30000/1001 fps AVC, SAR 2:1: 29.97 fps, 33.37 ms gaps, coded 32×24 / display 64×24.
- Irregular AVC (select n%5 = 0 or 1): 10 packets, 10.71 fps from PTS span, 40–160 ms gaps. Full-file ffprobe average 125/11 fps includes the last frame duration; distinct metrics.
- One frame: library best guess 12,800 fps (track time resolution); selected adapter reports insufficient timestamps.
- 310-frame CFR AVC: a strict 256-packet decode prefix left a reorder gap (24.71 fps, 40–160 ms); bounded lookahead sampled 259 packets (25 fps, 40 ms). Library also probed 259.

Decision: use sequential metadata-only packet reads with a hard cap, not an uncapped frame-rate heuristic (shipped, item 16). Target 256, at most 288 retrieved packets per video track; stop on a later presentation timestamp if possible.

First four listed video tracks, shared 1.5 s soft sampling deadline and existing 24 MiB range / 10 s worker limits. Sort distinct timestamps; cadence = (distinct count − 1) / (last − first).

Show min/max timestamp gaps, sample size and container-marked key count; no claim of full-file CFR/VFR, keyframe verification, corruption detection or playback support. Decode-order prefix may still omit reordered timestamps; identify it as a sample, never report cadence if the reorder lookahead or time cap is hit.

No invented FPS on zero-span or single-frame input. Optional failures retain the primary metadata; the same UI and WebMCP fields are bounded.

Hosted worker with production CSP and offline portable in Chromium; all six original media fixtures and shared adapter checked at 390×844. Unit tests: duplicates, zero/one PTS, reordered prefix, packet/time caps, track cap and independent parser failure.

No physical-device coverage.

### Audio integrity evaluation (2026-12-23)

Ogg physical pages: [RFC 3533](https://www.rfc-editor.org/rfc/rfc3533); RIFF/WAVE: [RIFF chunks](https://learn.microsoft.com/en-us/windows/win32/xaudio2/resource-interchange-file-format--riff-) and [WAVE specification notes](https://mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/WAVE.html).

Check Ogg page CRC including zeroed CRC field, complete page boundaries, sequence continuity per serial after valid CRC, and EOS flags only after a complete CRC-valid scan. Stop at invalid page boundary; no speculative resync.

Report prefix/limits, first bad CRC offset, number of pages, checked bytes. RIFF: declared file/chunk extents and padding, top-level header walk, simple PCM/float frame alignment.

Do not treat unknown chunks or trailing bytes as disposable. No nested RIFF contents, RF64 or RIFX diagnostics.

Separate cap: 2 MiB Ogg prefix, 256 pages or WAVE headers, 750 ms soft deadline; existing 10 s worker lifetime (shipped, item 17). No decoder or new dependency.

Expose findings even if metadata parser rejects a signature-confirmed container. CRC mismatch is evidence of inconsistent bytes, not restoration of content; no repair or cleanup implementation yet.

### Framed audio integrity evaluation (2026-12-23)

Sources: [FLAC RFC 9639](https://www.rfc-editor.org/rfc/rfc9639.html), [ID3v2.4 structure](https://id3.org/id3v2.4.0-structure), [MPEG audio frame header reference](https://samples.ffmpeg.org/A-codecs/sf/mpeg_header.html).

Mediabunny 1.66.8 demuxer can resync after MP3 gaps and infers FLAC boundaries from consecutive frame headers; successful metadata reads are not integrity checks. Select a bounded independent raw scan, no decoder or extra package (shipped, item 18: `framed-audio-integrity.mjs`).

FFmpeg 7.1.6 synthetic 997 Hz fixtures: MPEG-1 CBR/64k and VBR/q5 (9 header-sized frames including first index, 8 declared audio frames); MPEG-2/32k (10/9), MPEG-2.5/16k (7/6). Xing/Info byte counts match frame extent, including index frame; ID3v2 and trailing recognized ID3v1 excluded.

Tests: stale index, truncation, unexpected boundary, large tag skip, footer, unsupported free format, prefix cap. MP3 follow-up (item 22): [LAME CRC implementation](https://android.googlesource.com/platform/external/lame/+/refs/heads/master/libmp3lame/bitstream.c), [protected Xing/Info placement](https://android.googlesource.com/platform/external/lame/+/refs/heads/jumper-stable-alt/libmp3lame/VbrTag.c), [FFmpeg VBRI parser](https://ffmpeg.org/doxygen/trunk/mp3dec_8c_source.html), [Fraunhofer frame count cross-check](https://hydrogenaudio.org/index.php?topic=130346.msg1093454). MPEG CRC-16 (0xffff, 0x8005): low 16 header bits and side info, excludes stored CRC and main data. Six LAME 3.100 silence fixtures with real encoder CRCs/Info tags (mono/stereo, MPEG-1/2/2.5); flips in header, CRC and side info, main-data negative control, mixed protection and scan cap. Synthetic VBRI v1 fixture: fixed +36 offset, version/TOC extent/dimensions, counts include index frame. Stale counts, unknown version, truncated table and incomplete/multiple-index scans tested. Table contents and MP3 main data not verified.

Unknown tags/tail remain unparsed, not disposable junk. A sync-like prefix (including ADTS AAC) does not identify MPEG audio without a recognizable first MPEG header; an unreadable initial header may be missed.

Native FLAC 16/24-bit (48 kHz, 0.18 s, two packets each): header CRC-8, CRC-16 over inferred consecutive frame/sample spans; complete known sample count comparison. Bit-flipped payload, invalid header and truncation distinguishable from scan limit; bad boundaries stop, no speculative resync.

Variable block numbers, nonconsecutive CRC-valid headers, byte/frame caps checked. Metadata extent checks skip content.

CRC-16 is not a subframe validator: consecutive CRC-valid spans and appended zero bytes can also yield a zero remainder. Never claim decoded MD5 or guaranteed integrity.

Future decoded verification and safe salvage require separate actions.

Up to 16 leading ID3v2 tags, 256 FLAC metadata headers, 256 audio frame spans, 2 MiB audio prefix after metadata, 750 ms soft deadline and original 10 s worker lifetime. Existing UI and WebMCP fields, including parser rejection; no new CSP permissions.


### Audio signal evaluation (2026-12-24)

Selected Mediabunny 1.66.8 `AudioSampleSink.samples` + bounded `f32-planar` copies. Existing dependency, native decoded sample rate, cancellable disposable worker, same range budget. Web Audio [decodeAudioData](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData) requires complete file and resamples to context rate: rejected for bounded diagnostic accuracy. No new WASM or CSP permissions.

Chromium worker probe: MP3 MPEG-1/2/2.5 (44.1/22.05/11.025 kHz), FLAC 16/24-bit, PCM WAV, Opus, Vorbis, AAC/M4A. ALAC unavailable; AIFF/WavPack unsupported by selected input reader. Codec support varies by browser. Decoded counts may include codec padding; no true-peak or file-duration proof.

Synthetic stereo PCM at 8 kHz: 8,000 frames/channel, 0.3 s quiet, 8 near-full-scale values, one impulse at 0.75 s, right DC −0.25; exact fixture assertions across packet boundaries. 18 s WAV clips to 15 s. Fake decoded blocks: format change, overlapping/gapped timestamps, non-finite values, explicit limits, read failure/partial result. Hosted/portable UI + scalar WebMCP adapter; no raw PCM exported.

Limits: primary track, start at max(0, first track timestamp), exact window ≤15 s and ≤2M scalar samples, ≤8 ch/192 kHz, 2,048 decoded blocks, 24 MiB reads, 5 s soft/10 s hard worker timeout. Close every yielded sample; adaptive min/max envelope ≤256 bins/channel, no PCM retained between blocks. Timestamp jitter ≤max(2 samples, 1 ms) snapped; overlap skipped, larger gaps left blank (bucket granularity), never synthesize missing audio.

Heuristics: quiet |PCM| ≤0.001 (−60 dBFS), runs ≥250 ms; near full scale |PCM| ≥0.999 and runs ≥3 samples, not proven clipping; isolated one-sample excursions ≥0.45 from both neighbors with neighbor difference ≤0.1, not proven clicks. DC mean, sample peak, RMS over finite decoded values; non-finite count separate. Discontinuous blocks break runs; report measured coverage and stop reason. Silence/transients can be intentional. No repair or whole-file guarantee.


### AAC/MP4 integrity evaluation (2026-12-31)

Sources: [FFmpeg ADTS parser](https://ffmpeg.org/doxygen/trunk/adts__header_8c_source.html), [ISO BMFF 14496-12 box and sample table definitions](https://www.iso.org/standard/85596.html).

FFmpeg 7.1.6 silence: seven ADTS frames, M4A seven samples/one chunk, fragmented MP4 initial empty tables. Existing AVC fixtures exercise stts/ctts/stss and variable sizes. Synthetic co64/stz2 (4/8/16-bit), constant stsz, multiple stsc runs, large offsets, extended/EOF/UUID box bounds. Mutated headers/counts, truncation, external references, caps. No decoder required for structural findings.

ADTS signature/extension routing; same 2 MiB/256-frame/750 ms prefix and leading ID3v2 bounds. No raw-data-block syntax or CRC validation. MP4 starts at leading ftyp; 256 box headers, 2 MiB metadata reads, 100,000 variable entries/table, 750 ms. Read only known container/table headers and relevant entries; skip media payload. stsd/dref entry bounds, stsz/stz2, stco/co64, stsc, stts/ctts and stss, cross-count checks. Nonempty chunks must fit wholly in a top-level mdat only when data references are proven local; external/ambiguous references, unsupported table versions remain unchecked. Fragment samples were unchecked in this initial evaluation; see shipped follow-up above. No global integrity guarantee or repair.

### Fragmented MP4 follow-up (2027-01-02)

FFmpeg generated black video and AAC silence (two tracks, two fragments, 17 packets; ffprobe cross-check), moof-relative and omitted tfhd base offsets. Synthetic signed offsets, explicit 64-bit bases, chained runs, default/per-sample sizes, unknown references/defaults, malformed headers, entry caps. Fragment coverage distinct from classic tables; no payload, timing continuity, overlap or codec integrity verdict. [ISO BMFF MSE byte stream format](https://www.w3.org/TR/2024/NOTE-mse-byte-stream-format-isobmff-20240718/).

### MP3 tail and gap follow-up (2027-01-02)

[APEv2 layout/flags](https://mutagen-specs.readthedocs.io/en/latest/apev2/apev2.html), [Lyrics3](https://id3.org/Lyrics3), [Lyrics3v2](https://id3.org/Lyrics3v2), [ID3v2.4 structure](https://id3.org/id3v2.4.0-structure). Existing FFmpeg CBR fixture plus synthetic tag chains, invalid extents/flags/matches, fields exceeding tag, false signatures inside frames, frame/item caps and inserted gaps. Footer-first bounded reads reuse the audio prefix and 16 KiB item windows, max 1 MiB extra reads and one third of remaining time; malformed/limited candidate chains never certify index counts. ID3 footer size excludes both 10-byte blocks; APE read-only bit is legal. Lyrics3v1 byte nonconformance and candidate frame CRC errors reported separately from extents; do not shorten the audio scan on a candidate unless the frame chain reaches its boundary. No embedded tag skipping, full payload validation, resync or repair.

### MP3 main-data declaration follow-up (2027-01-02)

[RFC 3119 §2](https://www.rfc-editor.org/rfc/rfc3119#section-2), [FFmpeg Layer III side-info parser](https://www.ffmpeg.org/doxygen/4.1/mpegaudiodec__template_8c_source.html). Concatenate physical main-data slots excluding headers/CRC/side info; resolve byte back-reference, sum declared scalefactor/Huffman bit lengths across granules/channels. Distinguish missing prefix from impossible range and overlap with the preceding nonempty declaration. Skip CRC-failed side info and first index with an empty, zero-back-reference declaration; later signatures do not exempt frames. No decoded-content or full stream guarantee. Existing real FFmpeg/LAME fixtures, synthetic last granule/channel mutations (all six MPEG layouts), clipped prefix, overlap/adjacency across empty declarations and CRC-failed side-info regression; index-signature collisions and exact checked-frame coverage.

### MP3 index count repair (2027-01-02)

[MDN Blob.slice](https://developer.mozilla.org/en-US/docs/Web/API/Blob/slice), [LAME VbrTag.c](https://github.com/lameproject/lame/blob/master/libmp3lame/VbrTag.c), [FFmpeg mp3enc.c](https://github.com/FFmpeg/FFmpeg/blob/master/libavformat/mp3enc.c). Reuse prefix frame parser with 2 MiB sliding windows, 512 MiB/2 million frames/60 s limits and explicit cancel. Xing/Info excludes index frame, VBRI includes it; byte count includes MPEG frames only. Refuse unresolved tails, CRC/main-data violations, later signature candidates or references into index slots. Known extended tags: verify encoded music length and reflected CRC-16/ANSI; require valid original or corrected tag CRC (FFmpeg zero-padded 190-byte prefix, LAME variable extent). VBRI seek table dimensions/aggregate coverage checked, entries not regenerated. Blob slices preserve original bytes outside the first frame; reparse corrected counts and MPEG CRC before download. FFmpeg/LAME fixtures restore byte-exact originals, synthetic VBRI, refused malformed files, multi-window scan, cancellation, hosted/portable browser export tests. No decoded-payload guarantee.
