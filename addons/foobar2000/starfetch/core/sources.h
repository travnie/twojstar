// Request URLs and response parsers per web source. No I/O here.
#pragma once

#include "json.h"
#include "model.h"

#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace starfetch::sources {

// MusicBrainz asks for "AppName/version ( contact )".
std::string user_agent(std::string_view version);

// Minimum gap between requests to one host, milliseconds.
int min_interval_ms(std::string_view host);

// Host part of an http(s) URL, lower case.
std::string host_of(std::string_view url);

// http:// -> https:// for hosts known to serve TLS (CAA lists http thumbnail URLs).
std::string prefer_https(std::string_view url);

namespace musicbrainz {
std::string release_search_url(const LocalAlbum& album, int limit);
std::vector<ReleaseCandidate> parse_release_search(const json::Value& root);
// One release with its media, tracks and genres.
std::string release_lookup_url(std::string_view mbid);
std::optional<ReleaseCandidate> parse_release_lookup(const json::Value& root);
}  // namespace musicbrainz

namespace caa {
std::string release_url(std::string_view mbid);
// Front covers only. Sizes are the CAA thumbnail bounds (longest side).
std::vector<ArtCandidate> parse_release(const json::Value& root, int source_rank);
}  // namespace caa

namespace itunes {
std::string album_search_url(const LocalAlbum& album, int limit);
// side > 0 adds an art candidate at side×side.
std::vector<ReleaseCandidate> parse_album_search(const json::Value& root, int art_side, int source_rank);
// Album and its songs by collection ID.
std::string lookup_url(std::string_view id);
std::optional<ReleaseCandidate> parse_lookup(const json::Value& root);
// ".../100x100bb.jpg" -> ".../720x720bb.jpg"; unchanged when the pattern is missing.
std::string resize_art_url(std::string_view url, int side);
}  // namespace itunes

namespace deezer {
std::string album_search_url(const LocalAlbum& album, int limit);
// art_side > 0 adds a candidate rendered by the CDN at exactly side×side.
std::vector<ReleaseCandidate> parse_album_search(const json::Value& root, int art_side, int source_rank);
std::string album_url(std::string_view id);
std::string tracks_url(std::string_view id);
// Album details plus its track list (two requests); nullopt on an API error object.
std::optional<ReleaseCandidate> parse_album(const json::Value& album, const json::Value& tracks);
}  // namespace deezer

// Needs a personal token: the API answers 401 to search and release lookups without one.
// The token travels in a header, never in the URL.
namespace discogs {
// "Authorization: Discogs token=..."; empty when the token has anything but printable ASCII
// (a stray newline must not become a second header).
std::string auth_header(std::string_view token);
std::string search_url(const LocalAlbum& album, int limit);
// Hits carry their cover image when the API gives one.
std::vector<ReleaseCandidate> parse_search(const json::Value& root, int source_rank);
std::string release_url(std::string_view id);
// Release with tracks; art is the primary image. nullopt without a title or tracks.
std::optional<ReleaseCandidate> parse_release(const json::Value& root, int source_rank);
}  // namespace discogs

// Needs a free API key. The key goes in the query string, so core never sees it: the HTTP
// client appends `key_query()` to requests for this host (see HttpClient::set_credential).
// Answers in JSON converted from XML: a single track or tag is an object, not an array;
// numbers are strings; errors come as {"error": N, "message": ...}, sometimes with HTTP 200.
namespace lastfm {
// 32 hexadecimal characters. Anything else is no key, and cannot smuggle "&" into a URL.
bool valid_key(std::string_view key);
// "api_key=<key>", or empty for an unusable key.
std::string key_query(std::string_view key);
// album.getInfo by artist and album (the key is not part of it); empty without an artist.
std::string album_url(const LocalAlbum& album);
// The error code of an error object, 0 for none. 10 and 26 mean the key is refused, 29 a rate
// limit, 6 an unknown album (a quiet miss).
int error_code(const json::Value& root);
// One album with tracks (numbered by rank, all on disc 1), up to three tags as genres and
// art candidates: "extralarge" (300 px) and "mega" (unknown size, often 600-900). nullopt for
// an error object or an album without a name. There are no dates.
std::optional<ReleaseCandidate> parse_album(const json::Value& root, int source_rank);
}  // namespace lastfm

}  // namespace starfetch::sources
