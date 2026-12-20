// The release picker. All state lives on the main thread; workers only fetch and post back.
#include <windows.h>

#include <commctrl.h>
#include <uxtheme.h>

#include <foobar2000/SDK/foobar2000.h>
#include <foobar2000/SDK/coreDarkMode.h>

#include "picker.h"

#include "../core/match.h"
#include "../core/sources.h"
#include "../core/text.h"
#include "../win/cover.h"
#include "../win/image.h"
#include "../win/lookup.h"
#include "../win/wide.h"
#include "albums.h"
#include "config.h"
#include "window.h"
#include "job.h"
#include "version.h"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace starfetch {

namespace {

constexpr const wchar_t* kWindowClass = L"StarfetchPicker";
constexpr UINT_PTR kSettleTimer = 1;
constexpr UINT kSettleMs = 300;  // Arrowing through the list must not queue a lookup per row.
constexpr int kPreviewSide = 250;
constexpr int kWidth = 940;
constexpr int kHeight = 600;
constexpr int kMaxCut = 140;  // What the release list can give up on a small or highly scaled screen.
constexpr int kReleasesId = 100;
constexpr int kTagsId = 101;
constexpr int kArtId = 102;
constexpr int kOnlyEmptyId = 103;
constexpr int kReplaceCoverId = 104;
constexpr int kReplaceEditionId = 105;
constexpr int kGridId = 106;
constexpr int kListHeight = 232;   // The release list's height, before a small screen cuts it.
constexpr int kGridMaxSide = 96;   // Cover size in the grid; smaller when the list is short.
constexpr int kGridMinSide = 48;
constexpr int kGridLabelRoom = 52;  // Under a cover: up to three lines of label.
constexpr size_t kMaxThumbBytes = 4u * 1024 * 1024;

class Picker;

// What a worker may touch: flags, and the way back to a window that still exists.
struct Link {
    std::atomic<bool> closed{false};
    Picker* ui = nullptr;  // Main thread only.
};

std::string key_of(const ReleaseCandidate& r) { return r.source + ":" + r.id; }

// Runs `work` on a worker thread foobar2000 waits for at shutdown.
void in_background(const std::shared_ptr<Link>& link, std::function<void(win::HttpClient&)> work) {
    fb2k::splitTask([link, work] {
        try {
            const win::ComScope com;
            win::HttpClient http(sources::user_agent(STARFETCH_VERSION), [link] {
                return link->closed.load() || fb2k::mainAborter().is_aborting();
            });
            apply_credentials(http);
            work(http);
        } catch (const std::exception& e) {
            console::print("Starfetch: ", e.what());
        }
    });
}

void post(const std::shared_ptr<Link>& link, std::function<void(Picker&)> update) {
    fb2k::inMainThread([link, update] {
        if (link->ui) update(*link->ui);
    });
}

void log_notes(const std::vector<std::string>& notes) {
    for (const std::string& note : notes) console::print("Starfetch: ", note.c_str());
}

std::wstring clock_text(int ms) {
    if (ms <= 0) return {};
    const int s = (ms + 500) / 1000;
    return std::to_wstring(s / 60) + (s % 60 < 10 ? L":0" : L":") + std::to_wstring(s % 60);
}

class Picker {
public:
    explicit Picker(AlbumGroup group)
        : group_(std::move(group)), local_(local_tracks(group_)), policy_(load_policy()), link_(std::make_shared<Link>()) {
        link_->ui = this;
    }

    ~Picker() {
        link_->closed = true;
        link_->ui = nullptr;
        if (small_font_) DeleteObject(small_font_);
        for (auto& [key, bitmap] : thumbs_) {
            if (bitmap) DeleteObject(bitmap);
        }
    }

    Picker(const Picker&) = delete;
    Picker& operator=(const Picker&) = delete;

    bool create() {
        const HINSTANCE instance = core_api::get_my_instance();
        register_window_class(kWindowClass, &window_proc, instance);
        const HWND owner = core_api::get_main_window();
        dpi_ = static_cast<int>(GetDpiForWindow(owner));
        const std::string name = group_.album.artist.empty() ? group_.album.album
                                                             : group_.album.artist + " - " + group_.album.album;
        constexpr DWORD style = WS_POPUP | WS_CAPTION | WS_SYSMENU | WS_CLIPCHILDREN;
        MONITORINFO monitor{};
        monitor.cbSize = sizeof(monitor);
        GetMonitorInfoW(MonitorFromWindow(owner, MONITOR_DEFAULTTONEAREST), &monitor);
        const RECT& work = monitor.rcWork;
        RECT frame{};
        AdjustWindowRectExForDpi(&frame, style, FALSE, WS_EX_CONTROLPARENT, static_cast<UINT>(dpi_));
        const int frame_w = frame.right - frame.left, frame_h = frame.bottom - frame.top;
        const int room_w = work.right - work.left - frame_w, room_h = work.bottom - work.top - frame_h;
        // A short screen costs the release list its height first. What still does not fit is
        // laid out at a smaller scale.
        screen_dpi_ = dpi_;
        dpi_ = std::max(48, std::min({dpi_, room_w * 96 / kWidth, room_h * 96 / (kHeight - kMaxCut)}));
        cut_ = std::clamp(kHeight - room_h * 96 / dpi_, 0, kMaxCut);
        const int w = px(kWidth) + frame_w, h = px(kHeight - cut_) + frame_h;
        RECT main{};
        GetWindowRect(owner, &main);
        // Centred on the main window, kept on its monitor.
        const int x = std::max<int>(work.left, std::min<int>((main.left + main.right - w) / 2, work.right - w));
        const int y = std::max<int>(work.top, std::min<int>((main.top + main.bottom - h) / 2, work.bottom - h));
        window_ = CreateWindowExW(WS_EX_CONTROLPARENT, kWindowClass, win::widen("Choose release: " + name).c_str(),
                                  style, x, y, w, h, owner, nullptr, instance, this);
        if (!window_) return false;
        create_controls(instance, owner);
        dark_.AddDialogWithControls(window_);
        create_lists(instance);
        grid_ = load_picker_grid() && grid_images_;
        check(grid_toggle_, grid_);
        apply_view();
        modeless_dialog_manager::g_add(window_);
        ShowWindow(window_, SW_SHOW);
        SetFocus(releases_);
        search();
        refresh();
        return true;
    }

private:
    int px(int v) const { return MulDiv(v, dpi_, 96); }

    static LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wp, LPARAM lp) {
        auto* self = window_object<Picker>(window, message, lp);
        if (!self) return DefWindowProcW(window, message, wp, lp);
        switch (message) {
            case WM_COMMAND:
                self->command(LOWORD(wp), HIWORD(wp));
                return 0;
            case WM_NOTIFY: {
                const auto* header = reinterpret_cast<const NMHDR*>(lp);
                if (header->idFrom == kReleasesId && header->code == LVN_ITEMCHANGED) {
                    const auto* change = reinterpret_cast<const NMLISTVIEW*>(lp);
                    if ((change->uNewState & LVIS_SELECTED) && !self->filling_) self->select(change->iItem, true);
                } else if (header->idFrom == kReleasesId && header->code == LVN_GETINFOTIPW) {
                    self->describe(*reinterpret_cast<NMLVGETINFOTIPW*>(lp));
                }
                break;
            }
            case WM_ERASEBKGND:
                return erase_dialog_background(window, wp);
            case WM_TIMER:
                if (wp == kSettleTimer) {
                    KillTimer(window, kSettleTimer);
                    self->load_selected();
                }
                return 0;
            case WM_CLOSE:
                DestroyWindow(window);
                return 0;
            case WM_DESTROY:
                self->show_preview(nullptr);
                modeless_dialog_manager::g_remove(window);
                break;
            case WM_NCDESTROY:
                SetWindowLongPtrW(window, GWLP_USERDATA, 0);
                delete self;
                break;
            default:
                break;
        }
        return DefWindowProcW(window, message, wp, lp);
    }

    void create_controls(HINSTANCE instance, HWND owner) {
        font_ = dialog_font(owner);
        LOGFONTW face{};
        if (dpi_ < screen_dpi_ && GetObjectW(font_, sizeof(face), &face)) {
            face.lfHeight = MulDiv(face.lfHeight, dpi_, screen_dpi_);
            small_font_ = CreateFontIndirectW(&face);
            if (small_font_) font_ = small_font_;
        }
        const auto add = [&](const wchar_t* type, const wchar_t* text, DWORD style, int id, int x, int y, int w, int h) {
            // Everything here sits below the release list and moves up with it.
            return add_control(window_, instance, font_, type, text, style, id, px(x), px(y - cut_), px(w), px(h));
        };
        constexpr DWORD kCheck = BS_AUTOCHECKBOX | WS_TABSTOP;

        preview_ = add(L"STATIC", L"", SS_BITMAP | SS_CENTERIMAGE, 0, 8, 248, kPreviewSide, kPreviewSide);
        status_ = add(L"STATIC", L"", SS_LEFT | SS_NOPREFIX, 0, 8, 508, 924, 20);
        tags_ = add(L"BUTTON", L"Tags", kCheck, kTagsId, 8, 532, 70, 22);
        art_ = add(L"BUTTON", L"Cover art", kCheck, kArtId, 86, 532, 100, 22);
        only_empty_ = add(L"BUTTON", L"Only fill empty fields", kCheck, kOnlyEmptyId, 194, 532, 170, 22);
        replace_cover_ = add(L"BUTTON", L"Replace existing cover", kCheck, kReplaceCoverId, 372, 532, 180, 22);
        replace_edition_ = add(L"BUTTON", L"Replace edition fields", kCheck, kReplaceEditionId, 560, 532, 180, 22);
        grid_toggle_ = add(L"BUTTON", L"Show covers", kCheck, kGridId, 748, 532, 184, 22);
        apply_ = add(L"BUTTON", L"Apply", BS_DEFPUSHBUTTON | WS_TABSTOP, IDOK, 746, 564, 90, 26);
        add(L"BUTTON", L"Cancel", BS_PUSHBUTTON | WS_TABSTOP, IDCANCEL, 842, 564, 90, 26);
        check(tags_, !policy_.enabled.empty());
        check(art_, true);
        check(only_empty_, policy_.skip_existing);
    }

    // The core dark mode hooks swap list views for their own control, which ignores LVM_
    // messages. So the lists are created after the hooks ran, and themed here.
    void create_lists(HINSTANCE instance) {
        const auto make = [&](int id, int x, int y, int w, int h,
                              std::initializer_list<std::pair<const wchar_t*, int>> columns) {
            // LVS_AUTOARRANGE does nothing in the report view; in the cover grid it reflows the
            // items when the ranking changes.
            constexpr DWORD style = WS_CHILD | WS_VISIBLE | WS_BORDER | WS_TABSTOP | LVS_REPORT | LVS_SINGLESEL |
                                    LVS_SHOWSELALWAYS | LVS_NOSORTHEADER | LVS_AUTOARRANGE;
            const HWND list = CreateWindowExW(0, WC_LISTVIEWW, L"", style, px(x), px(y), px(w), px(h), window_,
                                              reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), instance, nullptr);
            SendMessageW(list, WM_SETFONT, reinterpret_cast<WPARAM>(font_), TRUE);
            ListView_SetExtendedListViewStyle(list, LVS_EX_FULLROWSELECT | LVS_EX_DOUBLEBUFFER);
            int index = 0;
            for (const auto& [title, width] : columns) {
                LVCOLUMNW column{};
                column.mask = LVCF_TEXT | LVCF_WIDTH;
                column.pszText = const_cast<wchar_t*>(title);
                column.cx = px(width);
                ListView_InsertColumn(list, index++, &column);
            }
            if (dark_) darken(list);
            return list;
        };
        releases_ = make(kReleasesId, 8, 8, 924, kListHeight - cut_,
                         {{L"Source", 80}, {L"Artist", 130}, {L"Title", 190}, {L"Date", 80}, {L"Country", 55},
                          {L"Label", 120}, {L"Catalog #", 85}, {L"Format", 80}, {L"Tracks", 45},
                          {L"Match", 40}});
        // The covers of the grid view. The list view owns the image list and frees it with itself.
        // On a short list the covers shrink so that one row of them still fits.
        grid_side_ = px(std::clamp(kListHeight - cut_ - kGridLabelRoom - 8, kGridMinSide, kGridMaxSide));
        grid_images_ = ImageList_Create(grid_side_, grid_side_, ILC_COLOR32, 0, 16);
        if (grid_images_) ListView_SetImageList(releases_, grid_images_, LVSIL_NORMAL);
        tracks_ = make(0, 266, 248 - cut_, 666, kPreviewSide, {{L"File", 270}, {L"Release track", 320}, {L"Length", 55}});
        // First in the tab order, as they are on screen.
        SetWindowPos(tracks_, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        SetWindowPos(releases_, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
    }

    static constexpr COLORREF kDarkBack = RGB(32, 32, 32);
    static constexpr COLORREF kDarkText = RGB(222, 222, 222);

    static void darken(HWND list) {
        SetWindowTheme(list, L"DarkMode_Explorer", nullptr);
        ListView_SetBkColor(list, kDarkBack);
        ListView_SetTextBkColor(list, kDarkBack);
        ListView_SetTextColor(list, kDarkText);
        SetWindowTheme(ListView_GetHeader(list), L"DarkMode_ItemsView", nullptr);
        SetWindowSubclass(list, &header_text_proc, 1, 0);
    }

    // The dark header theme keeps black text; the header asks its list view how to draw.
    static LRESULT CALLBACK header_text_proc(HWND list, UINT message, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR) {
        if (message == WM_NOTIFY) {
            const auto* draw = reinterpret_cast<const NMCUSTOMDRAW*>(lp);
            if (draw->hdr.code == static_cast<UINT>(NM_CUSTOMDRAW) && draw->hdr.hwndFrom == ListView_GetHeader(list)) {
                if (draw->dwDrawStage == CDDS_PREPAINT) return CDRF_NOTIFYITEMDRAW;
                if (draw->dwDrawStage == CDDS_ITEMPREPAINT) {
                    SetTextColor(draw->hdc, kDarkText);
                    return CDRF_DODEFAULT;
                }
            }
        }
        if (message == WM_NCDESTROY) RemoveWindowSubclass(list, &header_text_proc, id);
        return DefSubclassProc(list, message, wp, lp);
    }

    static void check(HWND box, bool on) { SendMessageW(box, BM_SETCHECK, on ? BST_CHECKED : BST_UNCHECKED, 0); }
    static bool checked(HWND box) { return SendMessageW(box, BM_GETCHECK, 0, 0) == BST_CHECKED; }

    // --- searching ---

    void search() {
        searching_ = true;
        const LocalAlbum album = group_.album;
        in_background(link_, [link = link_, album](win::HttpClient& http) {
            const auto publish = [&](const std::vector<ReleaseCandidate>& found, const std::vector<std::string>& notes) {
                log_notes(notes);
                post(link, [found](Picker& ui) { ui.add_hits(found); });
            };
            // The edition named in the tags first: a search need not return it.
            if (!album.mb_album_id.empty()) {
                ReleaseCandidate tagged;
                tagged.source = "musicbrainz";
                tagged.id = album.mb_album_id;
                std::vector<std::string> notes;
                if (auto release = win::release_details(http, tagged, notes)) publish({std::move(*release)}, notes);
            }
            for (const win::Source source : win::sources_to_try(http)) {
                const char* const name = win::source_name(source);
                if (http.is_cancelled()) return;
                std::vector<std::string> notes;
                auto found = win::search_releases(http, album, source, notes);
                // Nothing back and a complaint: the source failed, it is not just empty.
                if (found.empty() && !notes.empty()) {
                    post(link, [name](Picker& ui) { ui.silent_ += (ui.silent_.empty() ? "" : ", ") + std::string(name); });
                }
                publish(found, notes);
            }
            post(link, [](Picker& ui) {
                ui.searching_ = false;
                ui.refresh();
            });
        });
    }

    void add_hits(const std::vector<ReleaseCandidate>& found) {
        for (const ReleaseCandidate& r : found) {
            const bool known = std::any_of(ranked_.begin(), ranked_.end(), [&](const ScoredCandidate& c) {
                return key_of(c.release) == key_of(r);
            });
            if (!known) ranked_.push_back({r, 0.0});
        }
        std::vector<ReleaseCandidate> all;
        for (auto& c : ranked_) all.push_back(std::move(c.release));
        ranked_ = rank_releases(group_.album, std::move(all));
        fill_releases();
        if (grid_) fetch_thumbs();
    }

    void fill_releases() {
        filling_ = true;
        SendMessageW(releases_, WM_SETREDRAW, FALSE, 0);
        ListView_DeleteAllItems(releases_);
        int selected = -1;
        for (int i = 0; i < static_cast<int>(ranked_.size()); ++i) {
            const std::string key = key_of(ranked_[static_cast<size_t>(i)].release);
            LVITEMW item{};
            item.iItem = i;
            if (grid_) {  // Every row is inserted anew: its cover is looked up by key, not by position.
                item.mask = LVIF_IMAGE;
                item.iImage = slot_of(key);
            }
            ListView_InsertItem(releases_, &item);
            fill_row(i);
            if (key == selected_) selected = i;
        }
        // Until the user picks a row, the best one stays selected.
        if (!user_picked_ && !ranked_.empty()) selected = 0;
        if (selected >= 0) {
            ListView_SetItemState(releases_, selected, LVIS_SELECTED | LVIS_FOCUSED, LVIS_SELECTED | LVIS_FOCUSED);
            ListView_EnsureVisible(releases_, selected, FALSE);
        }
        SendMessageW(releases_, WM_SETREDRAW, TRUE, 0);
        filling_ = false;
        if (selected >= 0) select(selected, false);
        refresh();
    }

    void set_cell(HWND list, int row, int column, const std::wstring& text) {
        ListView_SetItemText(list, row, column, const_cast<wchar_t*>(text.c_str()));
    }

    void fill_row(int row) {
        const ScoredCandidate& c = ranked_[static_cast<size_t>(row)];
        const ReleaseCandidate& r = c.release;
        // The grid shows the first column under the cover: what tells editions apart.
        const std::string cells[] = {grid_ ? grid_label(r) : r.source, r.artist, r.title, r.date, r.country, r.label,
                                     r.catno, r.format,
                                     r.track_count ? std::to_string(r.track_count) : std::string(),
                                     std::to_string(static_cast<int>(std::lround(c.score * 100))) + "%"};
        for (int column = 0; column < static_cast<int>(std::size(cells)); ++column) {
            set_cell(releases_, row, column, win::widen(cells[column]));
        }
    }

    // --- the selected release ---

    void select(int row, bool by_user) {
        if (row < 0 || row >= static_cast<int>(ranked_.size())) return;
        user_picked_ = user_picked_ || by_user;
        const std::string key = key_of(ranked_[static_cast<size_t>(row)].release);
        if (key == selected_) return;
        selected_ = key;
        check(replace_edition_, false);  // Agreed for one release, not for the next.
        refresh();
        SetTimer(window_, kSettleTimer, kSettleMs, nullptr);
    }

    const ScoredCandidate* selection() const {
        for (const auto& c : ranked_) {
            if (key_of(c.release) == selected_) return &c;
        }
        return nullptr;
    }

    void load_selected() {
        const ScoredCandidate* c = selection();
        if (!c || details_.count(selected_) || !loading_.insert(selected_).second) return;
        if (failed_.erase(selected_)) refresh();  // A retry: back to "Loading".
        c = selection();
        const ReleaseCandidate hit = c->release;
        const std::string key = selected_;
        // The cover grid may already be fetching this one.
        const bool want_thumb = thumb_requested_.insert(key).second;
        in_background(link_, [link = link_, hit, key, want_thumb](win::HttpClient& http) {
            std::vector<std::string> notes;
            std::optional<ReleaseCandidate> release = win::release_details(http, hit, notes);
            log_notes(notes);
            post(link, [key, release](Picker& ui) { ui.loaded(key, release); });
            // Afterwards, so a slow image server never holds up Apply.
            const std::string url = want_thumb ? win::thumb_url(hit) : std::string();
            if (url.empty()) return;
            win::HttpResponse r = http.get(url, {}, kMaxThumbBytes);
            if (r.ok()) {
                post(link, [key, image = std::move(r.body)](Picker& ui) { ui.thumbnail_arrived(key, image); });
            } else if (r.status != 404) {
                post(link, [key](Picker& ui) { ui.thumbnail_failed(key); });
            }
        });
    }

    // The covers of every listed release, one worker for the lot: a client per cover would
    // cost a connection setup each. Only while the grid is shown; the list view alone needs none.
    void fetch_thumbs() {
        std::vector<std::pair<std::string, std::string>> wanted;
        for (const auto& c : ranked_) {
            const std::string key = key_of(c.release);
            if (!thumb_requested_.insert(key).second) continue;
            if (const std::string url = win::thumb_url(c.release); !url.empty()) wanted.emplace_back(key, url);
        }
        if (wanted.empty()) return;
        in_background(link_, [link = link_, wanted](win::HttpClient& http) {
            for (const auto& [key, url] : wanted) {
                if (http.is_cancelled()) return;
                win::HttpResponse r = http.get(url, {}, kMaxThumbBytes);
                if (r.ok()) {
                    post(link, [key, image = std::move(r.body)](Picker& ui) { ui.thumbnail_arrived(key, image); });
                } else if (r.status != 404 && !http.is_cancelled()) {
                    post(link, [key](Picker& ui) { ui.thumbnail_failed(key); });
                }
            }
        });
    }

    void thumbnail_arrived(const std::string& key, const std::string& image) {
        if (!thumbs_.count(key)) {
            thumbs_[key] = static_cast<HBITMAP>(win::decode_bitmap(image.data(), image.size(), px(kPreviewSide)));
        }
        put_in_grid(key);
        if (key == selected_) refresh();
    }

    // --- the cover grid ---

    // The release list as a table, or as covers with a short label.
    void apply_view() {
        ListView_SetView(releases_, grid_ ? LV_VIEW_ICON : LV_VIEW_DETAILS);
        ListView_SetExtendedListViewStyleEx(releases_, LVS_EX_INFOTIP, grid_ ? LVS_EX_INFOTIP : 0);
        if (grid_) ListView_SetIconSpacing(releases_, grid_side_ + px(28), grid_side_ + px(kGridLabelRoom));
    }

    void set_grid(bool on) {
        grid_ = on && grid_images_;
        save_picker_grid(grid_);
        apply_view();
        fill_releases();  // Labels and covers follow the view.
        if (grid_) fetch_thumbs();
    }

    // Year, country, source: enough to tell the editions of one album apart at a glance.
    static std::string grid_label(const ReleaseCandidate& r) {
        const std::string year = text::year_of(r.date);
        std::string source = r.source;
        if (source == "musicbrainz") source = "MusicBrainz";
        else if (source == "itunes") source = "iTunes";
        else if (source == "deezer") source = "Deezer";
        else if (source == "discogs") source = "Discogs";
        else if (source == "lastfm") source = "Last.fm";
        std::string label;
        for (const std::string& part : {year, r.country, source}) {
            if (!part.empty()) label += (label.empty() ? "" : " \xC2\xB7 ") + part;
        }
        return label;
    }

    // Hover text in the grid: everything the table would show.
    void describe(NMLVGETINFOTIPW& tip) const {
        if (tip.iItem < 0 || tip.iItem >= static_cast<int>(ranked_.size()) || !tip.pszText || tip.cchTextMax <= 0) return;
        const ScoredCandidate& c = ranked_[static_cast<size_t>(tip.iItem)];
        const ReleaseCandidate& r = c.release;
        std::string text = r.artist + " - " + r.title;
        const auto line = [&](const std::string& value) {
            if (!value.empty()) text += "\n" + value;
        };
        line(r.source + (r.date.empty() ? "" : ", " + r.date) + (r.country.empty() ? "" : ", " + r.country));
        line(r.label + (r.catno.empty() ? "" : (r.label.empty() ? "" : " ") + r.catno));
        line(r.format + (r.track_count ? (r.format.empty() ? "" : ", ") + std::to_string(r.track_count) + " tracks" : ""));
        line("Match " + std::to_string(static_cast<int>(std::lround(c.score * 100))) + "%");
        wcsncpy_s(tip.pszText, static_cast<size_t>(tip.cchTextMax), win::widen(text).c_str(), _TRUNCATE);
    }

    // A grid cell: the cover fitted and centred on an opaque square of the list's colour, or
    // just the square while there is no cover. ImageList_Add reads a bitmap as side-by-side
    // images when it is wider than one, so every cell is exactly side x side. The caller deletes it.
    HBITMAP make_cell(HBITMAP cover) {
        const int side = grid_side_;
        BITMAPINFO info{};
        info.bmiHeader.biSize = sizeof info.bmiHeader;
        info.bmiHeader.biWidth = side;
        info.bmiHeader.biHeight = -side;  // Top-down.
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        void* bits = nullptr;
        const HBITMAP cell = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
        if (!cell) return nullptr;
        const HDC dc = CreateCompatibleDC(nullptr);
        const HGDIOBJ previous = SelectObject(dc, cell);
        const RECT all{0, 0, side, side};
        const HBRUSH back = CreateSolidBrush(dark_ ? kDarkBack : GetSysColor(COLOR_WINDOW));
        FillRect(dc, &all, back);
        DeleteObject(back);
        BITMAP size{};
        if (cover && GetObjectW(cover, sizeof size, &size) && size.bmWidth > 0 && size.bmHeight > 0) {
            const HDC from = CreateCompatibleDC(dc);
            const HGDIOBJ held = SelectObject(from, cover);
            const double scale = std::min(static_cast<double>(side) / size.bmWidth, static_cast<double>(side) / size.bmHeight);
            const int w = std::max(1, static_cast<int>(size.bmWidth * scale));
            const int h = std::max(1, static_cast<int>(size.bmHeight * scale));
            SetStretchBltMode(dc, HALFTONE);
            SetBrushOrgEx(dc, 0, 0, nullptr);
            StretchBlt(dc, (side - w) / 2, (side - h) / 2, w, h, from, 0, 0, size.bmWidth, size.bmHeight, SRCCOPY);
            SelectObject(from, held);
            DeleteDC(from);
        }
        SelectObject(dc, previous);
        DeleteDC(dc);
        GdiFlush();
        // GDI leaves the alpha byte alone: make every pixel opaque, or the image list guesses.
        auto* pixels = static_cast<unsigned char*>(bits);
        for (size_t i = 0; i < static_cast<size_t>(side) * static_cast<size_t>(side); ++i) pixels[i * 4 + 3] = 0xFF;
        return cell;
    }

    HBITMAP cover_of(const std::string& key) const {
        const auto it = thumbs_.find(key);
        return it == thumbs_.end() ? nullptr : it->second;
    }

    // The image list slot of a release, made on first use with the cover when it is already here.
    int slot_of(const std::string& key) {
        const auto known = slots_.find(key);
        if (known != slots_.end()) return known->second;
        const HBITMAP cell = make_cell(cover_of(key));
        const int slot = cell ? ImageList_Add(grid_images_, cell, nullptr) : -1;
        if (cell) DeleteObject(cell);  // The image list keeps its own copy.
        slots_[key] = slot;
        return slot;
    }

    // A cover that arrives after its row was listed replaces the placeholder.
    // Slots made while the grid was shown are kept up to date in the table view too: the grid
    // may come back before the covers do.
    void put_in_grid(const std::string& key) {
        if (!grid_images_) return;
        const auto known = slots_.find(key);
        if (known == slots_.end()) {
            if (!grid_) return;  // No slot yet: it is made, with the cover, when the grid first needs it.
            slot_of(key);
        } else if (known->second >= 0) {
            if (const HBITMAP cell = make_cell(cover_of(key))) {
                ImageList_Replace(grid_images_, known->second, cell, nullptr);
                DeleteObject(cell);
            }
        }
        if (grid_) InvalidateRect(releases_, nullptr, FALSE);
    }

    // A fetch that failed for a passing reason may be tried again by the next batch. A 404 is
    // an answer (the Cover Art Archive has no front cover): not asked twice.
    void thumbnail_failed(const std::string& key) { thumb_requested_.erase(key); }

    void loaded(const std::string& key, const std::optional<ReleaseCandidate>& release) {
        loading_.erase(key);
        if (release) {
            details_[key] = *release;
            // The list learns what the search didn't say (dates, labels); the order stays.
            for (int row = 0; row < static_cast<int>(ranked_.size()); ++row) {
                ReleaseCandidate& shown = ranked_[static_cast<size_t>(row)].release;
                if (key_of(shown) != key) continue;
                const std::vector<ArtCandidate> art = shown.art;
                const std::string id = shown.id;  // Names the row, even if the server merged the release.
                shown = *release;
                shown.id = id;
                if (!art.empty()) shown.art = art;  // Else the lookup's own image (Discogs) stays.
                fill_row(row);
            }
        } else {
            failed_.insert(key);
        }
        refresh();
    }

    // A static control keeps its own copy of a bitmap with alpha and hands it back on the
    // next change: that copy is ours to free.
    void show_preview(HBITMAP bitmap) {
        const auto previous = reinterpret_cast<HBITMAP>(
            SendMessageW(preview_, STM_SETIMAGE, IMAGE_BITMAP, reinterpret_cast<LPARAM>(bitmap)));
        const bool cached = std::any_of(thumbs_.begin(), thumbs_.end(),
                                        [&](const auto& entry) { return entry.second == previous; });
        if (previous && !cached) DeleteObject(previous);
    }

    // Preview, track list, status line and which buttons make sense.
    void refresh() {
        const ScoredCandidate* c = selection();
        const auto details = details_.find(selected_);
        const bool ready = c && details != details_.end();

        const auto thumb = thumbs_.find(selected_);
        show_preview(thumb == thumbs_.end() ? nullptr : thumb->second);

        std::vector<int> map;
        if (ready) map = map_tracks(local_, details->second.tracks, true);
        fill_tracks(ready ? &details->second : nullptr, map);
        const size_t unmatched = static_cast<size_t>(std::count(map.begin(), map.end(), -1));

        const bool conflict =
            c && (group_.mixed_ids || (!group_.album.mb_album_id.empty() &&
                                       key_of(c->release) != "musicbrainz:" + group_.album.mb_album_id));
        EnableWindow(replace_edition_, conflict);
        const bool tags_possible = ready && unmatched == 0 && !policy_.enabled.empty() &&
                                   (!conflict || checked(replace_edition_));
        EnableWindow(apply_, ready && ((checked(tags_) && tags_possible) || checked(art_)));

        std::string status;
        if (ranked_.empty()) status = searching_ ? "Searching..." : "No releases found. Details are in the console.";
        else if (!ready && failed_.count(selected_)) status = "Could not load this release. Details are in the console.";
        else if (!ready) status = "Loading the release...";
        else if (checked(tags_) && policy_.enabled.empty()) status = "No tag fields are enabled in Preferences.";
        else if (checked(tags_) && unmatched) {
            status = std::to_string(unmatched) + " of " + std::to_string(map.size()) +
                     " files are not on this release: no tags will be written.";
        } else if (checked(tags_) && !tags_possible) {
            status = "The files are tagged with another release. Tick \"Replace edition fields\" to write tags.";
        } else {
            status = std::to_string(ranked_.size()) + " release(s)" + (searching_ ? ", still searching..." : ".");
        }
        if (!silent_.empty()) status += "  No answer from " + silent_ + ".";
        SetWindowTextW(status_, win::widen(status).c_str());
    }

    void fill_tracks(const ReleaseCandidate* release, const std::vector<int>& map) {
        SendMessageW(tracks_, WM_SETREDRAW, FALSE, 0);
        ListView_DeleteAllItems(tracks_);
        for (int i = 0; i < static_cast<int>(local_.size()); ++i) {
            const LocalTrack& file = local_[static_cast<size_t>(i)];
            LVITEMW item{};
            item.iItem = i;
            ListView_InsertItem(tracks_, &item);
            const std::string number = file.number ? std::to_string(file.number) + ". " : std::string();
            set_cell(tracks_, i, 0, win::widen(number + file.title));
            if (!release) continue;
            const int index = map[static_cast<size_t>(i)];
            if (index < 0) {
                set_cell(tracks_, i, 1, L"(no match)");
                continue;
            }
            const TrackInfo& track = release->tracks[static_cast<size_t>(index)];
            const std::string disc = release->disc_count > 1 ? std::to_string(track.disc) + "-" : std::string();
            set_cell(tracks_, i, 1, win::widen(disc + std::to_string(track.number) + ". " + track.title));
            set_cell(tracks_, i, 2, clock_text(track.length_ms));
        }
        SendMessageW(tracks_, WM_SETREDRAW, TRUE, 0);
    }

    void command(int id, int code) {
        if (id == IDCANCEL) {
            DestroyWindow(window_);
        } else if (id == IDOK) {
            apply();
        } else if (code == BN_CLICKED) {
            if (id == kGridId) set_grid(checked(grid_toggle_));
            refresh();
        }
    }

    void apply() {
        const auto details = details_.find(selected_);
        if (details == details_.end() || !IsWindowEnabled(apply_)) return;
        const bool conflict = IsWindowEnabled(replace_edition_) != FALSE;
        Choice choice;
        choice.group = group_;
        choice.release = details->second;
        // cover_for_release uses the art candidates the search hit carried.
        if (const ScoredCandidate* c = selection()) choice.release.art = c->release.art;
        if (checked(tags_) && !policy_.enabled.empty() && (!conflict || checked(replace_edition_))) {
            choice.tracks = map_tracks(local_, choice.release.tracks);
        }
        choice.art = checked(art_);
        choice.only_empty = checked(only_empty_);
        choice.replace_cover = checked(replace_cover_);
        choice.replace_edition = conflict && checked(replace_edition_);
        DestroyWindow(window_);  // Deletes this.
        start_choice_job(std::move(choice));
    }

    const AlbumGroup group_;
    const std::vector<LocalTrack> local_;
    const FieldPolicy policy_;
    const std::shared_ptr<Link> link_;

    std::vector<ScoredCandidate> ranked_;
    std::map<std::string, ReleaseCandidate> details_;
    std::map<std::string, HBITMAP> thumbs_;  // Preview-sized covers; the grid cells are cut from them.
    std::set<std::string> thumb_requested_;  // Fetched or being fetched, so never twice.
    std::map<std::string, int> slots_;       // Release key -> image list index.
    std::set<std::string> loading_;
    std::set<std::string> failed_;
    std::string selected_;
    std::string silent_;  // Sources that failed.
    bool user_picked_ = false;
    bool filling_ = false;
    bool searching_ = false;
    bool grid_ = false;  // Covers instead of the table.
    int grid_side_ = 96;  // Cover size in pixels.
    HIMAGELIST grid_images_ = nullptr;  // Owned by releases_.

    fb2k::CCoreDarkModeHooks dark_;
    int dpi_ = 96;         // Scale of the layout, at most the screen's.
    int screen_dpi_ = 96;
    int cut_ = 0;  // Height taken from the release list, in 96 dpi units.
    HWND window_ = nullptr;
    HFONT font_ = nullptr;
    HFONT small_font_ = nullptr;  // Owned; only when the layout is scaled down.
    HWND releases_ = nullptr;
    HWND preview_ = nullptr;
    HWND tracks_ = nullptr;
    HWND status_ = nullptr;
    HWND tags_ = nullptr;
    HWND art_ = nullptr;
    HWND only_empty_ = nullptr;
    HWND replace_cover_ = nullptr;
    HWND replace_edition_ = nullptr;
    HWND grid_toggle_ = nullptr;
    HWND apply_ = nullptr;
};

}  // namespace

void open_picker(metadb_handle_list_cref tracks) {
    size_t skipped = 0;
    std::vector<AlbumGroup> groups = group_by_album(tracks, skipped);
    if (groups.size() != 1) {
        popup_message::g_show(groups.empty() ? "Nothing to look up: the selection needs local files with an album tag."
                                             : "Select the tracks of one album only.",
                              "Starfetch");
        return;
    }
    auto picker = std::make_unique<Picker>(std::move(groups.front()));
    if (picker->create()) picker.release();  // Owns itself until the window is destroyed.
}

}  // namespace starfetch
