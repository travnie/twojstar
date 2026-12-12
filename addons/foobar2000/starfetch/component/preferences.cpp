// Preferences > Tools > Starfetch: which tag fields to fetch.
#include <windows.h>

#include <foobar2000/SDK/foobar2000.h>
#include <foobar2000/SDK/coreDarkMode.h>

#include "../win/wide.h"
#include "config.h"

#include <algorithm>
#include <vector>

namespace starfetch {

namespace {

// {79E42E86-5E91-44B5-B76B-B3AC707CDC5C}
constexpr GUID kPageGuid = {0x79e42e86, 0x5e91, 0x44b5, {0xb7, 0x6b, 0xb3, 0xac, 0x70, 0x7c, 0xdc, 0x5c}};
constexpr const wchar_t* kWindowClass = L"StarfetchPreferences";
constexpr int kSkipId = 100;
constexpr int kFirstFieldId = 200;

class Page : public preferences_page_instance {
public:
    Page(fb2k::hwnd_t parent, preferences_page_callback::ptr callback) : callback_(std::move(callback)) {
        const HINSTANCE instance = core_api::get_my_instance();
        register_class(instance);
        RECT client{};
        GetClientRect(parent, &client);
        window_ = CreateWindowExW(WS_EX_CONTROLPARENT, kWindowClass, L"", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN, 0, 0,
                                  client.right, client.bottom, parent, nullptr, instance, this);
        if (!window_) return;
        create_controls(instance, parent);
        show(load_policy());
        dark_.AddDialogWithControls(window_);
    }

    ~Page() {
        if (window_ && IsWindow(window_)) DestroyWindow(window_);
    }

    t_uint32 get_state() override {
        t_uint32 state = preferences_state::resettable | preferences_state::dark_mode_supported;
        const FieldPolicy shown = ticked(), saved = load_policy();
        if (shown.skip_existing != saved.skip_existing || sorted(shown.enabled) != sorted(saved.enabled)) {
            state |= preferences_state::changed;
        }
        return state;
    }

    fb2k::hwnd_t get_wnd() override { return window_; }

    void apply() override {
        save_policy(ticked());
        callback_->on_state_changed();
    }

    void reset() override {
        show(default_policy());
        callback_->on_state_changed();
    }

private:
    static std::vector<std::string> sorted(std::vector<std::string> v) {
        std::sort(v.begin(), v.end());
        return v;
    }

    static void register_class(HINSTANCE instance) {
        static bool registered = false;
        if (registered) return;
        WNDCLASSEXW wc{};
        wc.cbSize = sizeof(wc);
        wc.lpfnWndProc = &window_proc;
        wc.hInstance = instance;
        wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wc.hbrBackground = reinterpret_cast<HBRUSH>(static_cast<INT_PTR>(COLOR_BTNFACE + 1));
        wc.lpszClassName = kWindowClass;
        registered = RegisterClassExW(&wc) != 0 || GetLastError() == ERROR_CLASS_ALREADY_EXISTS;
    }

    static LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wp, LPARAM lp) {
        if (message == WM_NCCREATE) {
            const auto* create = reinterpret_cast<const CREATESTRUCTW*>(lp);
            SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(create->lpCreateParams));
        }
        auto* self = reinterpret_cast<Page*>(GetWindowLongPtrW(window, GWLP_USERDATA));
        if (self) {
            if (message == WM_COMMAND && HIWORD(wp) == BN_CLICKED) self->callback_->on_state_changed();
            if (message == WM_DESTROY) self->window_ = nullptr;
            if (message == WM_ERASEBKGND) {
                // Ask for the dialog brush so the dark mode hook can supply its own.
                RECT rc{};
                GetClientRect(window, &rc);
                auto brush = reinterpret_cast<HBRUSH>(SendMessageW(window, WM_CTLCOLORDLG, wp,
                                                                   reinterpret_cast<LPARAM>(window)));
                FillRect(reinterpret_cast<HDC>(wp), &rc, brush ? brush : GetSysColorBrush(COLOR_BTNFACE));
                return 1;
            }
        }
        return DefWindowProcW(window, message, wp, lp);
    }

    void create_controls(HINSTANCE instance, HWND parent) {
        auto font = reinterpret_cast<HFONT>(SendMessageW(parent, WM_GETFONT, 0, 0));
        if (!font) font = static_cast<HFONT>(GetStockObject(DEFAULT_GUI_FONT));
        const int dpi = static_cast<int>(GetDpiForWindow(window_));
        const auto px = [dpi](int v) { return MulDiv(v, dpi, 96); };

        const auto add = [&](const wchar_t* type, const std::wstring& text, DWORD style, int id, int x, int y, int w) {
            const HWND control =
                CreateWindowExW(0, type, text.c_str(), WS_CHILD | WS_VISIBLE | style, px(x), px(y), px(w), px(20),
                                window_, reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), instance, nullptr);
            SendMessageW(control, WM_SETFONT, reinterpret_cast<WPARAM>(font), TRUE);
            return control;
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
        add(L"STATIC", L"Cover art is only added where there is none.", SS_LEFT, 0, 8, below + 28, 420);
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
