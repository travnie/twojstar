// Persisted settings.
#pragma once

#include <foobar2000/SDK/foobar2000.h>

#include "../core/field_policy.h"
#include "../win/http.h"

#include <string>

namespace starfetch {

FieldPolicy default_policy();
FieldPolicy load_policy();
void save_policy(const FieldPolicy& policy);

// The user's own Discogs personal access token; empty = Discogs not used. Stored in
// foobar2000's configuration file as plain text, like any other component setting.
std::string load_discogs_token();
void save_discogs_token(const std::string& token);

// Hands `http` the stored keys. Call once on every client that does lookups.
void apply_credentials(win::HttpClient& http);

}  // namespace starfetch
