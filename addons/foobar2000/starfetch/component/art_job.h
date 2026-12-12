// "Fetch cover art": groups the selection by album, downloads one front cover per album
// and embeds it in every file that needs it.
#pragma once

#include <foobar2000/SDK/foobar2000.h>

namespace starfetch {

// Main thread only. Returns immediately; work runs behind a progress dialog.
void start_art_job(metadb_handle_list_cref tracks);

}  // namespace starfetch
