// HTTPS GET over WinHTTP with per-host rate limiting, retry and cancellation.
#pragma once

#include <functional>
#include <map>
#include <string>

namespace starfetch::win {

struct HttpResponse {
    int status = 0;     // 0 = no complete response.
    std::string body;   // Raw bytes.
    std::string error;  // Empty when status is 200.

    bool ok() const { return status == 200 && error.empty(); }
};

class HttpClient {
public:
    // `cancelled` is polled between waits and reads; may be empty.
    HttpClient(const std::string& user_agent, std::function<bool()> cancelled);
    ~HttpClient();
    HttpClient(const HttpClient&) = delete;
    HttpClient& operator=(const HttpClient&) = delete;

    // https:// only (http URLs of known hosts are upgraded). Retries 429/503 twice, a
    // transport error once.
    // `headers`: extra "Name: value" lines joined with CRLF.
    HttpResponse get(const std::string& url, const std::string& headers = {}, size_t max_bytes = 16u * 1024 * 1024);

    // Adds `header` ("Name: value", e.g. an API token) and/or `query` ("name=value", for an API
    // that wants its key in the URL) to every request to exactly `host` (lower case). The query
    // pair is appended inside get(), so the caller's URL, and every note or ID built from it,
    // never holds the secret. Those requests do not follow redirects, so the secret cannot
    // reach another server. Both empty removes the entry.
    void set_credential(const std::string& host, const std::string& header, const std::string& query = {});
    bool has_credential(const std::string& host) const { return credentials_.count(host) != 0; }

    bool is_cancelled() const { return cancelled_ && cancelled_(); }

private:
    HttpResponse get_once(const std::string& url, const std::string& headers, size_t max_bytes, bool follow_redirects,
                          int& retry_after_ms);
    bool wait(int ms) const;  // False when cancelled.

    void* session_ = nullptr;
    std::function<bool()> cancelled_;
    struct Credential {
        std::string header;  // "Name: value" line, may be empty.
        std::string query;   // "name=value" pair, may be empty.
    };
    std::map<std::string, Credential> credentials_;  // By host.
};

}  // namespace starfetch::win
