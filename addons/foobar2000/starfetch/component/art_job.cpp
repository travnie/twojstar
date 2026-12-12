#include "art_job.h"

#include "../core/sources.h"
#include "../core/text.h"
#include "../win/cover.h"
#include "../win/wide.h"
#include "version.h"

#include <algorithm>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace starfetch {

namespace {

constexpr const char* kTitle = "Starfetch: cover art";

struct AlbumGroup {
    LocalAlbum album;
    std::string folder;              // Native path of the containing directory.
    std::vector<std::string> paths;  // fb2k paths, unique.
    std::set<std::string> artists;
    bool has_album_artist = false;
    int total_tracks = 0;
};

std::string meta(const file_info& info, const char* name) {
    const char* v = info.meta_get(name, 0);
    return v ? text::trim(v) : std::string();
}

// External art next to the files counts as "already has a cover".
bool folder_has_art(const std::string& folder) {
    if (folder.empty()) return false;
    for (const char* name : {"cover", "folder", "front"}) {
        for (const char* ext : {".jpg", ".jpeg", ".png"}) {
            const std::wstring file = win::widen(folder + "\\" + name + ext);
            if (GetFileAttributesW(file.c_str()) != INVALID_FILE_ATTRIBUTES) return true;
        }
    }
    return false;
}

bool has_embedded_cover(const char* path, abort_callback& abort) {
    try {
        const auto reader = album_art_extractor::g_open(nullptr, path, abort);
        if (!reader.is_valid()) return false;
        return reader->query(album_art_ids::cover_front, abort).is_valid();
    } catch (const exception_album_art_not_found&) {
        return false;
    } catch (const exception_album_art_unsupported_format&) {
        return false;
    }
}

std::vector<AlbumGroup> group_by_album(metadb_handle_list_cref tracks, size_t& skipped) {
    std::map<std::string, AlbumGroup> groups;
    std::set<std::string> seen;
    for (size_t i = 0; i < tracks.get_count(); ++i) {
        const metadb_handle_ptr handle = tracks[i];
        const std::string path = handle->get_path();
        if (!seen.insert(path).second) continue;  // CUE and multi-track files: once per file.
        const auto container = handle->get_info_ref();
        const file_info& info = container->info();
        const std::string album = meta(info, "album");
        // Local files only. Not a "file://" prefix test: portable installs use "file-relative://".
        pfc::string8 native;
        if (album.empty() || !filesystem::g_get_native_path(path.c_str(), native)) {
            console::print("Starfetch: skipped (", album.empty() ? "no album tag" : "not a local file", "): ",
                           path.c_str());
            ++skipped;
            continue;
        }
        std::string folder = native.get_ptr();
        const size_t slash = folder.find_last_of('\\');
        if (slash != std::string::npos) folder.resize(slash);
        const std::string album_artist = meta(info, "album artist");
        AlbumGroup& group = groups[text::normalize(album_artist) + '\n' + text::normalize(album) + '\n' + folder];
        group.folder = folder;
        group.paths.push_back(path);
        group.album.album = album;
        if (!album_artist.empty()) {
            group.album.artist = album_artist;
            group.has_album_artist = true;
        }
        const std::string artist = meta(info, "artist");
        if (!artist.empty()) group.artists.insert(artist);
        if (group.album.mb_album_id.empty()) group.album.mb_album_id = meta(info, "musicbrainz_albumid");
        if (group.album.year.empty()) group.album.year = text::year_of(meta(info, "date"));
        group.total_tracks = std::max({group.total_tracks, text::parse_number_of(meta(info, "totaltracks")).number,
                                       text::parse_number_of(meta(info, "tracknumber")).total});
    }
    std::vector<AlbumGroup> out;
    for (auto& [key, group] : groups) {
        // Without an album artist, use the track artist only when all tracks agree.
        if (!group.has_album_artist && group.artists.size() == 1) group.album.artist = *group.artists.begin();
        group.album.track_count = std::max(group.total_tracks, static_cast<int>(group.paths.size()));
        out.push_back(std::move(group));
    }
    return out;
}

class ArtJob : public threaded_process_callback {
public:
    explicit ArtJob(metadb_handle_list_cref tracks) { tracks_ = tracks; }

    void run(threaded_process_status& status, abort_callback& abort) override {
        const win::ComScope com;
        win::HttpClient http(sources::user_agent(STARFETCH_VERSION), [&abort] { return abort.is_aborting(); });
        const ArtLimits limits;
        size_t skipped = 0;
        const std::vector<AlbumGroup> groups = group_by_album(tracks_, skipped);
        if (skipped) log(std::to_string(skipped) + " file(s) skipped");
        if (groups.empty()) return;  // set_progress() divides by the total: never pass 0.

        for (size_t i = 0; i < groups.size(); ++i) {
            abort.check();
            const AlbumGroup& group = groups[i];
            const std::string name =
                (group.album.artist.empty() ? std::string() : group.album.artist + " - ") + group.album.album;
            status.set_progress(i, groups.size());
            status.set_item(name.c_str());
            process(http, group, name, limits, abort);
        }
        status.set_progress(groups.size(), groups.size());
    }

    void on_done(HWND, bool aborted) override {
        if (!changed_.get_count() && !failed_ && !missing_) {
            log(aborted ? "cancelled" : "nothing to do: covers already present or nothing selected");
        }
        if (changed_.get_count()) {
            metadb_io_v2::get()->load_info_async(changed_, metadb_io::load_info_force, core_api::get_main_window(),
                                                 metadb_io_v2::op_flag_background | metadb_io_v2::op_flag_delay_ui,
                                                 nullptr);
        }
        const std::string summary = std::to_string(changed_.get_count()) + " file(s) updated, " +
                                    std::to_string(missing_) + " album(s) without a match, " +
                                    std::to_string(failed_) + " error(s)." +
                                    (aborted ? " Cancelled." : "") + "\nDetails are in the console.";
        log(summary);
        if (missing_ || failed_) popup_message::g_show(summary.c_str(), kTitle);
    }

private:
    static void log(const std::string& line) { console::print("Starfetch: ", line.c_str()); }

    void process(win::HttpClient& http, const AlbumGroup& group, const std::string& name, const ArtLimits& limits,
                 abort_callback& abort) {
        // Skip existing: a folder image covers the whole album, embedded art covers one file.
        if (folder_has_art(group.folder)) {
            log(name + ": folder already has a cover, skipped");
            return;
        }
        std::vector<std::string> wanted;
        for (const std::string& path : group.paths) {
            abort.check();
            try {
                if (!album_art_editor::g_is_supported_path(path.c_str())) continue;
                if (!has_embedded_cover(path.c_str(), abort)) wanted.push_back(path);
            } catch (const exception_aborted&) {
                throw;
            } catch (const std::exception& e) {
                ++failed_;
                log(path + ": " + e.what());
            }
        }
        if (wanted.empty()) return;

        win::CoverResult cover;
        std::vector<std::string> notes;
        const bool found = win::find_cover(http, group.album, limits, cover, notes);
        for (const std::string& note : notes) log(name + ": " + note);
        abort.check();
        if (!found) {
            ++missing_;
            log(name + ": no matching cover");
            return;
        }
        log(name + ": " + cover.source + " \"" + cover.release_title + "\" " + std::to_string(cover.image.width) +
            "x" + std::to_string(cover.image.height) + ", " + std::to_string(cover.image.bytes.size() / 1024) + " KB");
        const album_art_data_ptr art = album_art_data_impl::g_create(cover.image.bytes.data(), cover.image.bytes.size());
        for (const std::string& path : wanted) {
            abort.check();
            try {
                const auto lock = file_lock_manager::get()->acquire_write(path.c_str(), abort);
                const auto editor = album_art_editor::g_open(nullptr, path.c_str(), abort);
                editor->set(album_art_ids::cover_front, art, abort);
                editor->commit(abort);
                add_changed(path);
            } catch (const exception_aborted&) {
                throw;
            } catch (const std::exception& e) {
                ++failed_;
                log(path + ": " + e.what());
            }
        }
    }

    // Every selected handle (all subsongs) of a rewritten file needs a reload.
    void add_changed(const std::string& path) {
        for (size_t i = 0; i < tracks_.get_count(); ++i) {
            if (path == tracks_[i]->get_path()) changed_.add_item(tracks_[i]);
        }
    }

    metadb_handle_list tracks_;
    metadb_handle_list changed_;
    size_t missing_ = 0;
    size_t failed_ = 0;
};

}  // namespace

void start_art_job(metadb_handle_list_cref tracks) {
    if (!tracks.get_count()) return;
    threaded_process::g_run_modeless(
        new service_impl_t<ArtJob>(tracks),
        threaded_process::flag_show_abort | threaded_process::flag_show_progress | threaded_process::flag_show_item,
        core_api::get_main_window(), kTitle);
}

}  // namespace starfetch
