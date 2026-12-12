// Which tag fields get written, and whether existing values survive.
#pragma once

#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace starfetch {

// Field name -> values (multi-value tags such as ARTIST or GENRE).
// Names are foobar2000 field names, upper case.
using TagMap = std::map<std::string, std::vector<std::string>>;

struct FieldInfo {
    const char* name;   // Tag field written to the file.
    const char* label;  // Shown in preferences.
    bool default_on;
};

// Every field the component can fetch, in preferences order.
const std::vector<FieldInfo>& known_fields();

struct FieldPolicy {
    std::vector<std::string> enabled;  // Field names; empty = nothing written.
    bool skip_existing = true;         // Never touch a field that already has a non-blank value.
};

// Serialized form for config storage: "ARTIST;ALBUM;DATE".
std::string serialize_fields(const std::vector<std::string>& fields);
std::vector<std::string> parse_fields(std::string_view stored);
std::vector<std::string> default_fields();
// Drops names that are not in known_fields() (old or hand-edited settings).
std::vector<std::string> only_known(std::vector<std::string> fields);

// Returns only the fields that must be written: enabled, non-empty fetched value,
// different from the current one, and (with skip_existing) currently blank.
TagMap plan_changes(const TagMap& current, const TagMap& fetched, const FieldPolicy& policy);

bool has_value(const TagMap& tags, const std::string& field);

// plan_changes(), plus, when the user moves files to another edition: every field that names
// or describes an edition and is already set takes the new value, or an empty list (= remove
// the field) when the new release has none.
TagMap plan_writes(const TagMap& current, const TagMap& fetched, const FieldPolicy& policy, bool replace_edition);

// True when the tags name a MusicBrainz release other than `seen` (empty: none was named).
bool names_another_release(const TagMap& current, const std::string& seen);

}  // namespace starfetch
