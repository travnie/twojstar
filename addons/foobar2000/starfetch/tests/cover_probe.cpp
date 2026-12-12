// Manual live check, not run by ctest or CI:
//   starfetch_cover_probe "Artist" "Album" [tracks] [out.jpg]
#include "../core/sources.h"
#include "../win/cover.h"
#include "../win/wide.h"

#include <cstdio>
#include <cstdlib>
#include <fstream>

int wmain(int argc, wchar_t** argv) {
    using namespace starfetch;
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
