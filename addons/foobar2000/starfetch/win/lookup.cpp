#include "lookup.h"

#include "get_json.h"
#include "match.h"

#include <functional>
#include <optional>

namespace starfetch::win {

namespace {

constexpr int kSearchLimit = 10;
constexpr int kReleasesPerSource = 3;  // Editions whose track lists are compared.

using Fetch = std::function<std::optional<ReleaseCandidate>(const ReleaseCandidate&)>;

bool fits(std::optional<ReleaseCandidate> release, const std::vector<LocalTrack>& local, ReleaseMatch& out) {
    if (!release) return false;
    std::vector<int> map = map_tracks(local, release->tracks);
    if (map.empty()) return false;
    out.release = std::move(*release);
    out.tracks = std::move(map);
    return true;
}

// Compares the best few candidates. When the search has no dates (Deezer), all their
// details are read first, so the file's year and the release age still decide.
bool best_of(HttpClient& http, const LocalAlbum& album, std::vector<ReleaseCandidate> found,
             const std::vector<LocalTrack>& local, const Fetch& details, bool dated_search, ReleaseMatch& out,
             bool& mismatch) {
    std::vector<ReleaseCandidate> top;
    for (auto& c : rank_releases(album, std::move(found))) {
        if (c.score < kAutoAcceptScore || top.size() == kReleasesPerSource) break;
        top.push_back(std::move(c.release));
    }
    if (!dated_search) {
        std::vector<ReleaseCandidate> detailed;
        for (const auto& c : top) {
            if (http.is_cancelled()) return false;
            if (auto release = details(c)) detailed.push_back(std::move(*release));
        }
        top.clear();
        for (auto& c : rank_releases(album, std::move(detailed))) top.push_back(std::move(c.release));
    }
    for (auto& c : top) {
        if (http.is_cancelled()) break;
        std::optional<ReleaseCandidate> release = dated_search ? details(c) : std::optional(std::move(c));
        if (release) mismatch = true;
        if (fits(std::move(release), local, out)) return true;
    }
    return false;
}

}  // namespace

bool find_release(HttpClient& http, const LocalAlbum& album, const std::vector<LocalTrack>& local, ReleaseMatch& out,
                  std::vector<std::string>& notes) {
    auto musicbrainz = [&](const std::string& mbid) -> std::optional<ReleaseCandidate> {
        const auto json = get_json(http, sources::musicbrainz::release_lookup_url(mbid), notes);
        if (!json) return std::nullopt;
        return sources::musicbrainz::parse_release_lookup(*json);
    };

    // An ID in the tags names the edition and stays in the file. Fields from any other
    // edition must not end up next to it, so this release or nothing.
    if (!album.mb_album_id.empty()) {
        auto release = musicbrainz(album.mb_album_id);
        const bool fetched = release.has_value();
        if (fits(std::move(release), local, out)) return true;
        notes.push_back(fetched ? "tracks do not match the MusicBrainz release in the tags"
                                : "the MusicBrainz release in the tags could not be fetched");
        return false;
    }

    bool mismatch = false;
    if (const auto found = get_json(http, sources::musicbrainz::release_search_url(album, kSearchLimit), notes)) {
        const Fetch details = [&](const ReleaseCandidate& c) { return musicbrainz(c.id); };
        if (best_of(http, album, sources::musicbrainz::parse_release_search(*found), local, details, true, out, mismatch))
            return true;
    }
    if (http.is_cancelled()) return false;

    if (const auto found = get_json(http, sources::itunes::album_search_url(album, kSearchLimit), notes)) {
        const Fetch details = [&](const ReleaseCandidate& c) -> std::optional<ReleaseCandidate> {
            const auto json = get_json(http, sources::itunes::lookup_url(c.id), notes);
            if (!json) return std::nullopt;
            return sources::itunes::parse_lookup(*json);
        };
        if (best_of(http, album, sources::itunes::parse_album_search(*found, 0, 1), local, details, true, out, mismatch))
            return true;
    }
    if (http.is_cancelled()) return false;

    if (const auto found = get_json(http, sources::deezer::album_search_url(album, kSearchLimit), notes)) {
        const Fetch details = [&](const ReleaseCandidate& c) -> std::optional<ReleaseCandidate> {
            const auto info = get_json(http, sources::deezer::album_url(c.id), notes);
            if (!info) return std::nullopt;
            const auto tracks = get_json(http, sources::deezer::tracks_url(c.id), notes);
            if (!tracks) return std::nullopt;
            return sources::deezer::parse_album(*info, *tracks);
        };
        if (best_of(http, album, sources::deezer::parse_album_search(*found, 0, 2), local, details, false, out, mismatch))
            return true;
    }
    if (mismatch) notes.push_back("no edition's track list matches these files");
    return false;
}

}  // namespace starfetch::win
