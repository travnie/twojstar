// Finds the release whose track list fits the local files.
#pragma once

#include "http.h"
#include "tagging.h"

#include <optional>
#include <string>
#include <vector>

namespace starfetch::win {

struct ReleaseMatch {
    ReleaseCandidate release;
    std::vector<int> tracks;  // Release track index per local file.
};

enum class Source { MusicBrainz, ITunes, Deezer, Discogs };

// The sources to try, in order: the keyless three, then Discogs when the client holds its token.
std::vector<Source> sources_to_try(const HttpClient& http);

// Search hits of one source, unranked and without track lists. iTunes, Deezer and Discogs
// hits carry their cover art candidates.
std::vector<ReleaseCandidate> search_releases(HttpClient& http, const LocalAlbum& album, Source source,
                                              std::vector<std::string>& notes);

// The hit ("source" and "id" are enough) with tracks and full details; keeps its art.
std::optional<ReleaseCandidate> release_details(HttpClient& http, const ReleaseCandidate& hit,
                                                std::vector<std::string>& notes);

// MusicBrainz (by ID from the tags, else search), then iTunes, Deezer and Discogs. A candidate
// counts only when its title and artist match and every local file maps to one of its tracks.
bool find_release(HttpClient& http, const LocalAlbum& album, const std::vector<LocalTrack>& local, ReleaseMatch& out,
                  std::vector<std::string>& notes);

}  // namespace starfetch::win
