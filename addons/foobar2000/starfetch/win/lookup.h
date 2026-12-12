// Finds the release whose track list fits the local files.
#pragma once

#include "http.h"
#include "tagging.h"

#include <string>
#include <vector>

namespace starfetch::win {

struct ReleaseMatch {
    ReleaseCandidate release;
    std::vector<int> tracks;  // Release track index per local file.
};

// MusicBrainz (by ID from the tags, else search), then iTunes, then Deezer. A candidate
// counts only when its title and artist match and every local file maps to one of its tracks.
bool find_release(HttpClient& http, const LocalAlbum& album, const std::vector<LocalTrack>& local, ReleaseMatch& out,
                  std::vector<std::string>& notes);

}  // namespace starfetch::win
