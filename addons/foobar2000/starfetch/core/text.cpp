#include "text.h"

#include <algorithm>
#include <cstdint>

namespace starfetch::text {

namespace {

std::u32string decode(std::string_view in) {
    std::u32string out;
    out.reserve(in.size());
    size_t i = 0;
    while (i < in.size()) {
        const auto b0 = static_cast<unsigned char>(in[i]);
        uint32_t cp = 0xFFFD;
        size_t len = 1;
        if (b0 < 0x80) {
            cp = b0;
        } else if ((b0 & 0xE0) == 0xC0) {
            len = 2;
            cp = b0 & 0x1F;
        } else if ((b0 & 0xF0) == 0xE0) {
            len = 3;
            cp = b0 & 0x0F;
        } else if ((b0 & 0xF8) == 0xF0) {
            len = 4;
            cp = b0 & 0x07;
        } else {
            out += U'�';
            ++i;
            continue;
        }
        if (i + len > in.size()) {
            out += U'�';
            break;
        }
        bool ok = true;
        for (size_t k = 1; k < len; ++k) {
            const auto b = static_cast<unsigned char>(in[i + k]);
            if ((b & 0xC0) != 0x80) { ok = false; break; }
            cp = (cp << 6) | (b & 0x3F);
        }
        if (!ok) {
            out += U'�';
            ++i;
            continue;
        }
        out += static_cast<char32_t>(cp);
        i += len;
    }
    return out;
}

void encode(std::string& out, char32_t cp) {
    if (cp < 0x80) {
        out += static_cast<char>(cp);
    } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | (cp >> 6));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | (cp >> 18));
        out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

// Lowercase + diacritic fold for Latin-1 Supplement and Latin Extended-A.
// Returns the replacement (ASCII, may be 2 chars) or nullptr to keep the code point.
const char* fold(char32_t cp) {
    // U+00C0..U+00FF
    static const char* const latin1[64] = {
        "a", "a", "a", "a", "a", "a", "ae", "c", "e", "e", "e", "e", "i", "i", "i", "i",
        "d", "n", "o", "o", "o", "o", "o", " ", "o", "u", "u", "u", "u", "y", "th", "ss",
        "a", "a", "a", "a", "a", "a", "ae", "c", "e", "e", "e", "e", "i", "i", "i", "i",
        "d", "n", "o", "o", "o", "o", "o", " ", "o", "u", "u", "u", "u", "y", "th", "y",
    };
    if (cp >= 0xC0 && cp <= 0xFF) return latin1[cp - 0xC0];
    // U+0100..U+017F (Latin Extended-A), one entry per code point.
    static const char* const ext_a[128] = {
        "a", "a", "a", "a", "a", "a", "c", "c", "c", "c", "c", "c", "c", "c", "d", "d",     // 0100
        "d", "d", "e", "e", "e", "e", "e", "e", "e", "e", "e", "e", "g", "g", "g", "g",     // 0110
        "g", "g", "g", "g", "h", "h", "h", "h", "i", "i", "i", "i", "i", "i", "i", "i",     // 0120
        "i", "i", "ij", "ij", "j", "j", "k", "k", "k", "l", "l", "l", "l", "l", "l", "l",   // 0130
        "l", "l", "l", "n", "n", "n", "n", "n", "n", "n", "n", "n", "o", "o", "o", "o",     // 0140
        "o", "o", "oe", "oe", "r", "r", "r", "r", "r", "r", "s", "s", "s", "s", "s", "s",   // 0150
        "s", "s", "t", "t", "t", "t", "t", "t", "u", "u", "u", "u", "u", "u", "u", "u",     // 0160
        "u", "u", "u", "u", "w", "w", "y", "y", "y", "z", "z", "z", "z", "z", "z", "s",     // 0170
    };
    if (cp >= 0x100 && cp <= 0x17F) return ext_a[cp - 0x100];
    return nullptr;
}

bool is_ascii_alnum(char32_t c) {
    return (c >= U'a' && c <= U'z') || (c >= U'A' && c <= U'Z') || (c >= U'0' && c <= U'9');
}

bool is_apostrophe(char32_t c) { return c == U'\'' || c == U'’' || c == U'‘' || c == U'`'; }

// Treated as separators besides ASCII punctuation.
bool is_unicode_separator(char32_t c) {
    return (c >= 0x2010 && c <= 0x206F) || c == 0x00A0 || c == 0x3000 || c == 0x00B7 || c == 0xFFFD;
}

std::u32string normalize32(std::string_view in) {
    std::u32string out;
    bool space = true;
    auto put_space = [&] {
        if (!space) {
            out += U' ';
            space = true;
        }
    };
    for (char32_t c : decode(in)) {
        if (is_apostrophe(c)) continue;
        if (c == U'&') {
            put_space();
            out += U"and";
            space = false;
            put_space();
            continue;
        }
        if (c < 0x80) {
            if (is_ascii_alnum(c)) {
                out += (c >= U'A' && c <= U'Z') ? static_cast<char32_t>(c + 32) : c;
                space = false;
            } else {
                put_space();
            }
            continue;
        }
        if (is_unicode_separator(c)) {
            put_space();
            continue;
        }
        if (const char* f = fold(c)) {
            if (f[0] == ' ') {
                put_space();
            } else {
                for (const char* p = f; *p; ++p) out += static_cast<char32_t>(*p);
                space = false;
            }
            continue;
        }
        out += c;
        space = false;
    }
    while (!out.empty() && out.back() == U' ') out.pop_back();
    if (out.rfind(U"the ", 0) == 0 && out.size() > 4) out.erase(0, 4);
    return out;
}

double levenshtein_ratio(const std::u32string& a, const std::u32string& b) {
    constexpr size_t kCap = 256;
    const std::u32string x = a.substr(0, kCap);
    const std::u32string y = b.substr(0, kCap);
    if (x.empty() && y.empty()) return 1.0;
    if (x.empty() || y.empty()) return 0.0;
    std::vector<size_t> prev(y.size() + 1), cur(y.size() + 1);
    for (size_t j = 0; j <= y.size(); ++j) prev[j] = j;
    for (size_t i = 1; i <= x.size(); ++i) {
        cur[0] = i;
        for (size_t j = 1; j <= y.size(); ++j) {
            const size_t cost = x[i - 1] == y[j - 1] ? 0 : 1;
            cur[j] = std::min({prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost});
        }
        std::swap(prev, cur);
    }
    const double dist = static_cast<double>(prev[y.size()]);
    return 1.0 - dist / static_cast<double>(std::max(x.size(), y.size()));
}

}  // namespace

std::string url_encode(std::string_view in) {
    static const char hex[] = "0123456789ABCDEF";
    std::string out;
    out.reserve(in.size() * 3);
    for (const char ch : in) {
        const auto c = static_cast<unsigned char>(ch);
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' ||
            c == '.' || c == '~') {
            out += static_cast<char>(c);
        } else {
            out += '%';
            out += hex[c >> 4];
            out += hex[c & 0x0F];
        }
    }
    return out;
}

std::string lucene_escape(std::string_view in) {
    static constexpr std::string_view specials = "+-&|!(){}[]^\"~*?:\\/";
    std::string out;
    out.reserve(in.size() + 8);
    for (const char c : in) {
        if (specials.find(c) != std::string_view::npos) out += '\\';
        out += c;
    }
    return out;
}

std::string normalize(std::string_view in) {
    std::string out;
    for (const char32_t c : normalize32(in)) encode(out, c);
    return out;
}

std::string strip_qualifiers(std::string_view in) {
    std::string s = trim(in);
    for (;;) {
        if (s.empty()) return s;
        const char last = s.back();
        const char open = last == ')' ? '(' : last == ']' ? '[' : '\0';
        if (!open) return s;
        const size_t pos = s.rfind(open);
        if (pos == std::string::npos || pos == 0) return s;
        std::string rest = trim(std::string_view(s).substr(0, pos));
        if (rest.empty()) return s;
        s = std::move(rest);
    }
}

double similarity(std::string_view a, std::string_view b) {
    const double raw = levenshtein_ratio(normalize32(a), normalize32(b));
    const double stripped = levenshtein_ratio(normalize32(strip_qualifiers(a)), normalize32(strip_qualifiers(b)));
    return std::max(raw, stripped);
}

std::string trim(std::string_view in) {
    const auto is_space = [](char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; };
    size_t b = 0;
    size_t e = in.size();
    while (b < e && is_space(in[b])) ++b;
    while (e > b && is_space(in[e - 1])) --e;
    return std::string(in.substr(b, e - b));
}

std::string year_of(std::string_view date) {
    const std::string t = trim(date);
    if (t.size() < 4) return {};
    for (size_t k = 0; k < 4; ++k) {
        if (t[k] < '0' || t[k] > '9') return {};
    }
    return t.substr(0, 4);
}

NumberOf parse_number_of(std::string_view in) {
    NumberOf r;
    auto read_int = [](std::string_view s) {
        int v = 0;
        bool any = false;
        for (const char c : s) {
            if (c >= '0' && c <= '9') {
                if (v < 100000) v = v * 10 + (c - '0');
                any = true;
            } else if (any) {
                break;
            } else if (c != ' ') {
                return 0;
            }
        }
        return v;
    };
    const size_t slash = in.find('/');
    r.number = read_int(in.substr(0, slash));
    if (slash != std::string_view::npos) r.total = read_int(in.substr(slash + 1));
    return r;
}

std::vector<std::string> split(std::string_view in, char sep) {
    std::vector<std::string> out;
    size_t start = 0;
    for (;;) {
        const size_t pos = in.find(sep, start);
        out.emplace_back(in.substr(start, pos == std::string_view::npos ? std::string_view::npos : pos - start));
        if (pos == std::string_view::npos) return out;
        start = pos + 1;
    }
}

}  // namespace starfetch::text
