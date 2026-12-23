# Third-party notices

## js-yaml

- Package: `js-yaml` 5.4.1
- Project: https://github.com/nodeca/js-yaml
- License: MIT

Used for YAML 1.2/1.1 parsing, validation and explicit formatting.

## jsonc-parser

- Package: `jsonc-parser` 3.3.1
- Project: https://github.com/microsoft/node-jsonc-parser
- License: MIT

Used to build the JSON preview tree from source offsets so scalar lexemes stay
exact, including integers outside JavaScript's safe numeric range.

## JSON5

- Package: `json5` 2.2.3
- Project: https://github.com/json5/json5
- License: MIT

Used for local JSON5 parsing and normalization.

## jsonrepair

- Package: `jsonrepair` 3.15.0
- Project: https://github.com/josdejong/jsonrepair
- License: ISC

Used only when the user explicitly requests repair of malformed JSON-family
documents. Repair converts input toward strict JSON.

## Marked

- Package: `marked` 18.0.11
- Project: https://github.com/markedjs/marked
- License: MIT

Used only to tokenize Markdown. Doc Bench renders the resulting tokens into DOM
nodes itself. Raw HTML is not executed and remote Markdown images are not loaded
automatically.

## fflate

- Package: `fflate` 0.8.3
- Project: https://github.com/101arrowz/fflate
- License: MIT

Used locally to package split-page PDF exports into a single ZIP archive. PDF
entries are stored without a second compression pass.

## docx-to-pdf-wasm

- Package: `docx-to-pdf-wasm` 0.1.0
- Project: https://github.com/fforres/cloudflare-worker-docx-to-pdf-wasm
- License: MIT

Used for local DOCX-to-PDF conversion in WebAssembly. Doc Bench enforces the
converter's 32 MiB input safety limit before invoking WASM.

## PDF.js

- Package: `pdfjs-dist` 6.2.108
- Project: https://github.com/mozilla/pdf.js
- License: Apache-2.0

Used for local PDF parsing, rendering and outline/destination inspection. PDF
scripting and eval support are disabled by Doc Bench.

## @cantoo/pdf-lib

- Package: `@cantoo/pdf-lib` 2.9.1
- Project: https://github.com/cantoo-scribe/pdf-lib
- License: MIT

Used to rebuild bookmark trees after structural page operations.

## qpdf-run / qpdf

- Package: `qpdf-run` 0.2.1
- Project: https://github.com/RabbitHols/qpdf-run
- Wrapper license: MIT
- qpdf project: https://github.com/qpdf/qpdf
- qpdf license: Apache-2.0

Used to run qpdf locally in a Web Worker for content-preserving page selection,
merge, lossless structural optimization and linearization.

## zip.js

- Package: `@zip.js/zip.js` 2.25.1
- Project: <https://github.com/gildas-lormeau/zip.js>
- License: BSD-3-Clause; hosted copy in `public/vendor/zip-aes-LICENSE.txt`.
- Use: WinZip AES payload authentication and decryption in a local worker.

## 7-Zip WASM

- Package: `sevenzip-wasm` 26.6.0
- Source/build scripts: <https://github.com/arktronic/sevenzip-wasm/tree/26.6.0>
- Upstream: <https://github.com/ip7z/7zip/tree/26.06>
- License: LGPL 2.1 with unRAR restriction (separate engine).
- License text: `public/vendor/sevenzip/LICENSE` (generated from npm).
  Full LGPL and unRAR notices in `licenses/`; copied into hosted assets and
  portable releases.

Local archive reading; no user data sent to an external service.

## spark-md5

- Package: `spark-md5` 3.0.2
- Project: <https://github.com/satazor/js-spark-md5>
- License: MIT (or WTFPL at your option); hosted copy in `public/vendor/spark-md5-LICENSE.txt`.
- Use: MD5 and MD5-16k slice hashing for local PAR2 verification.

## smol-toml

- Package: `smol-toml` 1.9.1
- Project: <https://github.com/squirrelchat/smol-toml>
- License: BSD-3-Clause; hosted copy in `public/vendor/smol-toml-LICENSE.txt`.
- Use: local TOML parsing, validation and tree preview. The dependency-free
  CJS build is wrapped in an IIFE during the build (`scripts/vendor.mjs`) so
  the classic-script runtime loader can expose it as `globalThis.smolToml`.

## @tootallnate/iso9660

- Package: `@tootallnate/iso9660` 0.1.0
- Project: <https://github.com/TooTallNate/switch-tools>
- License: MIT, declared in the package's package.json; the package ships no
  LICENSE file.
- Use: local ISO 9660 directory parsing for the Files workspace, cooked
  (2048-byte) and raw (2352-byte) sector images. Cooked images are
  cross-checked entry for entry against the strict local engine in
  `public/iso-index.mjs` and fail closed on any disagreement; the strict
  engine remains the fallback on library errors. See `public/iso-browser.mjs`.

## Space Grotesk / Space Mono

- Packages: `@fontsource-variable/space-grotesk` 5.3.0 and
  `@fontsource/space-mono` 5.3.0
- Project: https://fontsource.org/
- Font licenses: SIL Open Font License 1.1

Used for the shared Bench UI and monospace document/status typography. Font
files are self-hosted and embedded in the portable build.

All browser assets are copied locally during the build. Production and portable
builds do not load these runtimes or fonts from a CDN.

## music-metadata

- Package: `music-metadata` 13.6.4 (MIT).
- Project: <https://github.com/Borewit/music-metadata>.
- Use: supplementary single-track audio metadata, AIFF technical fields and
  WavPack; read-only browser bundle. No tag writer or external service.
- Exact bundled transitive package versions and license texts generated from
  esbuild inputs into `public/vendor/metadata-music-LICENSE.txt` and embedded
  in portable output.
