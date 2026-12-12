// Source-neutral release data.
#pragma once

#include "art_policy.h"

#include <string>
#include <vector>

namespace starfetch {

struct TrackInfo {
    std::string title;
    std::string artist;
    std::string isrc;
    std::string recording_id;  // MusicBrainz recording MBID.
    std::string artist_id;     // MusicBrainz artist MBID (first credit).
    std::string media;         // Format of the medium it is on (MusicBrainz only).
    int disc = 1;
    int number = 0;
    int disc_tracks = 0;  // Tracks on the same medium.
    int length_ms = 0;
};

struct ReleaseCandidate {
    std::string source;  // "musicbrainz", "itunes", "deezer", "discogs".
    std::string id;      // Source-specific release ID.
    std::string title;
    std::string artist;
    std::string artist_id;
    std::string date;
    std::string country;
    std::string label;
    std::string catno;
    std::string barcode;
    std::string format;  // "CD", "2×Vinyl", "Digital Media".
    std::vector<std::string> genres;
    std::string release_group_id;
    int track_count = 0;
    int disc_count = 0;
    int source_score = 0;  // Source's own relevance, 0-100 where given.
    std::vector<TrackInfo> tracks;    // Empty until a detail lookup.
    std::vector<ArtCandidate> art;
};

// What the selected files say about their album.
struct LocalAlbum {
    std::string artist;
    std::string album;
    int track_count = 0;  // Files in the group, or TOTALTRACKS when larger.
    std::string mb_album_id;
    std::string year;
};

}  // namespace starfetch
