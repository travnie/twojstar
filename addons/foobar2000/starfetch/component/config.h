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

// The user's own Last.fm API key (32 hex characters); empty or malformed = Last.fm not used.
// Stored like the Discogs token.
std::string load_lastfm_key();
void save_lastfm_key(const std::string& key);

// Whether the release picker shows its releases as a grid of covers; remembered between uses.
bool load_picker_grid();
void save_picker_grid(bool grid);

// Hands `http` the stored keys. Call once on every client that does lookups.
void apply_credentials(win::HttpClient& http);

}  // namespace starfetch
