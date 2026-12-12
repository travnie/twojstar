// Text helpers for matching and URL building. UTF-8 throughout.
#pragma once

#include <string>
#include <string_view>
#include <vector>

namespace starfetch::text {

// RFC 3986 percent-encoding; unreserved characters kept.
std::string url_encode(std::string_view in);

// Escapes Lucene special characters for MusicBrainz search queries.
std::string lucene_escape(std::string_view in);

// Comparison key: ASCII, Latin, Greek and Cyrillic lowercased, Latin diacritics folded,
// punctuation -> space, "&" -> "and", spaces collapsed, leading "the " dropped.
std::string normalize(std::string_view in);

// Drops trailing bracketed qualifiers: "Album (Remastered 2011) [Deluxe]" -> "Album".
std::string strip_qualifiers(std::string_view in);

// 0..1, normalized Levenshtein on normalize()d input; best of raw and qualifier-stripped.
double similarity(std::string_view a, std::string_view b);

std::string trim(std::string_view in);

// Year (first 4 digits) from "2001-02-26", "2001", "2001-03-12T08:00:00Z"; empty if none.
std::string year_of(std::string_view date);

// Splits "3/12" or "3" into number and optional total.
struct NumberOf {
    int number = 0;
    int total = 0;
};
NumberOf parse_number_of(std::string_view in);

std::vector<std::string> split(std::string_view in, char sep);

}  // namespace starfetch::text
