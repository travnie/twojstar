// Background job behind the context menu and the release picker: tags, cover art or both.
#pragma once

#include <foobar2000/SDK/foobar2000.h>

#include "albums.h"

#include <vector>

namespace starfetch {

enum : unsigned { kFetchTags = 1, kFetchArt = 2 };

// A release the user picked for one album, and what to do with it.
struct Choice {
    AlbumGroup group;
    ReleaseCandidate release;      // With its track list.
    std::vector<int> tracks;       // Release track per group.handles element; empty = no tags.
    bool art = true;               // Only this release's art.
    bool only_empty = true;        // Never overwrite a tag that has a value.
    bool replace_cover = false;    // Also replace covers the files already have.
    bool replace_edition = false;  // Move edition fields over from another release.
};

// Call from the main thread.
void start_job(metadb_handle_list_cref tracks, unsigned what);
void start_choice_job(Choice choice);

}  // namespace starfetch
