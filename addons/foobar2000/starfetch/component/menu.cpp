#include <foobar2000/SDK/foobar2000.h>

#include "art_job.h"

namespace {

// {9B1F6C2E-4D0A-4E5B-9C71-2A8E3D5F7B14}
constexpr GUID kMenuGroupGuid = {0x9b1f6c2e, 0x4d0a, 0x4e5b, {0x9c, 0x71, 0x2a, 0x8e, 0x3d, 0x5f, 0x7b, 0x14}};
// {3E7A1D94-8C25-4F6B-A0D3-5B9E2C4F8A61}
constexpr GUID kFetchArtGuid = {0x3e7a1d94, 0x8c25, 0x4f6b, {0xa0, 0xd3, 0x5b, 0x9e, 0x2c, 0x4f, 0x8a, 0x61}};

contextmenu_group_popup_factory g_menu_group(kMenuGroupGuid, contextmenu_groups::tagging, "Starfetch", 0);

class StarfetchMenu : public contextmenu_item_simple {
public:
    GUID get_parent() override { return kMenuGroupGuid; }
    unsigned get_num_items() override { return 1; }
    void get_item_name(unsigned, pfc::string_base& out) override { out = "Fetch cover art"; }
    GUID get_item_guid(unsigned) override { return kFetchArtGuid; }
    bool get_item_description(unsigned, pfc::string_base& out) override {
        out = "Downloads and embeds front covers for albums that have none.";
        return true;
    }
    void context_command(unsigned, metadb_handle_list_cref data, const GUID&) override {
        starfetch::start_art_job(data);
    }
};

contextmenu_item_factory_t<StarfetchMenu> g_menu;

}  // namespace
