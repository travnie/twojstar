#include "config.h"

#include "../core/sources.h"

#include <cstring>

namespace starfetch {

namespace {

// Stored until the user saves a choice; an empty string means "no fields".
constexpr const char* kUseDefaults = "?";

// {98E61105-12D5-4BBF-AAE1-B75FC8A8205B}
constexpr GUID kFieldsGuid = {0x98e61105, 0x12d5, 0x4bbf, {0xaa, 0xe1, 0xb7, 0x5f, 0xc8, 0xa8, 0x20, 0x5b}};
// {C89A7617-9824-4669-B682-39C44838ACD7}
constexpr GUID kSkipExistingGuid = {0xc89a7617, 0x9824, 0x4669, {0xb6, 0x82, 0x39, 0xc4, 0x48, 0x38, 0xac, 0xd7}};

// {AF37D7F1-3665-48F3-928E-55231C25DAC2}
constexpr GUID kDiscogsTokenGuid = {0xaf37d7f1, 0x3665, 0x48f3, {0x92, 0x8e, 0x55, 0x23, 0x1c, 0x25, 0xda, 0xc2}};

// {EE7B389A-AB97-4F94-8BA5-112A12C3CAFD}
constexpr GUID kLastfmKeyGuid = {0xee7b389a, 0xab97, 0x4f94, {0x8b, 0xa5, 0x11, 0x2a, 0x12, 0xc3, 0xca, 0xfd}};

// {3C1B5E0A-7D42-4F6B-9A8E-2D5F0C4B7E13}
constexpr GUID kPickerGridGuid = {0x3c1b5e0a, 0x7d42, 0x4f6b, {0x9a, 0x8e, 0x2d, 0x5f, 0x0c, 0x4b, 0x7e, 0x13}};

cfg_string g_fields(kFieldsGuid, kUseDefaults);
cfg_bool g_skip_existing(kSkipExistingGuid, true);
cfg_string g_discogs_token(kDiscogsTokenGuid, "");
cfg_string g_lastfm_key(kLastfmKeyGuid, "");
cfg_bool g_picker_grid(kPickerGridGuid, false);

}  // namespace

bool load_picker_grid() { return g_picker_grid.get(); }

void save_picker_grid(bool grid) { g_picker_grid.set(grid); }

FieldPolicy default_policy() { return {default_fields(), true}; }

FieldPolicy load_policy() {
    const pfc::string8 stored = g_fields.get();
    FieldPolicy policy;
    const bool unset = std::strcmp(stored.get_ptr(), kUseDefaults) == 0;
    policy.enabled = unset ? default_fields() : only_known(parse_fields(stored.get_ptr()));
    policy.skip_existing = g_skip_existing.get();
    return policy;
}

void save_policy(const FieldPolicy& policy) {
    g_fields.set(serialize_fields(policy.enabled).c_str());
    g_skip_existing.set(policy.skip_existing);
}

std::string load_discogs_token() { return g_discogs_token.get().get_ptr(); }

void save_discogs_token(const std::string& token) { g_discogs_token.set(token.c_str()); }

std::string load_lastfm_key() { return g_lastfm_key.get().get_ptr(); }

void save_lastfm_key(const std::string& key) { g_lastfm_key.set(key.c_str()); }

void apply_credentials(win::HttpClient& http) {
    // An unusable token (blank, odd characters) yields an empty header: Discogs stays off.
    http.set_credential("api.discogs.com", sources::discogs::auth_header(load_discogs_token()));
    // Likewise a Last.fm key that is not 32 hex characters: no query pair, Last.fm stays off.
    http.set_credential("ws.audioscrobbler.com", {}, sources::lastfm::key_query(load_lastfm_key()));
}

}  // namespace starfetch
