// Background job behind the context menu: tags, cover art or both.
#pragma once

#include <foobar2000/SDK/foobar2000.h>

namespace starfetch {

enum : unsigned { kFetchTags = 1, kFetchArt = 2 };

// Call from the main thread.
void start_job(metadb_handle_list_cref tracks, unsigned what);

}  // namespace starfetch
