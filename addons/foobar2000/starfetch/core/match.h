// Scores how well a fetched release matches the selected files.
#pragma once

#include "model.h"

#include <vector>

namespace starfetch {

// Threshold for picking a release without asking. Just under 0.8 so that an exact title
// and artist with a different track count (digital editions) still passes.
constexpr double kAutoAcceptScore = 0.78;
// Below this a known artist disqualifies the release, whatever the rest scores.
constexpr double kMinArtistSimilarity = 0.7;

// 0..1. Weights: album title 0.5, artist 0.3, track count 0.2.
// Missing local artist or track count -> that part counts as neutral (0.5).
double match_score(const LocalAlbum& local, const ReleaseCandidate& cand);

// Scores all candidates (ReleaseCandidate::source_score untouched) and sorts best first.
struct ScoredCandidate {
    ReleaseCandidate release;
    double score = 0.0;
};
std::vector<ScoredCandidate> rank_releases(const LocalAlbum& local, std::vector<ReleaseCandidate> candidates);

}  // namespace starfetch
