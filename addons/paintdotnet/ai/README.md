# Paint.NET AI

[![paintdotnet-ci CI](https://github.com/travnie/twojstar/actions/workflows/paintdotnet-ci.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/paintdotnet-ci.yml) [![ONNX](https://img.shields.io/badge/ONNX-005CED?logo=onnx&logoColor=white&style=flat-square)](https://onnx.ai/) [![C Sharp](https://img.shields.io/badge/C_Sharp-512BD4?logo=dotnet&logoColor=white&style=flat-square)](https://dotnet.microsoft.com/)

> **Agent entry:** Paint.NET effect plugin for 5.2+ plus one shared local ONNX Runtime/model payload.
> **Validate / distribution:** [Paint.NET CI](../../../.github/workflows/paintdotnet-ci.yml) builds the plugin and model smoke tests; [release](https://github.com/travnie/twojstar/releases/latest/download/paintdotnet-ai.zip).
> **Boundary:** local inference only, no runtime model downloads/uploads; 1x restoration is shipped, document-resizing upscale remains a proposal.

Local AI/restoration pack for Paint.NET; effects appear under **Effects > AI**. **AI Restore** stays the fast, small general default; **AI DeJPEG** and **AI Denoise** add stronger 1x restoration for compression artifacts and real-world noise without changing the canvas size.

## Profiles

### Fast — current AI Restore

- Real-ESRGAN `realesr-general-x4v3` via ONNX Runtime
- local processing only; the plugin never uploads images or downloads models at runtime
- preserves the original canvas dimensions and alpha channel
- deterministic 128 px restoration tiles with the model's full 34 px receptive-field context
- tile cache is sized to the image (up to 1024 tiles, ~192 MiB) so a finished tile is never inferred twice; moving the **Strength** slider only re-blends cached tiles
- active ONNX inference is terminated when Paint.NET cancels rendering
- downsamples the model's 4x reconstruction back to the current canvas and blends it with the source
- **Strength** controls how much of the restored result is applied

### Restore+ — DeJPEG and Denoise

Both effects reuse the same local ONNX Runtime, cancellation and bounded tile cache as AI Restore.

- **AI DeJPEG** — FBCNN Color FP16. `Strength` controls FBCNN's compression-removal input; 50 is the default. The model runs at multiples of 25 and in-between values are interpolated from the two neighbouring cached levels, so dragging the slider inside a computed band is instant. Uses 16 px tile context and applies the model at the current image size.
- **AI Denoise** — SCUNet Color Real-PSNR FP16. `Strength` blends the denoised result with the source; 75 is the default. Uses 128 px context to avoid SCUNet tile seams. **Fast mode** (off by default) cuts the context to 32 px: about 4-5x faster per tile on CPU (measured 1.5 s vs 7.3 s for one tile), with a mean difference of 0.2/255 from the full-context result on a noisy test image.
- Existing alpha is preserved; RGB inference never changes document dimensions.
- No network access at runtime. Models are bundled and checksum-verified by CI.

The models are not tiny: FBCNN is about 144 MB and SCUNet about 38 MB. They are still practical for local desktop inference, but the release ZIP is intentionally larger than the Fast-only prototype.

## Acceleration

- Windows ML `2.3.42` supplies the ONNX Runtime and bundled DirectML execution provider.
- Sessions explicitly select a non-virtual discrete DirectML GPU when one is available; otherwise they stay on the CPU path.
- SCUNet disables only ONNX Runtime's `SimplifiedLayerNormFusion` optimizer because ORT 1.27 can corrupt this model during graph initialization; all other graph optimizations remain enabled.
- The runtime stays self-contained: no execution-provider or model downloads happen while Paint.NET is running.
- Windows ML requires Windows 10 19H1 (build 18362) or newer.

## AI Upscale 2x/4x companion

True new-resolution PNG export, without pretending a Paint.NET effect can resize the document.

- Drag an image onto Upscale-2x.cmd or Upscale-4x.cmd in the installed AIEffects folder. Open the output PNG in Paint.NET.
- CLI alternative: PaintDotNetAIUpscale.exe input.png 2 [output.png] (or 4).
- Reuses the bundled Real-ESRGAN x4 model with 34 px receptive-field overlap and 128 px tiles. x2 is an area reduction of the native x4 result.
- Alpha resampled separately. RGB computed from alpha-weighted source, then unpremultiplied before PNG export.
- Output saved beside source by default; no overwrites. Cap 64 MP. Ctrl+C cancels; incomplete output never published.
- Requires .NET 11 Desktop Runtime on Windows; processing stays local.
- Does not resize the active Paint.NET document. Direct one-click document enlargement awaits supported host API.

## Smart Transparency

- **Smart Transparency** uses the lightweight U2Net-p model for a local foreground matte.
- **Strength** controls cutout opacity (0 = untouched, 100 = remove background).
- **Edge softness** retains soft hair/fur boundaries through bilinear mask upsampling.
- Existing alpha is an upper bound: never makes transparent pixels more opaque.
- Inference on a 320x320 full-image mask; no change to canvas dimensions, no network calls.
- Initial subject segmentation only. Dedicated portrait model and colour-spill cleanup remain future options.
- Small subjects and very fine details may require manual touch-up.

## SVG support (external)

SVG import is already provided by the [Scalable Vector Graphics FileType plugin](https://github.com/otuncelli/Scalable-Vector-Graphics-Plugin-for-Paint.NET), which supports SVG/SVGZ, flattening or element/group layers, and basic tracing. The plugin is installed separately and is **not** part of this AI pack.

No duplicate in-tree SVG importer or SVG renderer dependency is planned. If an SVG compatibility gap appears, investigate it upstream first. The external plugin is GPL-2.0 licensed; do not bundle its code into the Paint.NET AI ZIP.

## Packaging direction

The **current** release layout remains the source of truth:

```text
Common/
└── AIEffects/
    ├── Microsoft.ML.OnnxRuntime.dll
    ├── Microsoft.Windows.AI.MachineLearning.dll
    ├── onnxruntime.dll
    ├── DirectML.dll
    └── model/
        ├── realesr-general-x4v3.onnx
        ├── fbcnn_color_fp16.onnx
        ├── scunet_color_real_psnr_fp16.onnx
        └── u2netp.onnx
    ├── PaintDotNetAIUpscale.exe
    ├── Upscale-2x.cmd
    └── Upscale-4x.cmd
Paint.NET-5.2+/
licenses/
Install.bat
```

The release stays one downloadable `paintdotnet-ai.zip`. The installer installs the Paint.NET 5.2+ adapter and copies the complete shared runtime/model payload; there is no runtime model downloader.

Requires **Paint.NET 5.2+**. The 5.1 compatibility adapter is no longer maintained.

## Install

[![Download AI ZIP](https://img.shields.io/badge/Download%20AI%20ZIP-238636?style=for-the-badge&logo=github&logoColor=white)](https://github.com/travnie/twojstar/releases/latest/download/paintdotnet-ai.zip)

Use the release ZIP and run `Install.bat`, then choose the installation type. The installer distinguishes a standard Classic install, Microsoft Store, and a custom Classic folder. Classic targets request administrator permission and install the complete plugin folder to:

`C:\Program Files\paint.net\Effects\AIEffects`

Microsoft Store builds fall back to `Documents\Paint.NET App Files\Effects\AIEffects`.

Adapter: `AIEffects.dll` (5.2+).

Remove `AIEffects.Compat.dll` and the old Travny.PaintDotNet.AI adapter DLLs before manual installation. Use Install.bat for automatic migration. Keep the full shared runtime and model directory.

Portable Paint.NET users can create `Effects\AIEffects`, copy everything from `Common\AIEffects` into it, then add `AIEffects.dll` from `Paint.NET-5.2+`.

## Model provenance

CI pins and verifies every bundled model before packaging:

- Real-ESRGAN `realesr-general-x4v3.onnx`: SHA-256 `1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112`.
- FBCNN Color FP16: SHA-256 `1a678ff4f721b557fd8a7e560b99cb94ba92f201545c7181c703e7808b93e922`.
- SCUNet Color Real-PSNR FP16: SHA-256 `8923b09e240e0078b3247964e9b105cbfbb4da01e260b29a961d038f8fa7791a`.
- U2Net-p rembg v0.0.0, SHA-256 309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8 (U2-Net weights Apache-2.0, distributed by rembg under MIT).

FBCNN and SCUNet upstream projects are Apache-2.0 licensed. Their license texts, ONNX Runtime and Real-ESRGAN notices, plus the Windows ML runtime license and third-party notices are shipped in `licenses/`. The DeJPEG Android application itself is only a model/behavior reference; its AGPL application code is not copied into this plugin.

DLL file description: default Classic installation path. Store/custom/portable paths differ. Close Paint.NET before updating.

Migration removes only old adapter DLLs. The old runtime/model folder remains; remove it manually after checking for custom files.
