// Finds one front cover for an album across the keyless sources.
#pragma once

#include "http.h"
#include "image.h"
#include "model.h"

#include <string>
#include <vector>

namespace starfetch::win {

struct CoverResult {
    FittedImage image;
    std::string source;         // "caa", "itunes", "deezer".
    std::string release_title;  // As the source names it.
    double score = 0.0;         // Match score of the release it came from.
};

// Sources are tried in order (Cover Art Archive, iTunes, Deezer) and the next one is only
// queried when the previous yields nothing usable. `notes` receives one line per problem.
// Requires COM on the calling thread.
bool find_cover(HttpClient& http, const LocalAlbum& album, const ArtLimits& limits, CoverResult& out,
                std::vector<std::string>& notes);

}  // namespace starfetch::win
