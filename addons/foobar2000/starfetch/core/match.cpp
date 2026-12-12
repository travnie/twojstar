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

// "Daft Punk" and "Daft Punk feat. X" are the same act; "Madonna" and "Rihanna" are not.
bool same_artist(const std::string& local, const std::string& remote, double similarity) {
    if (similarity >= kMinArtistSimilarity) return true;
    const std::string a = text::normalize(local);
    const std::string b = text::normalize(remote);
    if (a.empty() || b.empty()) return false;
    const std::string& shorter = a.size() < b.size() ? a : b;
    const std::string& longer = a.size() < b.size() ? b : a;
    return longer.rfind(shorter + ' ', 0) == 0;  // Whole leading words only.
}

}  // namespace

double match_score(const LocalAlbum& local, const ReleaseCandidate& cand) {
    const double title = text::similarity(local.album, cand.title);
    const bool has_artist = !text::trim(local.artist).empty();
    double artist = has_artist ? text::similarity(local.artist, cand.artist) : 0.5;
    const bool same = has_artist && same_artist(local.artist, cand.artist, artist);
    if (same) artist = std::max(artist, kMinArtistSimilarity);  // "feat." credits must not sink it.
    double score = 0.5 * title + 0.3 * artist + 0.2 * track_count_score(local.track_count, cand.track_count);
    // Title and track count alone ("Greatest Hits", 12) must never pass for another artist.
    if (has_artist && !same) score = std::min(score, kAutoAcceptScore / 2);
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
    // Many editions tie. Prefer the year the files already state, then the earliest release
    // (the original, not whichever reissue the server listed first).
    const auto other_year = [&](const ScoredCandidate& c) {
        return !local.year.empty() && text::year_of(c.release.date) != local.year;
    };
    const auto date_key = [](const std::string& date) {
        if (date.empty()) return std::string("9999");  // Undated last.
        return date.size() < 10 ? date + "-99" : date;  // "2001" after "2001-02-26".
    };
    std::stable_sort(out.begin(), out.end(), [&](const ScoredCandidate& a, const ScoredCandidate& b) {
        if (a.score != b.score) return a.score > b.score;
        if (other_year(a) != other_year(b)) return other_year(b);
        return date_key(a.release.date) < date_key(b.release.date);
    });
    return out;
}

}  // namespace starfetch
