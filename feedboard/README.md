# Feedboard

[![feedboard-ci CI](https://github.com/travnie/twojstar/actions/workflows/feedboard-ci.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/feedboard-ci.yml) [![.NET](https://img.shields.io/badge/.NET-512BD4?logo=dotnet&logoColor=white&style=flat-square)](https://dotnet.microsoft.com/) [![Windows](https://img.shields.io/badge/Windows-0078D4?logo=windows11&logoColor=white&style=flat-square)](https://learn.microsoft.com/en-us/windows/apps/)

> **Agent entry:** `src/Feedboard.WidgetProvider/` handles Windows Widgets/Adaptive Cards; `src/Feedboard.Settings/` is WinUI settings.
> **Validate / distribution:** [Feedboard CI](../.github/workflows/feedboard-ci.yml) builds and attests Windows x64 MSIX; [release ZIP](https://github.com/travnie/twojstar/releases/latest/download/feedboard.zip).
> **Boundary:** development prototype, local feeds/storage and sideload trust chain; no backend or cloud account.

A local-first RSS/Atom/JSON Feed reader for the Windows 11 Widgets Board.

> Status: working development prototype. The packaged provider, WinUI settings app, feed parser, local state, OPML plumbing and adaptive-card renderer are implemented. CI produces an attested x64 sideload bundle, and the package has passed a real Windows 11 install/picker/render/resize smoke test.

## Goal

Feedboard should feel like the missing free feed widget in Windows 11:

- RSS 2.0, Atom, RSS 1.0/RDF and JSON Feed 1.x
- headline list with discovered feed/site icons and article thumbnails when available
- small / medium / large layouts with size-specific density
- first click expands an article in-place; clicking the expanded article opens the source
- per-widget feed selection
- unread/read state with unread-first ordering
- WinUI settings for adding, renaming, removing, enabling and disabling feeds, refresh interval, OPML import/export and versioned local backup/restore
- conditional HTTP cache, transient-error backoff and duplicate suppression
- future publication guard: hide articles dated more than five minutes ahead; prioritize eligible headlines in bounded cache; retained scheduled entries become eligible automatically
- compact feed retry/error status while cached headlines remain usable
- local storage, no account and no backend
- refresh while the Widgets Board is active

## Architecture

```text
Feedboard.Core
├─ Models/                     shared feed/article/settings models
└─ Services/                   feed storage, app settings, discovery and OPML

Feedboard.Settings
├─ MainWindow.xaml             WinUI feed/settings UI
└─ MainWindow.xaml.cs          add/rename/remove/enable feeds, refresh interval and OPML actions

Feedboard.WidgetProvider
├─ Services/FeedClient*        fetch + parse + cache/backoff + icon discovery
├─ Widgets/FeedWidget.cs       widget lifecycle, refresh, selection and read state
├─ Widgets/WidgetCardRenderer  Adaptive Card JSON
├─ Interop/                    packaged COM registration helper
└─ Package.appxmanifest        single-project MSIX + widget registration
```

The Windows 11 board is the Windows Widgets host. Feedboard uses Microsoft's packaged C# provider with Adaptive Cards and an optional [web widget](https://learn.microsoft.com/windows/apps/develop/widgets/web-widget-providers). Classic templates include all three size variants; the host selects the visible variant using `$host.widgetSize`, independently of potentially stale provider context sizes. Each headline is a separate card element to avoid whole-container clipping. Classic row budgets: Small 2, Medium 8, Large 9 with metadata and thumbnails (8 when retry footer is visible). Expanded row budgets: Small 1, Medium 5, Large 6 (5 with retry footer). Retry counts remain in the header. Use **Web** in the classic header or open Customize, select **Web (EEA)**, then Done, only when the host advertises web support. Select Classic to return. Medium is the default for an unrecognized host size; Small retains one compact expanded article when selected. Layout controls are separate from the paged **Feeds** selector. A classic fallback card includes a **Classic** action to turn off the web layout. The experimental web layout uses bundled HTML/CSS/JS, a scrollable headline list and responsive columns. Cycle **Compact**, **Comfortable** (default), and **Magazine** using the web header or Customize; selection persists per widget. No external UI server. Remote web images are off by default. Enable HTTPS images in Customize if desired; they may contact feed publishers or local network hosts. HTTP media stays available in classic layout. Unsupported hosts retain the Adaptive Card; choose classic in Customize or use the web header's classic button to revert. An active web widget (including newly created pins), or one that requests its local web document directly, switches back to Classic if no snapshot is acknowledged within 30 seconds. Feed selection, read state and presentation mode are preserved. Explicit deactivation cancels the watchdog. On upgrade, recovered pins with the original web document are restored to Classic once (unless the new document already acknowledged). Re-enable Web to try the versioned URL. Feed selection and read history stay intact. Legacy URLs remain accepted. Recovery paths are tested in CI; live host verification remains pending. On hosts that report card errors, an explicit render failure also triggers classic recovery; nonfatal validation warnings do not. Re-enable Web in Customize to retry. Windows 11 EEA smoke test: local web page and live headline messages render on the Widgets Board. Native title/ellipsis overlay the web surface; reserve header space in CSS.

## Managing feeds

Open the native widget ellipsis menu → **Customize widget** → **Settings**. The header gear remains a fallback because Windows documents an [unresponsive ellipsis menu bug](https://learn.microsoft.com/windows/apps/develop/widgets/implement-widget-provider-cs#implementing-widget-customization). Settings actions use Action.Execute; the provider launches the registered `trvny-feedboard:settings` URI through the shell, with app-list activation and AppsFolder as fallbacks. Direct URI remains an Adaptive Card compatibility fallback. On Legion, UI Automation confirmed that direct URI navigation from the widget did not activate Settings, while Execute refresh reached the provider. The provider checks the two store modification stamps every five seconds, queues a coalesced refresh for active pins and invalidates inactive pins on their next activation. Polling retries automatically after read errors. Use Done to exit customization; host exit events (where supported) and deactivation also restore the regular view. It is the normal way to add, rename, edit the URL of, remove, enable or disable feeds, choose the refresh interval, and import/export OPML. Adding accepts either a direct feed URL or a normal website URL and discovers advertised feeds when available.

The provider executable also keeps command-line feed management for development and recovery:

```powershell
Feedboard.WidgetProvider.exe feeds list
Feedboard.WidgetProvider.exe feeds diagnose
Feedboard.WidgetProvider.exe widgets diagnose
Feedboard.WidgetProvider.exe feeds add https://example.com/feed.xml
Feedboard.WidgetProvider.exe feeds import subscriptions.opml
Feedboard.WidgetProvider.exe feeds export subscriptions.opml
```

Feed definitions are stored in `%LOCALAPPDATA%\Feedboard\feeds.json`.

`feeds diagnose` performs one bounded refresh of every enabled feed and prints the provider's resulting in-memory diagnostics: cached article count, failure/backoff state, last successful refresh, retry time and HTTP validator availability (ETag / Last-Modified). It is a live troubleshooting command; it does not pretend the separate Settings process can inspect the already-running widget provider's private memory.

## MSIX package

`Feedboard CI` is the single maintained Feedboard workflow. It publishes the self-contained WinUI settings app, packages it with the x64 provider as a single-project MSIX, bundles the x86/x64 Windows App Runtime dependencies, and signs the package with a fresh self-signed sideload certificate. The temporary private signing key is deleted on the runner.

[![Download Feedboard ZIP](https://img.shields.io/badge/Download%20Feedboard%20ZIP-238636?style=for-the-badge&logo=github&logoColor=white)](https://github.com/travnie/twojstar/releases/latest/download/feedboard.zip)

The GitHub **Latest** release exposes one Feedboard download: [`feedboard.zip`](https://github.com/travnie/twojstar/releases/latest/download/feedboard.zip). Extract it and double-click `Install-Feedboard.cmd`. The GitHub sideload path requires an authenticated GitHub CLI (`gh auth login`) so the installer can verify the published artifact attestations before it trusts `Feedboard.cer` in `LocalMachine\TrustedPeople`; it then installs the bundled dependencies and Feedboard.

A raw GitHub-built `Feedboard.msix` cannot be installed by double-clicking on a clean machine because Windows requires a trusted signing chain. The sideload installer handles that trust step automatically. A genuinely certificate-free end-user install requires Microsoft Store signing or another publicly trusted code-signing route.

The package has been verified on Windows 11: Feedboard installs, appears in the widget picker, renders live headlines, reacts to small/medium/large size changes, preserves per-widget selection/read state, expands articles in place, and keeps the provider running without a visible console window.

### Local package build

Requirements:

- Windows 11
- Visual Studio 2026 with **WinUI application development**
- .NET 10 (SDK pinned in `global.json`)
- Windows App SDK 2.7.2 (see project references)
- a package-signing certificate whose subject exactly matches `CN=Feedboard Development`, or a corresponding local manifest publisher override

The CI workflow is the reference packaging path because it creates the temporary sideload signing certificate, package, installer bundle, and provenance attestations together.

## Phase 1 complete

The original five implementation passes are now complete:

1. WinUI settings window with adding/removing/enabling feeds, refresh interval and OPML import/export.
2. Per-widget feed selection, unread/read state and unread-first ordering.
3. JSON Feed support and HTML `link rel=icon` site-icon discovery.
4. Conditional caching/backoff, duplicate suppression and feed-level retry status.
5. Size-aware density, distinct empty/retry states, visual hierarchy and accessibility labels.

## Next passes

Phase 2 can now focus on higher-level product polish rather than missing foundations:

1. **Done:** feed discovery and validation from normal website URLs, with useful add-feed errors instead of requiring a direct feed URL.
2. Settings UX polish: custom feed names, stable-identity feed URL editing and live feed health tests are available. The provider CLI now has live cache/refresh diagnostics via `feeds diagnose`; a dedicated Settings diagnostics panel remains optional follow-up work.
3. Better article controls where the widget surface allows them, including explicit read/unread actions and richer expanded metadata.
4. **Done:** versioned local backup/restore for subscriptions and durable settings. A persistent cross-process diagnostics snapshot remains optional follow-up work if the live CLI diagnostics prove insufficient.
5. Production packaging/release readiness, including stable identity/signing and Store-oriented metadata when the app is ready for distribution.

## Web layout roadmap

- **Compact / Comfortable / Magazine:** per-widget density and presentation. Comfortable preserves the initial web layout; Compact prioritizes headlines; Magazine emphasizes thumbnails when remote images are enabled.
- [ ] **Slideshow:** rotating article cards, adjustable interval, previous/next, pause/resume.
- [ ] **Ticker:** continuous headline strip, adjustable speed, click to expand, manual navigation.
- [ ] **Hybrid:** slideshow plus ticker within the widget bounds.
- Motion modes: pause when hidden, hovered or keyboard-focused; respect reduced motion. Rotation never marks articles read. Keep article actions, settings, classic fallback and per-widget preferences shared.

## References

- Microsoft Learn: Windows widget providers, MSIX package signing, single-project MSIX and Windows app CI
- GitHub Docs: artifact attestations and `gh attestation verify`
- Microsoft Windows App SDK Widgets sample (C# packaged provider)

The COM registration helper is adapted from Microsoft's MIT-licensed Windows App SDK sample and retains its attribution comments.
Host diagnostics: `widgets diagnose` (run with package identity) reads `widget-host.log` and `widget-settings.log` from package-family LocalState. The files record activation, resource, action, settings and publication events. Pin IDs hashed; no article titles, feed URLs or raw host payloads; no network export. Bounded 256-event asynchronous queue; 64 KiB per process (keeps recent complete lines on rotation). Best-effort: events may be dropped during heavy traffic or shutdown. Inspect after reproducing a failed click or loading error. The Settings process records startup and the window activation request; a protocol launch rejected by Windows before process startup cannot produce a provider-side callback.

The regular card also contains a host-driven Settings action shown only for `$host.isSettingsPayload`, as a fallback when native customization is rendered without a provider callback.
