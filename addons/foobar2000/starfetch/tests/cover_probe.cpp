// Manual live check, not run by ctest or CI:
//   starfetch_cover_probe "Artist" "Album" [tracks] [out.jpg]
//   starfetch_cover_probe --tags "Artist" "Album" "Track title"...
#include "../core/sources.h"
#include "../win/cover.h"
#include "../win/lookup.h"
#include "../win/wide.h"

#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <string_view>

namespace {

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
