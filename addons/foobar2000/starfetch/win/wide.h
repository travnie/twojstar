// UTF-8 <-> UTF-16.
#pragma once

#include <windows.h>

#include <string>
#include <string_view>

namespace starfetch::win {

inline std::wstring widen(std::string_view in) {
    if (in.empty()) return {};
    const int n = MultiByteToWideChar(CP_UTF8, 0, in.data(), static_cast<int>(in.size()), nullptr, 0);
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, in.data(), static_cast<int>(in.size()), out.data(), n);
    return out;
}

inline std::string narrow(std::wstring_view in) {
    if (in.empty()) return {};
    const int n = WideCharToMultiByte(CP_UTF8, 0, in.data(), static_cast<int>(in.size()), nullptr, 0, nullptr, nullptr);
    std::string out(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, in.data(), static_cast<int>(in.size()), out.data(), n, nullptr, nullptr);
    return out;
}

}  // namespace starfetch::win
