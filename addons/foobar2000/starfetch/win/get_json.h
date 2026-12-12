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
        if (!(missing_is_normal && r.status == 404)) notes.push_back(sources::host_of(url) + ": " + r.error);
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
