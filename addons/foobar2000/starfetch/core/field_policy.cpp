#include "field_policy.h"

#include "text.h"

#include <algorithm>
#include <set>

namespace starfetch {

const std::vector<FieldInfo>& known_fields() {
    static const std::vector<FieldInfo> fields = {
        {"ARTIST", "Artist", true},
        {"ALBUM ARTIST", "Album artist", true},
        {"ALBUM", "Album", true},
        {"TITLE", "Title", true},
        {"TRACKNUMBER", "Track number", true},
        {"TOTALTRACKS", "Total tracks", true},
        {"DISCNUMBER", "Disc number", true},
        {"TOTALDISCS", "Total discs", true},
        {"DATE", "Date / year", true},
        {"GENRE", "Genre", true},
        {"LABEL", "Label", false},
        {"CATALOGNUMBER", "Catalog number", false},
        {"BARCODE", "Barcode", false},
        {"RELEASECOUNTRY", "Release country", false},
        {"MEDIA", "Media format", false},
        {"ISRC", "ISRC", false},
        {"MUSICBRAINZ_ALBUMID", "MusicBrainz release ID", false},
        {"MUSICBRAINZ_ALBUMARTISTID", "MusicBrainz album artist ID", false},
        {"MUSICBRAINZ_RELEASEGROUPID", "MusicBrainz release group ID", false},
        {"MUSICBRAINZ_TRACKID", "MusicBrainz recording ID", false},
        {"MUSICBRAINZ_ARTISTID", "MusicBrainz artist ID", false},
    };
    return fields;
}

std::string serialize_fields(const std::vector<std::string>& fields) {
    std::string out;
    for (const auto& f : fields) {
        if (f.empty()) continue;
        if (!out.empty()) out += ';';
        out += f;
    }
    return out;
}

std::vector<std::string> parse_fields(std::string_view stored) {
    std::vector<std::string> out;
    std::set<std::string> seen;
    for (auto& part : text::split(stored, ';')) {
        std::string f = text::trim(part);
        std::transform(f.begin(), f.end(), f.begin(), [](char c) {
            return (c >= 'a' && c <= 'z') ? static_cast<char>(c - 32) : c;
        });
        if (!f.empty() && seen.insert(f).second) out.push_back(std::move(f));
    }
    return out;
}

std::vector<std::string> default_fields() {
    std::vector<std::string> out;
    for (const auto& f : known_fields()) {
        if (f.default_on) out.emplace_back(f.name);
    }
    return out;
}

std::vector<std::string> only_known(std::vector<std::string> fields) {
    const auto& known = known_fields();
    std::erase_if(fields, [&](const std::string& field) {
        return std::none_of(known.begin(), known.end(), [&](const FieldInfo& f) { return field == f.name; });
    });
    return fields;
}

bool has_value(const TagMap& tags, const std::string& field) {
    const auto it = tags.find(field);
    if (it == tags.end()) return false;
    return std::any_of(it->second.begin(), it->second.end(),
                       [](const std::string& v) { return !text::trim(v).empty(); });
}

namespace {

// What may be written for a field: trimmed, without blanks and repeats.
std::vector<std::string> cleaned(const TagMap& fetched, const std::string& field) {
    std::vector<std::string> values;
    const auto src = fetched.find(field);
    if (src == fetched.end()) return values;
    for (const auto& v : src->second) {
        std::string t = text::trim(v);
        if (!t.empty() && std::find(values.begin(), values.end(), t) == values.end()) values.push_back(std::move(t));
    }
    return values;
}

}  // namespace

TagMap plan_changes(const TagMap& current, const TagMap& fetched, const FieldPolicy& policy) {
    TagMap out;
    for (const auto& field : policy.enabled) {
        // A stale or hand-edited setting must not write fields outside the supported list.
        const auto& known = known_fields();
        if (std::none_of(known.begin(), known.end(), [&](const FieldInfo& f) { return field == f.name; })) continue;
        std::vector<std::string> values = cleaned(fetched, field);
        if (values.empty()) continue;
        if (has_value(current, field)) {
            if (policy.skip_existing) continue;
            if (current.at(field) == values) continue;
        }
        out.emplace(field, std::move(values));
    }
    return out;
}

bool names_another_release(const TagMap& current, const std::string& seen) {
    const std::vector<std::string> ids = cleaned(current, "MUSICBRAINZ_ALBUMID");
    return std::any_of(ids.begin(), ids.end(), [&](const std::string& id) { return id != seen; });
}

TagMap plan_writes(const TagMap& current, const TagMap& fetched, const FieldPolicy& policy, bool replace_edition) {
    TagMap out = plan_changes(current, fetched, policy);
    if (!replace_edition) return out;
    for (const char* field : {"MUSICBRAINZ_ALBUMID", "MUSICBRAINZ_RELEASEGROUPID", "MUSICBRAINZ_TRACKID", "DATE",
                              "LABEL", "CATALOGNUMBER", "BARCODE", "RELEASECOUNTRY", "MEDIA"}) {
        if (!has_value(current, field)) continue;
        std::vector<std::string> values = cleaned(fetched, field);  // Empty: remove the field.
        if (current.at(field) == values) out.erase(field);
        else out[field] = std::move(values);
    }
    return out;
}

}  // namespace starfetch
