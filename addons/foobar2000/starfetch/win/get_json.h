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
            const bool token_refused = r.status == 401 && host == "api.discogs.com";
            notes.push_back(host + ": " + r.error + (token_refused ? " (token rejected, check Preferences > Tools > Starfetch)" : ""));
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

}  // namespace starfetch::win
