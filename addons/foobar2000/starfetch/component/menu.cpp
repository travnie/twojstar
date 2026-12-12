#include <foobar2000/SDK/foobar2000.h>

#include "job.h"
#include "picker.h"

namespace {

// {9B1F6C2E-4D0A-4E5B-9C71-2A8E3D5F7B14}
constexpr GUID kMenuGroupGuid = {0x9b1f6c2e, 0x4d0a, 0x4e5b, {0x9c, 0x71, 0x2a, 0x8e, 0x3d, 0x5f, 0x7b, 0x14}};
// {BD42305B-05F8-4695-9E5A-F5FA8CBBADC0}
constexpr GUID kFetchTagsGuid = {0xbd42305b, 0x05f8, 0x4695, {0x9e, 0x5a, 0xf5, 0xfa, 0x8c, 0xbb, 0xad, 0xc0}};
// {A5FA8BA2-531A-46AB-9E97-E9599D0558D0}
constexpr GUID kFetchBothGuid = {0xa5fa8ba2, 0x531a, 0x46ab, {0x9e, 0x97, 0xe9, 0x59, 0x9d, 0x05, 0x58, 0xd0}};
// {16F5FDC5-05DB-42F5-8806-171C9866CD3D}
constexpr GUID kChooseGuid = {0x16f5fdc5, 0x05db, 0x42f5, {0x88, 0x06, 0x17, 0x1c, 0x98, 0x66, 0xcd, 0x3d}};
// {3E7A1D94-8C25-4F6B-A0D3-5B9E2C4F8A61}
constexpr GUID kFetchArtGuid = {0x3e7a1d94, 0x8c25, 0x4f6b, {0xa0, 0xd3, 0x5b, 0x9e, 0x2c, 0x4f, 0x8a, 0x61}};

contextmenu_group_popup_factory g_menu_group(kMenuGroupGuid, contextmenu_groups::tagging, "Starfetch", 0);

struct Command {
    GUID guid;
    const char* name;
    const char* description;
    unsigned what;
};

const Command kCommands[] = {
    {kFetchTagsGuid, "Fetch tags", "Fills tags from MusicBrainz, iTunes or Deezer, as set in Preferences.",
     starfetch::kFetchTags},
    {kFetchBothGuid, "Fetch tags and cover art", "Fills tags and embeds missing front covers.",
     starfetch::kFetchTags | starfetch::kFetchArt},
    {kFetchArtGuid, "Fetch cover art", "Downloads and embeds front covers for albums that have none.",
     starfetch::kFetchArt},
    {kChooseGuid, "Choose release...", "Pick the edition of one album, with cover and track preview.", 0},
};

class StarfetchMenu : public contextmenu_item_simple {
public:
    GUID get_parent() override { return kMenuGroupGuid; }
    unsigned get_num_items() override { return static_cast<unsigned>(std::size(kCommands)); }
    void get_item_name(unsigned index, pfc::string_base& out) override { out = kCommands[index].name; }
    GUID get_item_guid(unsigned index) override { return kCommands[index].guid; }
    bool get_item_description(unsigned index, pfc::string_base& out) override {
        out = kCommands[index].description;
        return true;
    }
    void context_command(unsigned index, metadb_handle_list_cref data, const GUID&) override {
        if (kCommands[index].what) starfetch::start_job(data, kCommands[index].what);
        else starfetch::open_picker(data);
    }
};

contextmenu_item_factory_t<StarfetchMenu> g_menu;

}  // namespace
