![foobar2000](https://img.shields.io/badge/foobar2000-000?logo=foobar2000&logoColor=fff&style=for-the-badge) ![C++](https://img.shields.io/badge/C%2B%2B-00599C?logo=cplusplus&logoColor=fff&style=for-the-badge)  <a href="https://www.foobar2000.org/" title="foobar2000 homepage"><img
  src="https://www.foobar2000.org/button-small.png" alt="foobar2000 audio player" width="80" height="30" /></a>

# Starfetch for foobar2000

foobar2000 component (x64, foobar2000 2.x) that fetches tags and cover art from open music databases.

**Status: early.** Select tracks, then *Tagging > Starfetch*: *Fetch tags*, *Fetch tags and cover art*, *Fetch cover art* or *Choose release...*. Features are added in steps; the table shows their state.

**Install:** download [`foo_starfetch.fb2k-component`](https://github.com/travnie/twojstar/releases/latest/download/foo_starfetch.fb2k-component) from the rolling release and open it with foobar2000.

| Feature | State |
| --- | --- |
| Field picker: choose which tags get written | works (*Preferences > Tools > Starfetch*) |
| Skip existing: never overwrite a non-blank tag | works, on by default |
| Cover art capped at 720×720 and 360 KB, resized locally when needed | works (keyless sources, embedded) |
| Release / edition picker with cover previews and a cover grid | works (*Choose release...*, one album at a time; *Show covers* for the grid) |
| Discogs as a fallback with your own token (label, catalog number, barcode, cover) | built, parsers tested on hand-written fixtures; not yet checked against the live API (*Preferences > Tools > Starfetch*) |
| Last.fm as a last fallback with your own API key (tracks, genres, cover) | built, same state as Discogs: parsers tested on hand-written fixtures, not yet checked against the live API |

## Sources

Keyless sources come first. Keyed ones are optional fallbacks that use your own free key; a source without a key is skipped.

| Source | Key | Used for |
| --- | --- | --- |
| [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API) | none | tags, release editions, IDs |
| [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive/API) | none | cover art (250/500/1200 px thumbnails) |
| [iTunes Search](https://performance-partners.apple.com/search-api) | none | tags, cover art at any requested size |
| [Deezer](https://developers.deezer.com/api) | none | tags, genre, cover art (500/1000 px) |
| [Discogs](https://www.discogs.com/developers) | personal token (free) | label, catalog number, barcode, genres, cover art |
| [Last.fm](https://www.last.fm/api) | API key (free) | track list, up to three genre tags, cover art (300 px, or the larger one when it has it) |

Discogs refuses every request without a token (HTTP 401), Last.fm without a key (HTTP 403). Paste yours in *Preferences > Tools > Starfetch*; both are stored as plain text in foobar2000's configuration and sent only to their own host, which is never redirected to another server. The Discogs token travels in an `Authorization` header, the Last.fm key (32 hexadecimal characters; anything else counts as no key) in the query string, added by the HTTP client after the request is built, so it appears in no URL the component logs or reports. A rejected key is reported in the job log.

Last.fm is a weak tag source: no dates, labels or editions, one tracklist per album, and genres are what listeners typed. The component drops tags that look like ownership, years or decades and the artist's own name, and keeps three at most. Last.fm has been known to serve a grey placeholder instead of leaving a missing picture out (reported for artist images; not checked for albums). The component does not recognise one, so look at the covers it embeds from Last.fm.

The Apple Music API needs a paid developer account, so the component doesn't use it. The keyless iTunes Search API (iTunes Store catalog) stands in for it.

## Tags

A MusicBrainz release ID already in the tags is binding: that release is used, or the album is left alone when it cannot be fetched or its tracks do not fit (title and artist are not re-checked, since the tags may spell them differently). An album whose files carry different release IDs is left alone. Without one: a MusicBrainz search, then iTunes, then Deezer, then Discogs and Last.fm for each key that is set. A release is used only when its title and artist match and every selected file maps to one of its tracks (by title, or by track number confirmed by length or a similar title; missing titles and numbers are read from the file name). Otherwise the album is left alone and reported.

Release country, media format and MusicBrainz IDs come from MusicBrainz only. From MusicBrainz, genres are the release group's most voted ones, or the release's own when the group has none; iTunes and Deezer give their own. Discogs gives up to three genre or style names, and track numbers only when every track position has one (vinyl sides such as "A1" become a running number on one disc).

## Cover art

Albums are grouped by album artist, album and folder. An album is left alone when its folder has `cover`, `folder` or `front` (`.jpg`, `.jpeg`, `.png`); a file is left alone when it already has an embedded front cover. Only an edition whose title and artist match closely is used.

Art is embedded in the files (the picker can also replace existing covers). 720×720 and 360 KB are upper limits, not target sizes: nothing is upscaled and the aspect ratio is kept. Candidates are ranked by size:

1. Already 500–720 px.
2. Larger than 720 px: downloaded, then resized.
3. Size unknown.
4. Under 500 px.

Downloaded art that already fits both caps is stored byte-for-byte. Anything else is decoded with Windows Imaging Component (WIC, built into Windows, no extra tools). It's scaled down to fit 720 px, never up, then re-encoded as JPEG. The quality steps down until the file is ≤360 KB, and if needed the image shrinks further. Optional: center-crop to a square.

## Release picker

*Choose release...* lists the editions MusicBrainz, iTunes, Deezer and (with a key) Discogs and Last.fm return for one album, including those too weak to be picked automatically, plus the release named in the tags. The selected row shows its cover and which track each file maps to; *Apply* writes from that release only, with no fallback to another.

*Show covers* (bottom right, remembered) turns the list into a grid of cover thumbnails, so editions can be compared by their artwork: each has its year, country and source under it, and hovering shows the rest of the table's columns. The covers are fetched only while the grid is shown, in one batch for all listed releases; a release without a cover keeps a blank square. The preview and the track list follow the selection in both views.

- Tags are written only when every file maps to a track.
- Cover art comes from the chosen release, whatever release ID the tags carry: the pick is explicit, unlike the automatic commands.
- *Only fill empty fields* starts as set in Preferences.
- *Replace existing cover* also embeds into files that already have art, or sit next to a folder image.
- Files tagged with another release ID get no tags unless *Replace edition fields* is ticked. The ticked edition fields (release, release group and track IDs, date, label, catalog number, barcode, country, media) then take the chosen release's values, and are removed where it has none, even if not enabled in Preferences.

## Build

Core tests, SDK-free, any C++20 compiler (on Windows this also builds the WIC image tests):

```sh
cmake -S . -B build/core && cmake --build build/core --config Release && ctest --test-dir build/core -C Release
```

The component needs MSVC (v143/v145) and the foobar2000 SDK pinned in [`sdk-version.txt`](sdk-version.txt). Extract the SDK to `build/foobar-sdk`, or pass `/p:FoobarSdkRoot=...`:

```sh
msbuild foo_starfetch.vcxproj /p:Configuration=Release /p:Platform=x64
```

`starfetch_cover_probe "Artist" "Album" [tracks] [out.jpg]`, built by the same CMake project on Windows, runs the cover search against the live APIs; with `--tags "Artist" "Album" "Title"...` it shows which release the tag lookup picks.

CI ([`foobar2000-ci.yml`](../../../.github/workflows/foobar2000-ci.yml)) runs the core tests, downloads the SDK, builds and uploads `foo_starfetch.fb2k-component`.
