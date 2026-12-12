// Turning a release into tags, and matching local files to its tracks.
#pragma once

#include "field_policy.h"
#include "model.h"

#include <string>
#include <string_view>
#include <vector>

namespace starfetch {

// What one file says about itself. 0 / empty = unknown.
struct LocalTrack {
    std::string title;
    int disc = 0;
    int number = 0;
    int length_ms = 0;
};

// Fills a missing title and number from a file name such as "03 - Aerodynamic".
void fill_from_filename(LocalTrack& track, std::string_view stem);

// Release track index for every local file, in order. Empty when any file stays unmatched:
// a half-matching release is most likely the wrong edition. With `keep_partial` (for showing
// a choice to the user) unmatched files are -1 instead.
std::vector<int> map_tracks(const std::vector<LocalTrack>& local, const std::vector<TrackInfo>& remote,
                            bool keep_partial = false);

// Album-level and track-level values, keyed by the names in known_fields().
TagMap release_tags(const ReleaseCandidate& release);
TagMap track_tags(const ReleaseCandidate& release, const TrackInfo& track);

}  // namespace starfetch
