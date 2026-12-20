// Preferences > Tools > Starfetch: which tag fields to fetch, and the optional Discogs token and Last.fm key.
#include <windows.h>

#include <foobar2000/SDK/foobar2000.h>
#include <foobar2000/SDK/coreDarkMode.h>

#include "../win/wide.h"
#include "config.h"
#include "window.h"

#include <algorithm>
#include <iterator>
#include <string>
#include <vector>

namespace starfetch {

namespace {

// {79E42E86-5E91-44B5-B76B-B3AC707CDC5C}
constexpr GUID kPageGuid = {0x79e42e86, 0x5e91, 0x44b5, {0xb7, 0x6b, 0xb3, 0xac, 0x70, 0x7c, 0xdc, 0x5c}};
constexpr const wchar_t* kWindowClass = L"StarfetchPreferences";
constexpr int kSkipId = 100;
constexpr int kShowKeysId = 101;
constexpr int kTokenId = 102;  // Discogs.
constexpr int kKeyId = 103;    // Last.fm.
constexpr int kFirstFieldId = 200;

class Page : public preferences_page_instance {
public:
    Page(fb2k::hwnd_t parent, preferences_page_callback::ptr callback) : callback_(std::move(callback)) {
        const HINSTANCE instance = core_api::get_my_instance();
        register_window_class(kWindowClass, &window_proc, instance);
        RECT client{};
        GetClientRect(parent, &client);
        window_ = CreateWindowExW(WS_EX_CONTROLPARENT, kWindowClass, L"", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN, 0, 0,
                                  client.right, client.bottom, parent, nullptr, instance, this);
        if (!window_) return;
        create_controls(instance, parent);
        show(load_policy());
        SetWindowTextW(token_, win::widen(load_discogs_token()).c_str());
        SetWindowTextW(key_, win::widen(load_lastfm_key()).c_str());
        ready_ = true;  // From here on, edits tell foobar2000 the page changed.
        dark_.AddDialogWithControls(window_);
    }

    ~Page() {
        if (window_ && IsWindow(window_)) DestroyWindow(window_);
    }

    t_uint32 get_state() override {
        t_uint32 state = preferences_state::resettable | preferences_state::dark_mode_supported;
        const FieldPolicy shown = ticked(), saved = load_policy();
        if (shown.skip_existing != saved.skip_existing || sorted(shown.enabled) != sorted(saved.enabled) ||
            token_text() != load_discogs_token() || key_text() != load_lastfm_key()) {
            state |= preferences_state::changed;
        }
        return state;
    }

    fb2k::hwnd_t get_wnd() override { return window_; }

    void apply() override {
        save_policy(ticked());
        save_discogs_token(token_text());
        save_lastfm_key(key_text());
        callback_->on_state_changed();
    }

    // Restores the field choices only: a pasted token is not something to lose on "Reset".
    void reset() override {
        show(default_policy());
        callback_->on_state_changed();
    }

private:
    static std::vector<std::string> sorted(std::vector<std::string> v) {
        std::sort(v.begin(), v.end());
        return v;
    }

    static LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wp, LPARAM lp) {
        auto* self = window_object<Page>(window, message, lp);
        if (self) {
            if (message == WM_COMMAND && LOWORD(wp) == kShowKeysId && HIWORD(wp) == BN_CLICKED) self->toggle_token_mask();
            if (self->ready_ && message == WM_COMMAND && (HIWORD(wp) == BN_CLICKED || HIWORD(wp) == EN_CHANGE)) {
                self->callback_->on_state_changed();
            }
            if (message == WM_DESTROY) self->window_ = nullptr;
            if (message == WM_ERASEBKGND) return erase_dialog_background(window, wp);
        }
        return DefWindowProcW(window, message, wp, lp);
    }

    void create_controls(HINSTANCE instance, HWND parent) {
        const HFONT font = dialog_font(parent);
        const int dpi = static_cast<int>(GetDpiForWindow(window_));
        const auto px = [dpi](int v) { return MulDiv(v, dpi, 96); };

        const auto add = [&](const wchar_t* type, const std::wstring& text, DWORD style, int id, int x, int y, int w) {
            return add_control(window_, instance, font, type, text.c_str(), style, id, px(x), px(y), px(w), px(20));
        };
        constexpr DWORD kCheck = BS_AUTOCHECKBOX | WS_TABSTOP;

        add(L"STATIC", L"Tag fields to fetch:", SS_LEFT, 0, 8, 8, 400);
        const auto& fields = known_fields();
        const int rows = static_cast<int>((fields.size() + 1) / 2);
        for (int i = 0; i < static_cast<int>(fields.size()); ++i) {
            boxes_.push_back(add(L"BUTTON", win::widen(fields[static_cast<size_t>(i)].label), kCheck,
                                 kFirstFieldId + i, 8 + (i / rows) * 210, 32 + (i % rows) * 21, 200));
        }
        const int below = 32 + rows * 21 + 10;
        skip_ = add(L"BUTTON", L"Skip fields that already have a value (never overwrite)", kCheck, kSkipId, 8, below, 420);
        add(L"STATIC", L"The fetch commands add cover art only where there is none.", SS_LEFT, 0, 8, below + 28, 420);

        // Two keyed sources in one block: a page this tall must still fit in the preferences pane.
        const int keys = below + 56;
        add(L"STATIC", L"Optional keys for more sources, tried after the free ones:", SS_LEFT, 0, 8, keys, 420);
        const auto key_row = [&](const wchar_t* label, int id, int y) {
            add(L"STATIC", label, SS_LEFT, 0, 8, y + 3, 110);
            const HWND edit = CreateWindowExW(WS_EX_CLIENTEDGE, L"EDIT", L"",
                                              WS_CHILD | WS_VISIBLE | WS_TABSTOP | ES_AUTOHSCROLL | ES_PASSWORD, px(120),
                                              px(y), px(210), px(22), window_,
                                              reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), instance, nullptr);
            SendMessageW(edit, WM_SETFONT, reinterpret_cast<WPARAM>(font), TRUE);
            SendMessageW(edit, EM_SETLIMITTEXT, 128, 0);
            return edit;
        };
        token_ = key_row(L"Discogs token", kTokenId, keys + 22);
        key_ = key_row(L"Last.fm API key", kKeyId, keys + 46);
        show_keys_ = add(L"BUTTON", L"Show", kCheck, kShowKeysId, 340, keys + 22, 80);
        add(L"STATIC", L"Discogs: token from Settings > Developers. Last.fm: key from last.fm/api/account/create.", SS_LEFT, 0, 8,
            keys + 74, 440);
        add(L"STATIC", L"Stored as plain text in foobar2000's configuration. Reset keeps them.", SS_LEFT, 0, 8, keys + 94, 440);
    }

    std::string token_text() const { return trimmed_text(token_); }
    std::string key_text() const { return trimmed_text(key_); }

    static std::string trimmed_text(HWND edit) {
        wchar_t buffer[160] = {};
        GetWindowTextW(edit, buffer, static_cast<int>(std::size(buffer)));
        std::string text = win::narrow(buffer);
        const auto blank = [](char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; };
        while (!text.empty() && blank(text.back())) text.pop_back();
        while (!text.empty() && blank(text.front())) text.erase(text.begin());
        return text;
    }

    void toggle_token_mask() {
        const bool visible = SendMessageW(show_keys_, BM_GETCHECK, 0, 0) == BST_CHECKED;
        for (const HWND edit : {token_, key_}) {
            SendMessageW(edit, EM_SETPASSWORDCHAR, visible ? 0 : 0x25CF, 0);
            InvalidateRect(edit, nullptr, TRUE);
        }
    }

    void show(const FieldPolicy& policy) {
        const auto& fields = known_fields();
        for (size_t i = 0; i < boxes_.size(); ++i) {
            const bool on = std::find(policy.enabled.begin(), policy.enabled.end(), fields[i].name) != policy.enabled.end();
            SendMessageW(boxes_[i], BM_SETCHECK, on ? BST_CHECKED : BST_UNCHECKED, 0);
        }
        SendMessageW(skip_, BM_SETCHECK, policy.skip_existing ? BST_CHECKED : BST_UNCHECKED, 0);
    }

    FieldPolicy ticked() const {
        FieldPolicy policy;
        const auto& fields = known_fields();
        for (size_t i = 0; i < boxes_.size(); ++i) {
            if (SendMessageW(boxes_[i], BM_GETCHECK, 0, 0) == BST_CHECKED) policy.enabled.emplace_back(fields[i].name);
        }
        policy.skip_existing = SendMessageW(skip_, BM_GETCHECK, 0, 0) == BST_CHECKED;
        return policy;
    }

    preferences_page_callback::ptr callback_;
    fb2k::CCoreDarkModeHooks dark_;
    HWND window_ = nullptr;
    HWND skip_ = nullptr;
    HWND token_ = nullptr;  // Discogs.
    HWND key_ = nullptr;    // Last.fm.
    HWND show_keys_ = nullptr;
    bool ready_ = false;
    std::vector<HWND> boxes_;
};

class PreferencesPage : public preferences_page_v3 {
public:
    const char* get_name() override { return "Starfetch"; }
    GUID get_guid() override { return kPageGuid; }
    GUID get_parent_guid() override { return preferences_page::guid_tools; }
    preferences_page_instance::ptr instantiate(fb2k::hwnd_t parent, preferences_page_callback::ptr callback) override {
        return new service_impl_t<Page>(parent, callback);
    }
};

preferences_page_factory_t<PreferencesPage> g_page;

}  // namespace

}  // namespace starfetch
