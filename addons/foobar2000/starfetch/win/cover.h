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

// Art of one chosen release only (Cover Art Archive for MusicBrainz, else the hit's own),
// never another edition's.
bool cover_for_release(HttpClient& http, const ReleaseCandidate& release, const ArtLimits& limits, CoverResult& out,
                       std::vector<std::string>& notes);

// Small cover for previews; empty when the release has none.
std::string thumb_url(const ReleaseCandidate& release);

}  // namespace starfetch::win
