# Code Bench

> Local-first browser studio for generating, styling, scanning and exporting QR codes and barcodes.

Code Bench is promoted and served at https://codebench.bartek.lol/. User-entered code payloads are processed in the browser instead of uploaded to a Code Bench backend.

- [Barcode symbologies and interactive examples](https://codebench.bartek.lol/barcodes/)

## What it does

- Generate and style QR codes, including structured Wi-Fi, contact and event payloads.
- Generate Code 128, EAN, Data Matrix, Aztec, PDF417 and other barcode formats.
- Scan QR codes and barcodes from local files or the camera when browser permissions allow it.
- Export generated codes as PNG, SVG, WebP, JPEG and terminal-friendly output where supported.
- Use the portable build for offline/local operation.

## Agent access

On browser hosts that implement WebMCP, Code Bench exposes `read_code_state`, `set_qr_code`, `set_barcode` and `export_code`. These tools reuse the visible application state and do not turn Code Bench into a remote payload store.

## Links

- [Application](https://codebench.bartek.lol/)
- [Concise LLM guide](https://codebench.bartek.lol/llms.txt)
- [Full LLM guide](https://codebench.bartek.lol/llms-full.txt)
- [Source](https://github.com/travnie/twojstar/tree/main/benches/codebench)
- [TRAVNY hub](https://bartek.lol/)
