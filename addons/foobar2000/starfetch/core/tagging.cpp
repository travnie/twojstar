#include "tagging.h"

#include "text.h"

#include <cctype>
#include <cstdlib>
#include <tuple>

namespace starfetch {

namespace {

constexpr double kSameTitle = 0.85;  // Enough to identify a track on its own.
constexpr double kLikeTitle = 0.6;   // Enough to confirm a matching track number.
constexpr int kLengthSlackMs = 5000;

int length_gap(const LocalTrack& a, const TrackInfo& b) {
    if (a.length_ms <= 0 || b.length_ms <= 0) return -1;  // Unknown.
    return std::abs(a.length_ms - b.length_ms);
}

bool same_position(const LocalTrack& a, const TrackInfo& b) {
    return a.number > 0 && a.number == b.number && (a.disc == 0 || a.disc == b.disc);
}

// "!!!" normalizes to nothing: such titles are compared as written.
bool same_title(const std::string& a, const std::string& b) {
    const std::string key = text::normalize(a);
    return key.empty() ? text::trim(a) == text::trim(b) : key == text::normalize(b);
}

void add(TagMap& tags, const char* field, const std::string& value) {
    if (!value.empty()) tags[field] = {value};
}

}  // namespace

void fill_from_filename(LocalTrack& track, std::string_view stem) {
    size_t i = 0;
    while (i < stem.size() && std::isdigit(static_cast<unsigned char>(stem[i]))) ++i;
    const size_t digits = i;
    while (i < stem.size() && (stem[i] == ' ' || stem[i] == '.' || stem[i] == '-' || stem[i] == '_')) ++i;
    // "03 - Title" has a number; "1979" or "99Luftballons" is a title.
    const bool numbered = digits > 0 && digits <= 3 && i > digits && i < stem.size();
    if (track.number == 0 && numbered) track.number = std::atoi(std::string(stem.substr(0, digits)).c_str());
    if (text::trim(track.title).empty()) track.title = text::trim(stem.substr(numbered ? i : 0));
}

std::vector<int> map_tracks(const std::vector<LocalTrack>& local, const std::vector<TrackInfo>& remote,
                            bool keep_partial) {
    std::vector<int> map(local.size(), -1);
    std::vector<bool> used(remote.size(), false);
    auto take = [&](size_t l, size_t r) {
        map[l] = static_cast<int>(r);
        used[r] = true;
    };

    // Titles first, so renumbered files still land on the right track. Exact titles are
    // taken before close ones ("Song Part 1" / "Song Part 2"); position and length only
    // tell apart equally good titles ("Intro", reprises).
    for (const bool exact : {true, false}) {
        for (size_t l = 0; l < local.size(); ++l) {
            if (map[l] >= 0 || text::trim(local[l].title).empty()) continue;
            int best = -1;
            std::tuple<double, bool, bool> best_rank;
            for (size_t r = 0; r < remote.size(); ++r) {
                if (used[r]) continue;
                if (exact && !same_title(local[l].title, remote[r].title)) continue;
                const double title = text::similarity(local[l].title, remote[r].title);
                if (title < kSameTitle) continue;
                const int gap = length_gap(local[l], remote[r]);
                const std::tuple rank{title, same_position(local[l], remote[r]), gap >= 0 && gap <= kLengthSlackMs};
                if (best < 0 || rank > best_rank) {
                    best_rank = rank;
                    best = static_cast<int>(r);
                }
            }
            if (best >= 0) take(l, static_cast<size_t>(best));
        }
    }

    // Then position, confirmed by length or a similar title.
    for (size_t l = 0; l < local.size(); ++l) {
        if (map[l] >= 0) continue;
        for (size_t r = 0; r < remote.size(); ++r) {
            if (used[r] || !same_position(local[l], remote[r])) continue;
            const int gap = length_gap(local[l], remote[r]);
            const bool like = !text::trim(local[l].title).empty() &&
                              text::similarity(local[l].title, remote[r].title) >= kLikeTitle;
            if (like || (gap >= 0 && gap <= kLengthSlackMs)) {
                take(l, r);
                break;
            }
        }
    }

    for (const int index : map) {
        if (index < 0 && !keep_partial) return {};
    }
    return map;
}

TagMap release_tags(const ReleaseCandidate& release) {
    TagMap tags;
    add(tags, "ALBUM", release.title);
    add(tags, "ALBUM ARTIST", release.artist);
    add(tags, "DATE", release.date);
    if (!release.genres.empty()) tags["GENRE"] = release.genres;
    add(tags, "LABEL", release.label);
    add(tags, "CATALOGNUMBER", release.catno);
    add(tags, "BARCODE", release.barcode);
    if (release.disc_count > 0) add(tags, "TOTALDISCS", std::to_string(release.disc_count));
    // Store catalogues know a storefront and a download, not an edition.
    if (release.source == "musicbrainz") {
        add(tags, "RELEASECOUNTRY", release.country);
        add(tags, "MUSICBRAINZ_ALBUMID", release.id);
        add(tags, "MUSICBRAINZ_RELEASEGROUPID", release.release_group_id);
        add(tags, "MUSICBRAINZ_ALBUMARTISTID", release.artist_id);
    }
    return tags;
}

TagMap track_tags(const ReleaseCandidate& release, const TrackInfo& track) {
    TagMap tags;
    add(tags, "TITLE", track.title);
    add(tags, "ARTIST", track.artist.empty() ? release.artist : track.artist);
    if (track.number > 0) add(tags, "TRACKNUMBER", std::to_string(track.number));
    if (track.disc_tracks > 0) add(tags, "TOTALTRACKS", std::to_string(track.disc_tracks));
    add(tags, "DISCNUMBER", std::to_string(track.disc));
    add(tags, "ISRC", track.isrc);
    if (release.source == "musicbrainz") {
        add(tags, "MEDIA", track.media);
        add(tags, "MUSICBRAINZ_TRACKID", track.recording_id);
        add(tags, "MUSICBRAINZ_ARTISTID", track.artist_id);
    }
    return tags;
}

}  // namespace starfetch
