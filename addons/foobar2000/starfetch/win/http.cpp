#include "http.h"

#include "sources.h"
#include "wide.h"

#include <windows.h>
#include <winhttp.h>

#include <chrono>
#include <map>
#include <mutex>
#include <thread>

namespace starfetch::win {

namespace {

using clock = std::chrono::steady_clock;

// Shared by every client so parallel jobs still respect each host's limit.
std::mutex g_pace_mutex;
std::map<std::string, clock::time_point> g_next_slot;

int reserve_slot(const std::string& host) {
    const int gap = sources::min_interval_ms(host);
    if (gap <= 0) return 0;
    const std::lock_guard<std::mutex> lock(g_pace_mutex);
    const auto now = clock::now();
    auto& next = g_next_slot[host];
    const auto start = next > now ? next : now;
    next = start + std::chrono::milliseconds(gap);
    return static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(start - now).count());
}

struct Handle {
    HINTERNET h = nullptr;
    ~Handle() {
        if (h) WinHttpCloseHandle(h);
    }
};

std::string last_error(const char* what) {
    return std::string(what) + " failed (WinHTTP error " + std::to_string(GetLastError()) + ")";
}

}  // namespace

HttpClient::HttpClient(const std::string& user_agent, std::function<bool()> cancelled)
    : cancelled_(std::move(cancelled)) {
    session_ = WinHttpOpen(widen(user_agent).c_str(), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME,
                           WINHTTP_NO_PROXY_BYPASS, 0);
    if (session_) {
        WinHttpSetTimeouts(static_cast<HINTERNET>(session_), 10000, 10000, 15000, 20000);
        DWORD decompress = WINHTTP_DECOMPRESSION_FLAG_ALL;
        WinHttpSetOption(static_cast<HINTERNET>(session_), WINHTTP_OPTION_DECOMPRESSION, &decompress,
                         sizeof decompress);
    }
}

HttpClient::~HttpClient() {
    if (session_) WinHttpCloseHandle(static_cast<HINTERNET>(session_));
}

bool HttpClient::wait(int ms) const {
    const auto end = clock::now() + std::chrono::milliseconds(ms);
    while (clock::now() < end) {
        if (is_cancelled()) return false;
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
    return !is_cancelled();
}

void HttpClient::set_credential(const std::string& host, const std::string& header, const std::string& query) {
    if (header.empty() && query.empty()) {
        credentials_.erase(host);
    } else {
        credentials_[host] = {header, query};
    }
}

HttpResponse HttpClient::get(const std::string& url, const std::string& extra_headers, size_t max_bytes) {
    std::string target = sources::prefer_https(url);
    const std::string host = sources::host_of(target);
    std::string headers = extra_headers;
    const auto credential = credentials_.find(host);
    if (credential != credentials_.end()) {
        if (!credential->second.header.empty()) headers += (headers.empty() ? "" : "\r\n") + credential->second.header;
        if (!credential->second.query.empty()) {
            target += (target.find('?') == std::string::npos ? '?' : '&') + credential->second.query;
        }
    }
    const bool follow_redirects = credential == credentials_.end();
    HttpResponse r;
    for (int attempt = 0; attempt < 3; ++attempt) {
        if (!wait(reserve_slot(host))) {
            r = {};
            r.error = "cancelled";
            return r;
        }
        int retry_after_ms = 0;
        r = get_once(target, headers, max_bytes, follow_redirects, retry_after_ms);
        // A timeout or dropped connection (status 0) gets one more try: otherwise a slow
        // MusicBrainz hands the album to a lesser source.
        if (r.status != 429 && r.status != 503 && !(r.status == 0 && attempt == 0)) return r;
        const int backoff = retry_after_ms > 0 ? retry_after_ms : 2000 * (attempt + 1);
        if (attempt == 2 || !wait(backoff > 10000 ? 10000 : backoff)) break;
    }
    return r;
}

HttpResponse HttpClient::get_once(const std::string& url, const std::string& headers, size_t max_bytes,
                                  bool follow_redirects, int& retry_after_ms) {
    HttpResponse r;
    if (!session_) {
        r.error = "WinHTTP session unavailable";
        return r;
    }
    if (url.rfind("https://", 0) != 0) {
        r.error = "refusing non-HTTPS URL";
        return r;
    }
    const std::wstring wurl = widen(url);
    URL_COMPONENTS parts{};
    parts.dwStructSize = sizeof parts;
    parts.dwHostNameLength = static_cast<DWORD>(-1);
    parts.dwUrlPathLength = static_cast<DWORD>(-1);
    parts.dwExtraInfoLength = static_cast<DWORD>(-1);
    if (!WinHttpCrackUrl(wurl.c_str(), 0, 0, &parts)) {
        r.error = last_error("URL parsing");
        return r;
    }
    const std::wstring host(parts.lpszHostName, parts.dwHostNameLength);
    std::wstring path(parts.lpszUrlPath, parts.dwUrlPathLength);
    path.append(parts.lpszExtraInfo, parts.dwExtraInfoLength);

    Handle connect{WinHttpConnect(static_cast<HINTERNET>(session_), host.c_str(), parts.nPort, 0)};
    if (!connect.h) {
        r.error = last_error("connect");
        return r;
    }
    Handle request{WinHttpOpenRequest(connect.h, L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER,
                                      WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE)};
    if (!request.h) {
        r.error = last_error("request");
        return r;
    }
    if (!follow_redirects) {
        DWORD disable = WINHTTP_DISABLE_REDIRECTS;
        WinHttpSetOption(request.h, WINHTTP_OPTION_DISABLE_FEATURE, &disable, sizeof disable);
    }
    const std::wstring wheaders = widen(headers);
    if (!WinHttpSendRequest(request.h, wheaders.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : wheaders.c_str(),
                            wheaders.empty() ? 0 : static_cast<DWORD>(-1), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
        !WinHttpReceiveResponse(request.h, nullptr)) {
        r.error = last_error("request");
        return r;
    }
    DWORD status = 0;
    DWORD size = sizeof status;
    WinHttpQueryHeaders(request.h, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX,
                        &status, &size, WINHTTP_NO_HEADER_INDEX);
    r.status = static_cast<int>(status);
    DWORD retry_after = 0;
    size = sizeof retry_after;
    if (WinHttpQueryHeaders(request.h, WINHTTP_QUERY_RETRY_AFTER | WINHTTP_QUERY_FLAG_NUMBER,
                            WINHTTP_HEADER_NAME_BY_INDEX, &retry_after, &size, WINHTTP_NO_HEADER_INDEX) &&
        retry_after <= 3600) {
        retry_after_ms = static_cast<int>(retry_after) * 1000;
    }
    if (r.status != 200) {
        r.error = "HTTP " + std::to_string(r.status);
        return r;
    }
    for (;;) {
        if (is_cancelled()) {
            r.error = "cancelled";
            break;
        }
        DWORD available = 0;
        if (!WinHttpQueryDataAvailable(request.h, &available)) {
            r.error = last_error("read");
            r.status = 0;  // Incomplete response: retried.
            break;
        }
        if (available == 0) break;
        if (r.body.size() + available > max_bytes) {
            r.error = "response too large";
            break;
        }
        const size_t old = r.body.size();
        r.body.resize(old + available);
        DWORD read = 0;
        if (!WinHttpReadData(request.h, r.body.data() + old, available, &read)) {
            r.error = last_error("read");
            r.status = 0;
            break;
        }
        r.body.resize(old + read);
        if (read == 0) break;
    }
    if (!r.error.empty()) r.body.clear();
    return r;
}

}  // namespace starfetch::win
