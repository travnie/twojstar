#include <foobar2000/SDK/foobar2000.h>

#include "version.h"

DECLARE_COMPONENT_VERSION(
    "Starfetch",
    STARFETCH_VERSION,
    "Starfetch " STARFETCH_VERSION "\n"
    "Fetches tags from MusicBrainz, iTunes Search and Deezer, and front covers\n"
    "from Cover Art Archive, iTunes Search and Deezer.\n"
    "\n"
    "https://github.com/travnie/twojstar/tree/main/addons/foobar2000/starfetch\n"
    "ISC License");

VALIDATE_COMPONENT_FILENAME("foo_starfetch.dll");
