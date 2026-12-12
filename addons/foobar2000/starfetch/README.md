# Starfetch for foobar2000

foobar2000 component (x64, foobar2000 2.x) that fetches tags and cover art from open music databases.

**Status: early.** Cover art works: select tracks, then *Tagging > Starfetch > Fetch cover art*. Tag fetching is not in yet. Features are added in steps; the table shows their state.

| Feature | State |
| --- | --- |
| Field picker: choose which tags get written | core logic done, UI pending |
| Skip existing: never overwrite a non-blank tag | core logic done, UI pending |
| Cover art capped at 720×720 and 360 KB, resized locally when needed | works (keyless sources, embedded) |
| Release / edition picker with cover previews | planned |

## Sources

Keyless sources come first. Keyed ones are optional fallbacks that use your own free key.

| Source | Key | Used for |
| --- | --- | --- |
| [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API) | none | tags, release editions, IDs |
| [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive/API) | none | cover art (250/500/1200 px thumbnails) |
| [iTunes Search](https://performance-partners.apple.com/search-api) | none | tags, cover art at any requested size |
| [Deezer](https://developers.deezer.com/api) | none | tags, genre, cover art (500/1000 px) |
| [Discogs](https://www.discogs.com/developers) | personal token (free) | edition details, catalog numbers, art |
| [Last.fm](https://www.last.fm/api) | API key (free) | genres, art |

The Apple Music API needs a paid developer account, so the component doesn't use it. The keyless iTunes Search API (iTunes Store catalog) stands in for it.

## Cover art

Albums are grouped by album artist, album and folder. An album is left alone when its folder has `cover`, `folder` or `front` (`.jpg`, `.jpeg`, `.png`); a file is left alone when it already has an embedded front cover. Only an edition whose title and artist match closely is used.

Art is embedded in the files. 720×720 and 360 KB are upper limits, not target sizes: nothing is upscaled and the aspect ratio is kept. Candidates are ranked by size:

1. Already 500–720 px.
2. Larger than 720 px: downloaded, then resized.
3. Size unknown.
4. Under 500 px.

Downloaded art that already fits both caps is stored byte-for-byte. Anything else is decoded with Windows Imaging Component (WIC, built into Windows, no extra tools). It's scaled down to fit 720 px, never up, then re-encoded as JPEG. The quality steps down until the file is ≤360 KB, and if needed the image shrinks further. Optional: center-crop to a square.

## Build

Core tests, SDK-free, any C++20 compiler (on Windows this also builds the WIC image tests):

```sh
cmake -S . -B build/core && cmake --build build/core --config Release && ctest --test-dir build/core -C Release
```

The component needs MSVC (v143/v145) and the foobar2000 SDK pinned in [`sdk-version.txt`](sdk-version.txt). Extract the SDK to `build/foobar-sdk`, or pass `/p:FoobarSdkRoot=...`:

```sh
msbuild foo_starfetch.vcxproj /p:Configuration=Release /p:Platform=x64
```

`starfetch_cover_probe "Artist" "Album" [tracks] [out.jpg]`, built by the same CMake project on Windows, runs the cover search against the live APIs.

CI ([`foobar2000-ci.yml`](../../../.github/workflows/foobar2000-ci.yml)) runs the core tests, downloads the SDK, builds and uploads `foo_starfetch.fb2k-component`.
