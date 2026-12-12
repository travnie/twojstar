// The plain Win32 pieces the preferences page and the release picker share.
#pragma once

#include <windows.h>

namespace starfetch {

// A dialog-coloured window class. Safe to call for every window.
inline bool register_window_class(const wchar_t* name, WNDPROC proc, HINSTANCE instance) {
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = proc;
    wc.hInstance = instance;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = reinterpret_cast<HBRUSH>(static_cast<INT_PTR>(COLOR_BTNFACE + 1));
    wc.lpszClassName = name;
    return RegisterClassExW(&wc) != 0 || GetLastError() == ERROR_CLASS_ALREADY_EXISTS;
}

// The object passed to CreateWindowExW, for use in the window procedure.
template <class T>
T* window_object(HWND window, UINT message, LPARAM lp) {
    if (message == WM_NCCREATE) {
        const auto* create = reinterpret_cast<const CREATESTRUCTW*>(lp);
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(create->lpCreateParams));
    }
    return reinterpret_cast<T*>(GetWindowLongPtrW(window, GWLP_USERDATA));
}

// WM_ERASEBKGND with the dialog brush, so the dark mode hook can supply its own.
inline LRESULT erase_dialog_background(HWND window, WPARAM wp) {
    RECT rc{};
    GetClientRect(window, &rc);
    auto brush =
        reinterpret_cast<HBRUSH>(SendMessageW(window, WM_CTLCOLORDLG, wp, reinterpret_cast<LPARAM>(window)));
    FillRect(reinterpret_cast<HDC>(wp), &rc, brush ? brush : GetSysColorBrush(COLOR_BTNFACE));
    return 1;
}

inline HFONT dialog_font(HWND owner) {
    const auto font = reinterpret_cast<HFONT>(SendMessageW(owner, WM_GETFONT, 0, 0));
    return font ? font : static_cast<HFONT>(GetStockObject(DEFAULT_GUI_FONT));
}

// A visible child control; the position is in pixels already.
inline HWND add_control(HWND parent, HINSTANCE instance, HFONT font, const wchar_t* type, const wchar_t* text,
                        DWORD style, int id, int x, int y, int w, int h) {
    const HWND control = CreateWindowExW(0, type, text, WS_CHILD | WS_VISIBLE | style, x, y, w, h, parent,
                                         reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), instance, nullptr);
    SendMessageW(control, WM_SETFONT, reinterpret_cast<WPARAM>(font), TRUE);
    return control;
}

}  // namespace starfetch
