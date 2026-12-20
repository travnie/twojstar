#include "job.h"

#include "../core/sources.h"
#include "../win/cover.h"
#include "../win/lookup.h"
#include "../win/wide.h"
#include "albums.h"
#include "config.h"
#include "version.h"

#include <algorithm>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace starfetch {

namespace {

constexpr const char* kTitle = "Starfetch";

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

// Applies the planned fields to the info foobar reads from the file at write time, so
// skip-existing holds even if tags changed while the lookup was running.
class TagFilter : public file_info_filter {
public:
    // `seen_release`: set when a picked release must not land next to another release's ID.
    TagFilter(std::map<const metadb_handle*, TagMap> fetched, FieldPolicy policy, bool replace_edition,
              std::optional<std::string> seen_release)
        : fetched_(std::move(fetched)),
          policy_(std::move(policy)),
          replace_edition_(replace_edition),
          seen_release_(std::move(seen_release)) {}

    bool apply_filter(metadb_handle_ptr location, t_filestats, file_info& info) override {
        const auto it = fetched_.find(location.get_ptr());
        if (it == fetched_.end()) return false;
        const TagMap current = read_tags(info);
        if (seen_release_ && names_another_release(current, *seen_release_)) {
            console::print("Starfetch: release ID changed since the picker opened, tags left alone: ",
                           location->get_path());
            return false;
        }
        const TagMap changes = plan_writes(current, it->second, policy_, replace_edition_);
        for (const auto& [field, values] : changes) {
            info.meta_remove_field(field.c_str());
            for (const auto& value : values) info.meta_add(field.c_str(), value.c_str());
        }
        return !changes.empty();
    }

private:
    const std::map<const metadb_handle*, TagMap> fetched_;
    const FieldPolicy policy_;
    const bool replace_edition_;
    const std::optional<std::string> seen_release_;
};

FieldPolicy job_policy(const Choice* choice) {
    FieldPolicy policy = load_policy();
    if (choice) policy.skip_existing = choice->only_empty;
    return policy;
}

class Job : public threaded_process_callback {
public:
    Job(metadb_handle_list_cref tracks, unsigned what)
        : what_(what), policy_(job_policy(nullptr)), tracks_(tracks) {}

    explicit Job(Choice choice)
        : what_((choice.tracks.empty() ? 0u : kFetchTags) | (choice.art ? kFetchArt : 0u)),
          policy_(job_policy(&choice)),
          choice_(std::move(choice)) {
        for (const auto& handle : choice_->group.handles) tracks_.add_item(handle);
    }

    void run(threaded_process_status& status, abort_callback& abort) override {
        const win::ComScope com;
        win::HttpClient http(sources::user_agent(STARFETCH_VERSION), [&abort] { return abort.is_aborting(); });
        apply_credentials(http);
        size_t skipped = 0;
        const std::vector<AlbumGroup> groups =
            choice_ ? std::vector<AlbumGroup>{choice_->group} : group_by_album(tracks_, skipped);
        if (skipped) log(std::to_string(skipped) + " file(s) skipped");
        if ((what_ & kFetchTags) && policy_.enabled.empty()) {
            log("no tag fields are enabled in Preferences > Tools > Starfetch");
        }
        if (groups.empty()) return;  // set_progress() divides by the total: never pass 0.

        for (size_t i = 0; i < groups.size(); ++i) {
            abort.check();
            const AlbumGroup& group = groups[i];
            const std::string name =
                (group.album.artist.empty() ? std::string() : group.album.artist + " - ") + group.album.album;
            status.set_progress(i, groups.size());
            status.set_item(name.c_str());
            LocalAlbum album = group.album;
            // A release found for the tags also names the edition to take art from.
            if (what_ & kFetchTags) fetch_tags(http, group, name, album.mb_album_id, abort);
            if (what_ & kFetchArt) fetch_art(http, group, album, name, abort);
        }
        status.set_progress(groups.size(), groups.size());
    }

    void on_done(HWND, bool aborted) override {
        // Art is already on disk. Tags are written now: the SDK allows that only on the main
        // thread, and a cancelled job writes none.
        metadb_handle_list reload;
        for (size_t i = 0; i < art_changed_.get_count(); ++i) {
            const metadb_handle_ptr handle = art_changed_[i];
            if (aborted || !updates_.count(handle.get_ptr())) reload.add_item(handle);
        }
        if (reload.get_count()) {
            metadb_io_v2::get()->load_info_async(reload, metadb_io::load_info_force, core_api::get_main_window(),
                                                 metadb_io_v2::op_flag_background | metadb_io_v2::op_flag_delay_ui,
                                                 nullptr);
        }
        const size_t tagged = aborted ? 0 : tag_list_.get_count();
        if (tagged) {
            metadb_io_v2::get()->update_info_async(
                tag_list_, fb2k::service_new<TagFilter>(std::move(updates_), policy_, replace_edition(), seen_release()),
                core_api::get_main_window(),
                metadb_io_v2::op_flag_delay_ui, nullptr);
        }
        const std::string summary = std::to_string(tagged) + " track(s) to tag, " +
                                    std::to_string(art_changed_.get_count()) + " cover(s) embedded, " +
                                    std::to_string(missing_) + " lookup(s) without a match, " +
                                    std::to_string(failed_) + " error(s)." + (aborted ? " Cancelled." : "") +
                                    "\nDetails are in the console.";
        log(summary);
        if (missing_ || failed_) popup_message::g_show(summary.c_str(), kTitle);
    }

private:
    static void log(const std::string& line) { console::print("Starfetch: ", line.c_str()); }

    void fetch_tags(win::HttpClient& http, const AlbumGroup& group, const std::string& name, std::string& mbid,
                    abort_callback& abort) {
        if (choice_) {
            plan_group(group, choice_->release, choice_->tracks);
            return;
        }
        if (policy_.enabled.empty()) return;
        std::vector<TagMap> current;
        for (const auto& handle : group.handles) current.push_back(read_tags(handle->get_info_ref()->info()));
        // Nothing blank to fill: don't ask the servers at all.
        const bool complete = policy_.skip_existing && std::all_of(current.begin(), current.end(), [&](const TagMap& t) {
            return std::all_of(policy_.enabled.begin(), policy_.enabled.end(),
                               [&](const std::string& field) { return has_value(t, field); });
        });
        if (complete) {
            log(name + ": every selected field already has a value, skipped");
            return;
        }

        if (group.mixed_ids) {
            ++missing_;
            log(name + ": files carry different MusicBrainz release IDs, tags left alone");
            return;
        }

        win::ReleaseMatch match;
        std::vector<std::string> notes;
        const bool found = win::find_release(http, group.album, local_tracks(group), match, notes);
        for (const std::string& note : notes) log(name + ": " + note);
        abort.check();
        if (!found) {
            ++missing_;
            log(name + ": no matching release, tags left alone");
            return;
        }
        const ReleaseCandidate& release = match.release;
        log(name + ": tags from " + release.source + " \"" + release.title + "\" " + release.date + " " +
            release.country);
        if (release.source == "musicbrainz") mbid = release.id;

        plan_group(group, release, match.tracks);
    }

    bool replace_edition() const { return choice_ && choice_->replace_edition; }

    std::optional<std::string> seen_release() const {
        if (!choice_ || choice_->replace_edition) return std::nullopt;
        return choice_->group.album.mb_album_id;
    }

    // Queues the files whose tags this release would change.
    void plan_group(const AlbumGroup& group, const ReleaseCandidate& release, const std::vector<int>& tracks) {
        const TagMap shared = release_tags(release);
        for (size_t i = 0; i < group.handles.size(); ++i) {
            TagMap fetched = track_tags(release, release.tracks[static_cast<size_t>(tracks[i])]);
            fetched.insert(shared.begin(), shared.end());
            const TagMap current = read_tags(group.handles[i]->get_info_ref()->info());
            if (plan_writes(current, fetched, policy_, replace_edition()).empty()) continue;
            tag_list_.add_item(group.handles[i]);
            updates_.emplace(group.handles[i].get_ptr(), std::move(fetched));
        }
    }

    void fetch_art(win::HttpClient& http, const AlbumGroup& group, const LocalAlbum& album, const std::string& name,
                   abort_callback& abort) {
        const ArtLimits limits;
        // Skip existing: a folder image covers the whole album, embedded art covers one file.
        const bool replace = choice_ && choice_->replace_cover;
        if (!replace && folder_has_art(group.folder)) {
            log(name + ": folder already has a cover, skipped");
            return;
        }
        std::vector<std::string> wanted;
        for (const std::string& path : group.paths) {
            abort.check();
            try {
                if (!album_art_editor::g_is_supported_path(path.c_str())) continue;
                if (replace || !has_embedded_cover(path.c_str(), abort)) wanted.push_back(path);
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
        const bool found = choice_ ? win::cover_for_release(http, choice_->release, limits, cover, notes)
                                   : win::find_cover(http, album, limits, cover, notes);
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
            if (path == tracks_[i]->get_path()) art_changed_.add_item(tracks_[i]);
        }
    }

    const unsigned what_;
    const FieldPolicy policy_;
    const std::optional<Choice> choice_;
    metadb_handle_list tracks_;
    metadb_handle_list art_changed_;
    metadb_handle_list tag_list_;
    std::map<const metadb_handle*, TagMap> updates_;
    size_t missing_ = 0;
    size_t failed_ = 0;
};

}  // namespace

namespace {

void run(service_ptr_t<threaded_process_callback> job) {
    threaded_process::g_run_modeless(
        job,
        threaded_process::flag_show_abort | threaded_process::flag_show_progress | threaded_process::flag_show_item,
        core_api::get_main_window(), kTitle);
}

}  // namespace

void start_job(metadb_handle_list_cref tracks, unsigned what) {
    if (tracks.get_count()) run(new service_impl_t<Job>(tracks, what));
}

void start_choice_job(Choice choice) { run(new service_impl_t<Job>(std::move(choice))); }

}  // namespace starfetch
