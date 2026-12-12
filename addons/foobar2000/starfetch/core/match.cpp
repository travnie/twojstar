#include "match.h"

#include "text.h"

#include <algorithm>
#include <cstdlib>

namespace starfetch {

namespace {

double track_count_score(int local, int remote) {
    if (local <= 0 || remote <= 0) return 0.5;
    const int diff = std::abs(local - remote);
    if (diff == 0) return 1.0;
    // A partial selection of a bigger release is common: mild penalty.
    if (local < remote) return 0.6;
    return diff == 1 ? 0.4 : 0.0;
}

}  // namespace

double match_score(const LocalAlbum& local, const ReleaseCandidate& cand) {
    const double title = text::similarity(local.album, cand.title);
    const double artist = text::trim(local.artist).empty() ? 0.5 : text::similarity(local.artist, cand.artist);
    double score = 0.5 * title + 0.3 * artist + 0.2 * track_count_score(local.track_count, cand.track_count);
    if (!local.mb_album_id.empty() && cand.source == "musicbrainz" && cand.id == local.mb_album_id) score = 1.0;
    return score;
}

std::vector<ScoredCandidate> rank_releases(const LocalAlbum& local, std::vector<ReleaseCandidate> candidates) {
    std::vector<ScoredCandidate> out;
    out.reserve(candidates.size());
    for (auto& c : candidates) {
        const double s = match_score(local, c);
        out.push_back({std::move(c), s});
    }
    std::stable_sort(out.begin(), out.end(), [](const ScoredCandidate& a, const ScoredCandidate& b) {
        return a.score > b.score;
    });
    return out;
}

}  // namespace starfetch
