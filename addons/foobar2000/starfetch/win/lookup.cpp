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

const char* source_name(Source source) {
    switch (source) {
        case Source::MusicBrainz: return "MusicBrainz";
        case Source::ITunes: return "iTunes";
        case Source::Deezer: return "Deezer";
        case Source::Discogs: return "Discogs";
        case Source::LastFm: return "Last.fm";
    }
    return "?";
}

std::vector<Source> sources_to_try(const HttpClient& http) {
    std::vector<Source> order = {Source::MusicBrainz, Source::ITunes, Source::Deezer};
    if (http.has_credential("api.discogs.com")) order.push_back(Source::Discogs);
    if (http.has_credential("ws.audioscrobbler.com")) order.push_back(Source::LastFm);
    return order;
}

std::vector<ReleaseCandidate> search_releases(HttpClient& http, const LocalAlbum& album, Source source,
                                              std::vector<std::string>& notes) {
    if (source == Source::LastFm) {
        // No search worth the name: album.getInfo takes artist and album and returns the
        // whole album, so the one hit is already detailed. Unknown album = no hits.
        const std::string url = sources::lastfm::album_url(album);
        if (url.empty()) return {};
        const auto found = get_lastfm_json(http, url, notes);
        const auto parsed = found ? sources::lastfm::parse_album(*found, 4) : std::nullopt;
        return parsed ? std::vector<ReleaseCandidate>{*parsed} : std::vector<ReleaseCandidate>{};
    }
    std::string url;
    switch (source) {
        case Source::MusicBrainz: url = sources::musicbrainz::release_search_url(album, kSearchLimit); break;
        case Source::ITunes: url = sources::itunes::album_search_url(album, kSearchLimit); break;
        case Source::Deezer: url = sources::deezer::album_search_url(album, kSearchLimit); break;
        case Source::Discogs: url = sources::discogs::search_url(album, kSearchLimit); break;
        case Source::LastFm: break;
    }
    const auto found = get_json(http, url, notes);
    if (!found) return {};
    const int side = ArtLimits{}.max_side;
    switch (source) {
        case Source::MusicBrainz: return sources::musicbrainz::parse_release_search(*found);
        case Source::ITunes: return sources::itunes::parse_album_search(*found, side, 1);
        case Source::Deezer: return sources::deezer::parse_album_search(*found, side, 2);
        case Source::Discogs: return sources::discogs::parse_search(*found, 3);
        case Source::LastFm: break;
    }
    return {};
}

std::optional<ReleaseCandidate> release_details(HttpClient& http, const ReleaseCandidate& hit,
                                                std::vector<std::string>& notes) {
    std::optional<ReleaseCandidate> out;
    if (hit.source == "musicbrainz") {
        if (const auto json = get_json(http, sources::musicbrainz::release_lookup_url(hit.id), notes))
            out = sources::musicbrainz::parse_release_lookup(*json);
    } else if (hit.source == "itunes") {
        if (const auto json = get_json(http, sources::itunes::lookup_url(hit.id), notes))
            out = sources::itunes::parse_lookup(*json);
    } else if (hit.source == "deezer") {
        const auto info = get_json(http, sources::deezer::album_url(hit.id), notes);
        if (!info) return std::nullopt;
        if (const auto tracks = get_json(http, sources::deezer::tracks_url(hit.id), notes))
            out = sources::deezer::parse_album(*info, *tracks);
    } else if (hit.source == "discogs") {
        if (const auto json = get_json(http, sources::discogs::release_url(hit.id), notes))
            out = sources::discogs::parse_release(*json, 3);
    } else if (hit.source == "lastfm") {
        out = hit;  // The search answer was the whole album: nothing more to ask.
    }
    // The search hit's cover wins; a release lookup's own image stands in when the hit had none.
    if (out && !hit.art.empty()) out->art = hit.art;
    return out;
}

bool find_release(HttpClient& http, const LocalAlbum& album, const std::vector<LocalTrack>& local, ReleaseMatch& out,
                  std::vector<std::string>& notes) {
    const Fetch details = [&](const ReleaseCandidate& hit) { return release_details(http, hit, notes); };

    // An ID in the tags names the edition and stays in the file. Fields from any other
    // edition must not end up next to it, so this release or nothing.
    if (!album.mb_album_id.empty()) {
        ReleaseCandidate tagged;
        tagged.source = "musicbrainz";
        tagged.id = album.mb_album_id;
        auto release = details(tagged);
        const bool fetched = release.has_value();
        if (fits(std::move(release), local, out)) return true;
        notes.push_back(fetched ? "tracks do not match the MusicBrainz release in the tags"
                                : "the MusicBrainz release in the tags could not be fetched");
        return false;
    }

    bool mismatch = false;
    for (const Source source : sources_to_try(http)) {
        if (http.is_cancelled()) return false;
        if (best_of(http, album, search_releases(http, album, source, notes), local, details,
                    source != Source::Deezer && source != Source::LastFm, out, mismatch))
            return true;
    }
    if (mismatch) notes.push_back("no edition's track list matches these files");
    return false;
}

}  // namespace starfetch::win
