// GET + parse, with one note per problem.
#pragma once

#include "http.h"
#include "json.h"
#include "sources.h"

#include <optional>
#include <string>
#include <vector>

namespace starfetch::win {

inline std::optional<json::Value> get_json(HttpClient& http, const std::string& url, std::vector<std::string>& notes,
                                           bool missing_is_normal = false) {
    const HttpResponse r = http.get(url, "Accept: application/json");
    if (!r.ok()) {
        if (!(missing_is_normal && r.status == 404)) {
            const std::string host = sources::host_of(url);
            // The keyed sources say "no" with 401 (Discogs) or 403 (Last.fm) when the key is wrong.
            const bool key_refused = (r.status == 401 && host == "api.discogs.com") ||
                                     (r.status == 403 && host == "ws.audioscrobbler.com");
            notes.push_back(host + ": " + r.error + (key_refused ? " (key rejected, check Preferences > Tools > Starfetch)" : ""));
        }
        return std::nullopt;
    }
    auto parsed = json::parse(r.body);
    if (!parsed.value) {
        notes.push_back(sources::host_of(url) + ": invalid JSON (" + parsed.error + ")");
        return std::nullopt;
    }
    return std::move(parsed.value);
}

// Last.fm reports its errors in the body, sometimes with HTTP 200: nothing comes back for
// those, and the ones worth knowing about get a note. An unknown album is a quiet miss.
inline std::optional<json::Value> get_lastfm_json(HttpClient& http, const std::string& url,
                                                  std::vector<std::string>& notes) {
    auto found = get_json(http, url, notes, true);
    if (!found) return std::nullopt;
    const int code = sources::lastfm::error_code(*found);
    if (code == 0) return found;
    const std::string host = "ws.audioscrobbler.com: ";
    if (code == 10 || code == 26) {
        notes.push_back(host + "key rejected, check Preferences > Tools > Starfetch");
    } else if (code == 29) {
        notes.push_back(host + "rate limit exceeded");
    } else if (code != 6 && code != 7) {
        notes.push_back(host + "error " + std::to_string(code));
    }
    return std::nullopt;
}

}  // namespace starfetch::win
