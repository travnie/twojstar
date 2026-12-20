// Manual live check, not run by ctest or CI:
//   starfetch_cover_probe "Artist" "Album" [tracks] [out.jpg]
//   starfetch_cover_probe --tags "Artist" "Album" "Track title"...
//   starfetch_cover_probe --discogs "Artist" "Album"   (search, details and cover of the first hit)
// With STARFETCH_DISCOGS_TOKEN set in the environment, Discogs joins the normal lookups too.
#include "../core/sources.h"
#include "../win/cover.h"
#include "../win/lookup.h"
#include "../win/wide.h"

#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <string_view>

namespace {

// Gives the client the Discogs token from the environment; false when there is none.
bool use_discogs_token(starfetch::win::HttpClient& http) {
    char token[256] = {};
    const DWORD n = GetEnvironmentVariableA("STARFETCH_DISCOGS_TOKEN", token, sizeof token);
    if (n == 0 || n >= sizeof token) return false;
    const std::string header = starfetch::sources::discogs::auth_header(token);
    http.set_credential("api.discogs.com", header);
    return !header.empty();
}

// The Discogs source on its own: what the API answers for this album, step by step.
int probe_discogs(int argc, wchar_t** argv) {
    using namespace starfetch;
    LocalAlbum album;
    album.artist = win::narrow(argv[2]);
    album.album = win::narrow(argv[3]);
    const win::ComScope com;
    win::HttpClient http(sources::user_agent("probe"), {});
    if (!use_discogs_token(http)) {
        std::fputs("set STARFETCH_DISCOGS_TOKEN (a Discogs personal access token)\n", stderr);
        return 2;
    }
    (void)argc;
    std::vector<std::string> notes;
    const auto hits = win::search_releases(http, album, win::Source::Discogs, notes);
    for (const auto& h : hits) {
        std::printf("hit %s: %s - %s (%s) %s | %s %s | art %s\n", h.id.c_str(), h.artist.c_str(), h.title.c_str(),
                    h.date.c_str(), h.format.c_str(), h.label.c_str(), h.catno.c_str(),
                    h.art.empty() ? "none" : h.art.front().url.c_str());
    }
    for (const auto& n : notes) std::printf("note: %s\n", n.c_str());
    if (hits.empty()) {
        std::puts("no hits");
        return 1;
    }
    notes.clear();
    const auto release = win::release_details(http, hits.front(), notes);
    for (const auto& n : notes) std::printf("note: %s\n", n.c_str());
    if (!release) {
        std::puts("release lookup failed");
        return 1;
    }
    std::printf("release %s: \"%s\" by %s, %s, %d tracks on %d disc(s), label %s %s, barcode %s, format %s\n",
                release->id.c_str(), release->title.c_str(), release->artist.c_str(), release->date.c_str(),
                release->track_count, release->disc_count, release->label.c_str(), release->catno.c_str(),
                release->barcode.c_str(), release->format.c_str());
    for (const auto& g : release->genres) std::printf("genre: %s\n", g.c_str());
    for (size_t i = 0; i < release->tracks.size() && i < 5; ++i) {
        const TrackInfo& t = release->tracks[i];
        std::printf("track %d-%d: %s (%d ms)%s%s\n", t.disc, t.number, t.title.c_str(), t.length_ms,
                    t.artist.empty() ? "" : " by ", t.artist.c_str());
    }
    notes.clear();
    win::CoverResult cover;
    const bool got = win::cover_for_release(http, *release, ArtLimits{}, cover, notes);
    for (const auto& n : notes) std::printf("note: %s\n", n.c_str());
    if (!got) {
        std::puts("no cover downloaded");
        return 1;
    }
    std::printf("cover: %dx%d, %zu bytes%s\n", cover.image.width, cover.image.height, cover.image.bytes.size(),
                cover.image.reencoded ? " (re-encoded)" : "");
    return 0;
}

// Which release the tag lookup would pick for files with these titles.
int probe_tags(int argc, wchar_t** argv) {
    using namespace starfetch;
    LocalAlbum album;
    album.artist = win::narrow(argv[2]);
    album.album = win::narrow(argv[3]);
    std::vector<LocalTrack> files;
    for (int i = 4; i < argc; ++i) files.push_back({win::narrow(argv[i]), 0, 0, 0});
    album.track_count = static_cast<int>(files.size());

    win::HttpClient http(sources::user_agent("probe"), {});
    use_discogs_token(http);
    win::ReleaseMatch match;
    std::vector<std::string> notes;
    const bool found = win::find_release(http, album, files, match, notes);
    for (const auto& n : notes) std::printf("note: %s\n", n.c_str());
    if (!found) {
        std::puts("no release found");
        return 1;
    }
    const ReleaseCandidate& r = match.release;
    std::printf("%s: \"%s\" %s %s, %d tracks\n", r.source.c_str(), r.title.c_str(), r.date.c_str(),
                r.country.c_str(), r.track_count);
    for (const auto& g : r.genres) std::printf("genre: %s\n", g.c_str());
    return 0;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
    using namespace starfetch;
    if (argc > 4 && std::wstring_view(argv[1]) == L"--tags") return probe_tags(argc, argv);
    if (argc > 3 && std::wstring_view(argv[1]) == L"--discogs") return probe_discogs(argc, argv);
    if (argc < 3) {
        std::fputs("usage: starfetch_cover_probe <artist> <album> [tracks] [out.jpg]\n", stderr);
        return 2;
    }
    LocalAlbum album;
    album.artist = win::narrow(argv[1]);
    album.album = win::narrow(argv[2]);
    if (argc > 3) album.track_count = _wtoi(argv[3]);

    const win::ComScope com;
    win::HttpClient http(sources::user_agent("probe"), {});
    use_discogs_token(http);
    win::CoverResult result;
    std::vector<std::string> notes;
    const bool found = win::find_cover(http, album, ArtLimits{}, result, notes);
    for (const auto& n : notes) std::printf("note: %s\n", n.c_str());
    if (!found) {
        std::puts("no cover found");
        return 1;
    }
    std::printf("%s: \"%s\" score %.2f, %dx%d, %zu bytes%s\n", result.source.c_str(), result.release_title.c_str(),
                result.score, result.image.width, result.image.height, result.image.bytes.size(),
                result.image.reencoded ? " (re-encoded)" : "");
    if (argc > 4) {
        std::ofstream f(argv[4], std::ios::binary);
        f.write(reinterpret_cast<const char*>(result.image.bytes.data()),
                static_cast<std::streamsize>(result.image.bytes.size()));
    }
    return 0;
}
