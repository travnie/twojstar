// "Choose release...": a window listing the editions found for one album.
#pragma once

#include <foobar2000/SDK/foobar2000.h>

namespace starfetch {

// Call from the main thread.
void open_picker(metadb_handle_list_cref tracks);

}  // namespace starfetch
