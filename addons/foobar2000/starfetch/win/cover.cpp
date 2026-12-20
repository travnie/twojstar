#include "cover.h"

#include "get_json.h"
#include "match.h"

#include <algorithm>

namespace starfetch::win {

namespace {

constexpr int kSearchLimit = 10;
constexpr int kReleasesPerSource = 3;  // Editions tried before moving on.

// Declared sizes are only promises (CAA "500" of a 350 px scan is 350 px), so the decoded
// size decides. A small image is remembered in `fallback` and the search goes on.
bool download(HttpClient& http, const std::vector<ArtCandidate>& candidates, const ArtLimits& limits,
              const std::string& title, double score, CoverResult& out, CoverResult& fallback,
              std::vector<std::string>& notes) {
    for (const auto& c : rank_candidates(candidates, limits)) {
        if (http.is_cancelled()) return false;
        const HttpResponse r = http.get(c.url);
        if (!r.ok()) {
            notes.push_back(c.source + " image: " + r.error);
            continue;
        }
        std::string error;
        CoverResult got;
        if (!fit_image(r.body.data(), r.body.size(), limits, got.image, error)) {
            notes.push_back(c.source + " image: " + error);
            continue;
        }
        got.source = c.source;
        got.release_title = title;
        got.score = score;
        const int side = std::max(got.image.width, got.image.height);
        if (side >= limits.preferred_min_side) {
            out = std::move(got);
            return true;
        }
        // Too small: keep it in reserve and try the next candidate, which may be a larger size.
        if (side > std::max(fallback.image.width, fallback.image.height)) fallback = std::move(got);
    }
    return false;
}

bool from_musicbrainz(HttpClient& http, const LocalAlbum& album, const ArtLimits& limits, CoverResult& out,
                      CoverResult& fallback, std::vector<std::string>& notes) {
    auto try_release = [&](const std::string& mbid, const std::string& title, double score) {
        const auto art = get_json(http, sources::caa::release_url(mbid), notes, true);
        return art && download(http, sources::caa::parse_release(*art, 0), limits, title, score, out, fallback,
                               notes);
    };
    // An ID already in the tags names the exact edition: no search needed.
    if (!album.mb_album_id.empty() && try_release(album.mb_album_id, album.album, 1.0)) return true;

    const auto found = get_json(http, sources::musicbrainz::release_search_url(album, kSearchLimit), notes);
    if (!found) return false;
    int tried = 0;
    for (const auto& c : rank_releases(album, sources::musicbrainz::parse_release_search(*found))) {
        if (c.score < kAutoAcceptScore || tried == kReleasesPerSource || http.is_cancelled()) break;
        ++tried;
        if (try_release(c.release.id, c.release.title, c.score)) return true;
    }
    return false;
}

bool from_releases(HttpClient& http, const LocalAlbum& album, std::vector<ReleaseCandidate> releases,
                   const ArtLimits& limits, CoverResult& out, CoverResult& fallback,
                   std::vector<std::string>& notes) {
    int tried = 0;
    for (const auto& c : rank_releases(album, std::move(releases))) {
        if (c.score < kAutoAcceptScore || tried == kReleasesPerSource || http.is_cancelled()) break;
        ++tried;
        if (download(http, c.release.art, limits, c.release.title, c.score, out, fallback, notes)) return true;
    }
    return false;
}

}  // namespace

bool find_cover(HttpClient& http, const LocalAlbum& album, const ArtLimits& limits, CoverResult& out,
                std::vector<std::string>& notes) {
    out = {};
    CoverResult small;
    if (from_musicbrainz(http, album, limits, out, small, notes)) return true;

    if (!http.is_cancelled()) {
        if (const auto found = get_json(http, sources::itunes::album_search_url(album, kSearchLimit), notes)) {
            auto releases = sources::itunes::parse_album_search(*found, limits.max_side, 1);
            if (from_releases(http, album, std::move(releases), limits, out, small, notes)) return true;
        }
    }
    if (!http.is_cancelled()) {
        if (const auto found = get_json(http, sources::deezer::album_search_url(album, kSearchLimit), notes)) {
            auto releases = sources::deezer::parse_album_search(*found, limits.max_side, 2);
            if (from_releases(http, album, std::move(releases), limits, out, small, notes)) return true;
        }
    }
    // Keyed fallback, only with a token: the keyless sources had their chance first.
    if (!http.is_cancelled() && http.has_credential("api.discogs.com")) {
        if (const auto found = get_json(http, sources::discogs::search_url(album, kSearchLimit), notes)) {
            auto releases = sources::discogs::parse_search(*found, 3);
            if (from_releases(http, album, std::move(releases), limits, out, small, notes)) return true;
        }
    }
    if (!http.is_cancelled() && http.has_credential("ws.audioscrobbler.com")) {
        const std::string url = sources::lastfm::album_url(album);
        if (const auto found = url.empty() ? std::nullopt : get_lastfm_json(http, url, notes)) {
            std::vector<ReleaseCandidate> releases;
            if (auto parsed = sources::lastfm::parse_album(*found, 4)) releases.push_back(std::move(*parsed));
            if (from_releases(http, album, std::move(releases), limits, out, small, notes)) return true;
        }
    }
    if (http.is_cancelled() || small.image.bytes.empty()) return false;
    out = std::move(small);
    return true;
}

bool cover_for_release(HttpClient& http, const ReleaseCandidate& release, const ArtLimits& limits, CoverResult& out,
                       std::vector<std::string>& notes) {
    out = {};
    CoverResult small;
    std::vector<ArtCandidate> art = release.art;
    if (release.source == "musicbrainz") {
        const auto json = get_json(http, sources::caa::release_url(release.id), notes, true);
        art = json ? sources::caa::parse_release(*json, 0) : std::vector<ArtCandidate>{};
    }
    if (download(http, art, limits, release.title, 1.0, out, small, notes)) return true;
    if (http.is_cancelled() || small.image.bytes.empty()) return false;
    out = std::move(small);
    return true;
}

std::string thumb_url(const ReleaseCandidate& release) {
    if (release.source == "musicbrainz") return sources::caa::release_url(release.id) + "/front-250";
    return release.art.empty() ? std::string() : release.art.front().thumb_url;
}

}  // namespace starfetch::win
