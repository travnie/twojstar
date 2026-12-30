# Feedboard

[![feedboard-ci CI](https://github.com/travnie/twojstar/actions/workflows/feedboard-ci.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/feedboard-ci.yml) [![.NET](https://img.shields.io/badge/.NET-512BD4?logo=dotnet&logoColor=white&style=flat-square)](https://dotnet.microsoft.com/) [![Windows](https://img.shields.io/badge/Windows-0078D4?logo=windows11&logoColor=white&style=flat-square)](https://learn.microsoft.com/en-us/windows/apps/)

> **Agent entry:** `src/Feedboard.WidgetProvider/`: Windows Widgets/Adaptive Cards; `src/Feedboard.Settings/`: WinUI settings.
> **Validate / distribution:** [Feedboard CI](../.github/workflows/feedboard-ci.yml) builds and attests Windows x64 MSIX; [release ZIP](https://github.com/travnie/twojstar/releases/latest/download/feedboard.zip).
> **Boundary:** development prototype, local feeds/storage and sideload trust chain; no backend or cloud account.

Local-first RSS/Atom/JSON Feed reader for the Windows 11 Widgets Board.

> Status: working development prototype. Packaged provider, WinUI settings app, feed parser, local state, OPML plumbing, adaptive-card renderer implemented. CI produces an attested x64 sideload bundle; package passed a real Windows 11 install/picker/render/resize smoke test.

## Goal

Feedboard should feel like the missing free feed widget in Windows 11:

- RSS 2.0, Atom, RSS 1.0/RDF, JSON Feed 1.x
- headline list with discovered feed/site icons and article thumbnails when available
- small / medium / large layouts with size-specific density
- first click expands an article in-place; clicking the expanded article opens the source
- per-widget feed selection
- unread/read state with unread-first ordering
- WinUI settings: add/rename/remove/enable/disable feeds, refresh interval, OPML import/export, versioned local backup/restore
- conditional HTTP cache, transient-error backoff, duplicate suppression
- future publication guard: hide articles dated more than five minutes ahead; prioritize eligible headlines in bounded cache; retained scheduled entries become eligible automatically
- compact feed retry/error status while cached headlines remain usable
- local storage, no account, no backend
- refresh while the Widgets Board is active

## Architecture

```text
Feedboard.Core
├─ Models/      shared feed/article/settings models
└─ Services/    feed storage, app settings, discovery, OPML, backup

Feedboard.Settings
├─ MainWindow.xaml     WinUI feed/settings UI
└─ MainWindow.xaml.cs  add/rename/remove/enable feeds, refresh interval and OPML actions

Feedboard.WidgetProvider
├─ Services/FeedClient*       fetch + parse + cache/backoff + icon discovery
├─ Widgets/FeedWidget.cs      widget lifecycle, refresh, selection and read state
├─ Widgets/WidgetCardRenderer.cs  Adaptive Card JSON
├─ Widgets/WidgetWebRenderer.cs   bundled web layout document
├─ Interop/                   packaged COM registration helper
└─ Package.appxmanifest       single-project MSIX + widget registration
```

Host: Windows 11 board = Windows Widgets host. Provider: Microsoft's packaged C# provider with Adaptive Cards and an optional [web widget](https://learn.microsoft.com/windows/apps/develop/widgets/web-widget-providers).

- Classic templates: all three size variants; host selects visible variant via `$host.widgetSize`, independent of potentially stale provider context sizes.
- Each headline a separate card element, avoids whole-container clipping.
- Classic row budgets: Small 2, Medium 8, Large 9 with metadata and thumbnails (8 when retry footer visible); expanded: Small 1, Medium 5, Large 6 (5 with retry footer). Retry counts in header.
- Web opt-in (only when host advertises web support): **Web** in classic header, or Customize, select **Web (EEA)**, then Done; Classic returns.
- Medium default for unrecognized host size; Small retains one compact expanded article when selected.
- Layout controls separate from paged **Feeds** selector.
- Classic fallback card includes **Classic** action to turn off web layout.
- Experimental web layout: bundled HTML/CSS/JS, scrollable headline list, responsive columns; no external UI server.
- Density **Compact** / **Comfortable** (default) / **Magazine** via web header or Customize; selection persists per widget.
- Remote web images off by default; enable HTTPS images in Customize if desired - may contact feed publishers or local network hosts. HTTP media stays available in classic layout.
- Unsupported hosts retain Adaptive Card; revert via classic in Customize or web header's classic button.
- Watchdog: active web widget (incl. newly created pins) or one requesting its local web document directly switches back to Classic if no snapshot acknowledged within 30 s; feed selection, read state, presentation mode preserved; explicit deactivation cancels watchdog.
- Upgrade: recovered pins with original web document restored to Classic once (unless new document already acknowledged); re-enable Web to try versioned URL. Feed selection and read history intact; legacy URLs accepted.
- Recovery paths tested in CI; live host verification remains pending.
- Hosts reporting card errors: explicit render failure also triggers classic recovery; nonfatal validation warnings do not. Re-enable Web in Customize to retry.
- Windows 11 EEA smoke test: local web page and live headline messages render on Widgets Board. Native title/ellipsis overlay web surface; reserve header space in CSS.

## Managing feeds

- Ellipsis menu → **Customize widget** or widget header gear → per-widget controls: feed selection, slideshow, and Settings. Preserve customization across the host's immediate surface-switch Deactivate/Activate pair. Header gear remains a fallback: Windows documents an [unresponsive ellipsis menu bug](https://learn.microsoft.com/windows/apps/develop/widgets/implement-widget-provider-cs#implementing-widget-customization).
- Settings actions use Action.Execute; provider launches registered `trvny-feedboard:settings` URI via shell (app-list activation, AppsFolder fallbacks). Direct URI remains an Adaptive Card compatibility fallback.
- Legion: UI Automation confirmed direct URI navigation from widget did not activate Settings; Execute refresh reached provider.
- Provider checks both store modification stamps every 5 s; queues coalesced refresh for active pins, invalidates inactive pins on next activation; polling retries after read errors.
- Done exits customization; host exit events (where supported) and deactivation also restore the regular view.
- Normal way to add, rename, edit URL, remove, enable/disable feeds, choose refresh interval, import/export OPML. Adding accepts direct feed URL or normal website URL, discovers advertised feeds when available.

Provider executable also keeps command-line feed management for development and recovery:

```powershell
Feedboard.WidgetProvider.exe feeds list
Feedboard.WidgetProvider.exe feeds diagnose
Feedboard.WidgetProvider.exe widgets diagnose
Feedboard.WidgetProvider.exe feeds add https://example.com/feed.xml
Feedboard.WidgetProvider.exe feeds import subscriptions.opml
Feedboard.WidgetProvider.exe feeds export subscriptions.opml
```

Feed definitions: `%LOCALAPPDATA%\Feedboard\feeds.json`.

`feeds diagnose`: one bounded refresh of every enabled feed; prints the provider's in-memory diagnostics - cached article count, failure/backoff state, last successful refresh, retry time, HTTP validator availability (ETag / Last-Modified). Live troubleshooting command; the separate Settings process cannot inspect the running widget provider's private memory.

## MSIX package

- `Feedboard CI`: single maintained Feedboard workflow. Publishes self-contained WinUI settings app, packages with x64 provider as single-project MSIX, bundles x86/x64 Windows App Runtime dependencies, signs with fresh self-signed sideload certificate; temporary private signing key deleted on runner.

[![Download Feedboard ZIP](https://img.shields.io/badge/Download%20Feedboard%20ZIP-238636?style=for-the-badge&logo=github&logoColor=white)](https://github.com/travnie/twojstar/releases/latest/download/feedboard.zip)

- GitHub **Latest** release: one Feedboard download, [`feedboard.zip`](https://github.com/travnie/twojstar/releases/latest/download/feedboard.zip). Extract it and double-click `Install-Feedboard.cmd`.
- Sideload path requires an authenticated GitHub CLI (`gh auth login`) so installer verifies published artifact attestations before trusting `Feedboard.cer` in `LocalMachine\TrustedPeople`; it then installs the bundled dependencies and Feedboard.
- Raw GitHub-built `Feedboard.msix` cannot be double-click installed on a clean machine: Windows requires a trusted signing chain; sideload installer handles that trust step. Certificate-free end-user install requires Microsoft Store signing or another publicly trusted code-signing route.
- Verified on Windows 11: installs, appears in widget picker, renders live headlines, reacts to small/medium/large size changes, preserves per-widget selection/read state, expands articles in place, keeps provider running without a visible console window.

### Local package build

Requirements:

- Windows 11
- Visual Studio 2026 with **WinUI application development**
- .NET 10 target frameworks (`net10.0` in the csproj files); SDK 11.0.101 pinned in `global.json`
- Windows App SDK 2.7.2 (see project references)
- package-signing certificate, subject exactly `CN=Feedboard Development`, or corresponding local manifest publisher override

CI workflow is the reference packaging path: creates the temporary sideload signing certificate, package, installer bundle and provenance attestations together.

## Phase 1 complete

Original five implementation passes complete:

1. WinUI settings window with adding/removing/enabling feeds, refresh interval and OPML import/export.
2. Per-widget feed selection, unread/read state and unread-first ordering.
3. JSON Feed support and HTML `link rel=icon` site-icon discovery.
4. Conditional caching/backoff, duplicate suppression and feed-level retry status.
5. Size-aware density, distinct empty/retry states, visual hierarchy and accessibility labels.

## Next passes

Phase 2 can now focus on higher-level product polish rather than missing foundations:

1. **Done:** feed discovery and validation from normal website URLs, with useful add-feed errors instead of requiring a direct feed URL.
2. Settings UX polish: custom feed names, stable-identity feed URL editing, live feed health tests available. Provider CLI has live cache/refresh diagnostics via `feeds diagnose`; dedicated Settings diagnostics panel remains optional follow-up work.
3. Better article controls where the widget surface allows them, including explicit read/unread actions and richer expanded metadata.
4. **Done:** versioned local backup/restore for subscriptions and durable settings. A persistent cross-process diagnostics snapshot remains optional follow-up work if the live CLI diagnostics prove insufficient.
5. Production packaging/release readiness, including stable identity/signing and Store-oriented metadata when the app is ready for distribution.

## Web layout roadmap

- **Compact / Comfortable / Magazine:** per-widget density and presentation. Comfortable preserves the initial web layout; Compact prioritizes headlines; Magazine emphasizes thumbnails when remote images enabled.
- **Slideshow:** available in Classic and Web, independent of web support. Enable from Customize, select 5/10/20/30-second rotation; previous/next and pause/resume. Classic rotates only while active and stops while expanded or customizing; Web additionally pauses while hidden, hovered or keyboard-focused and respects reduced motion.
- [ ] **Ticker:** continuous headline strip, adjustable speed, click to expand, manual navigation.
- [ ] **Hybrid:** slideshow plus ticker within the widget bounds.
- Rotation never marks articles read. Article actions and per-widget preferences shared across Classic and Web. Native Adaptive Cards do not expose hover/focus or reduced-motion events.

## References

- Microsoft Learn: Windows widget providers, MSIX package signing, single-project MSIX and Windows app CI
- GitHub Docs: artifact attestations and `gh attestation verify`
- Microsoft Windows App SDK Widgets sample (C# packaged provider)

COM registration helper adapted from Microsoft's MIT-licensed Windows App SDK sample, attribution comments retained.

Host diagnostics (`widgets diagnose`, run with package identity):

- Reads `widget-host.log` and `widget-settings.log` from package-family LocalState; files record activation, resource, action, settings and publication events.
- Pin IDs hashed; no article titles, feed URLs or raw host payloads; no network export.
- Bounded 256-event asynchronous queue; 64 KiB per process (keeps recent complete lines on rotation).
- Best-effort: events may be dropped during heavy traffic or shutdown. Inspect after reproducing a failed click or loading error.
- Settings process records startup and window activation request; protocol launch rejected by Windows before process startup cannot produce a provider-side callback.

Regular card also has a host-driven Settings action shown only for `$host.isSettingsPayload`, fallback when native customization renders without a provider callback.
