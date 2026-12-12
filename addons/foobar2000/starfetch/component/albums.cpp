#include "albums.h"

#include "../core/text.h"

#include <algorithm>
#include <map>
#include <set>

namespace starfetch {

namespace {

std::string meta(const file_info& info, const char* name) {
    const char* v = info.meta_get(name, 0);
    return v ? text::trim(v) : std::string();
}

struct Building {
    AlbumGroup group;
    std::set<std::string> artists;
    std::set<std::string> paths;
    bool has_album_artist = false;
    int total_tracks = 0;
};

}  // namespace

std::vector<AlbumGroup> group_by_album(metadb_handle_list_cref tracks, size_t& skipped) {
    std::map<std::string, Building> groups;
    std::set<std::pair<std::string, t_uint32>> seen;
    std::set<std::string> rejected;
    for (size_t i = 0; i < tracks.get_count(); ++i) {
        const metadb_handle_ptr handle = tracks[i];
        const std::string path = handle->get_path();
        if (!seen.insert({path, handle->get_subsong_index()}).second) continue;
        const auto container = handle->get_info_ref();
        const file_info& info = container->info();
        const std::string album = meta(info, "album");
        // Local files only. Not a "file://" prefix test: portable installs use "file-relative://".
        pfc::string8 native;
        if (album.empty() || !filesystem::g_get_native_path(path.c_str(), native)) {
            if (rejected.insert(path).second) {
                console::print("Starfetch: skipped (", album.empty() ? "no album tag" : "not a local file", "): ",
                               path.c_str());
                ++skipped;
            }
            continue;
        }
        std::string folder = native.get_ptr();
        const size_t slash = folder.find_last_of('\\');
        if (slash != std::string::npos) folder.resize(slash);
        const std::string album_artist = meta(info, "album artist");
        Building& b = groups[text::normalize(album_artist) + '\n' + text::normalize(album) + '\n' + folder];
        b.group.folder = folder;
        if (b.paths.insert(path).second) b.group.paths.push_back(path);
        b.group.handles.push_back(handle);
        b.group.album.album = album;
        if (!album_artist.empty()) {
            b.group.album.artist = album_artist;
            b.has_album_artist = true;
        }
        const std::string artist = meta(info, "artist");
        if (!artist.empty()) b.artists.insert(artist);
        // Every value counts: a second ID in the same file is another release too.
        for (size_t v = 0; v < info.meta_get_count_by_name("musicbrainz_albumid"); ++v) {
            const std::string id = text::trim(info.meta_get("musicbrainz_albumid", v));
            if (id.empty()) continue;
            std::string& first = b.group.album.mb_album_id;
            if (first.empty()) first = id;
            b.group.mixed_ids = b.group.mixed_ids || first != id;
        }
        if (b.group.album.year.empty()) b.group.album.year = text::year_of(meta(info, "date"));
        b.total_tracks = std::max({b.total_tracks, text::parse_number_of(meta(info, "totaltracks")).number,
                                   text::parse_number_of(meta(info, "tracknumber")).total});
    }
    std::vector<AlbumGroup> out;
    for (auto& [key, b] : groups) {
        // Without an album artist, use the track artist only when all tracks agree.
        if (!b.has_album_artist && b.artists.size() == 1) b.group.album.artist = *b.artists.begin();
        b.group.album.track_count = std::max(b.total_tracks, static_cast<int>(b.group.handles.size()));
        out.push_back(std::move(b.group));
    }
    return out;
}

TagMap read_tags(const file_info& info) {
    TagMap tags;
    for (const FieldInfo& field : known_fields()) {
        const size_t count = info.meta_get_count_by_name(field.name);
        for (size_t i = 0; i < count; ++i) tags[field.name].emplace_back(info.meta_get(field.name, i));
    }
    return tags;
}

std::vector<LocalTrack> local_tracks(const AlbumGroup& group) {
    std::map<std::string, int> per_path;
    for (const auto& handle : group.handles) ++per_path[handle->get_path()];

    std::vector<LocalTrack> out;
    for (const auto& handle : group.handles) {
        const auto container = handle->get_info_ref();
        const file_info& info = container->info();
        LocalTrack t;
        t.title = meta(info, "title");
        t.disc = text::parse_number_of(meta(info, "discnumber")).number;
        t.number = text::parse_number_of(meta(info, "tracknumber")).number;
        t.length_ms = static_cast<int>(info.get_length() * 1000);
        // A file name says something only when the file holds a single track: CUE and
        // chapter tracks have their own subsong index, even if just one is selected.
        if (handle->get_subsong_index() == 0 && per_path[handle->get_path()] == 1) {
            const auto stem = pfc::string_filename(handle->get_path());
            fill_from_filename(t, stem.c_str());
        }
        out.push_back(std::move(t));
    }
    return out;
}

}  // namespace starfetch
