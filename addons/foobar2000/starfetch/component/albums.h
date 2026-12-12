// Splits a selection into albums and reads what the files say about themselves.
#pragma once

#include <foobar2000/SDK/foobar2000.h>

#include "../core/field_policy.h"
#include "../core/model.h"
#include "../core/tagging.h"

#include <string>
#include <vector>

namespace starfetch {

struct AlbumGroup {
    LocalAlbum album;
    std::string folder;                      // Native path of the containing directory.
    std::vector<std::string> paths;          // fb2k paths, unique.
    std::vector<metadb_handle_ptr> handles;  // Every selected track (CUE: several per path).
    bool mixed_ids = false;                  // Files carry different MusicBrainz release IDs.
};

// Files without an album tag and non-local files are left out and counted in `skipped`.
std::vector<AlbumGroup> group_by_album(metadb_handle_list_cref tracks, size_t& skipped);

// Current values of every field the component knows about.
TagMap read_tags(const file_info& info);

// One entry per group.handles element.
std::vector<LocalTrack> local_tracks(const AlbumGroup& group);

}  // namespace starfetch
