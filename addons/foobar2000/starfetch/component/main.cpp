#include <foobar2000/SDK/foobar2000.h>

#include "version.h"

DECLARE_COMPONENT_VERSION(
    "Starfetch",
    STARFETCH_VERSION,
    "Starfetch " STARFETCH_VERSION "\n"
    "Fetches tags and cover art from open music databases.\n"
    "\n"
    "Sources: MusicBrainz + Cover Art Archive, iTunes Search, Deezer;\n"
    "optional Discogs and Last.fm with your own free key.\n"
    "\n"
    "https://github.com/travnie/twojstar/tree/main/addons/foobar2000/starfetch\n"
    "ISC License");

VALIDATE_COMPONENT_FILENAME("foo_starfetch.dll");
