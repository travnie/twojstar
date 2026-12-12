#include "json.h"

#include <charconv>
#include <cmath>
#include <cstdint>
#include <stdexcept>

namespace starfetch::json {

namespace {

constexpr int kMaxDepth = 128;

struct ParseError : std::runtime_error {
    size_t offset;
    ParseError(const char* what, size_t at) : std::runtime_error(what), offset(at) {}
};

void append_utf8(std::string& out, uint32_t cp) {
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

class Parser {
public:
    explicit Parser(std::string_view text) : s_(text) {}

    Value run() {
        skip_bom();
        Value v = value(0);
        ws();
        if (i_ != s_.size()) fail("trailing data");
        return v;
    }

private:
    std::string_view s_;
    size_t i_ = 0;

    [[noreturn]] void fail(const char* what) const { throw ParseError(what, i_); }

    void skip_bom() {
        if (s_.size() >= 3 && static_cast<unsigned char>(s_[0]) == 0xEF &&
            static_cast<unsigned char>(s_[1]) == 0xBB && static_cast<unsigned char>(s_[2]) == 0xBF) {
            i_ = 3;
        }
    }

    void ws() {
        while (i_ < s_.size() && (s_[i_] == ' ' || s_[i_] == '\t' || s_[i_] == '\n' || s_[i_] == '\r')) ++i_;
    }

    char peek() {
        ws();
        if (i_ >= s_.size()) fail("unexpected end");
        return s_[i_];
    }

    void expect_word(std::string_view word) {
        if (s_.substr(i_, word.size()) != word) fail("invalid literal");
        i_ += word.size();
    }

    Value value(int depth) {
        if (depth > kMaxDepth) fail("nesting too deep");
        Value v;
        switch (peek()) {
            case '{': object(v, depth); break;
            case '[': array(v, depth); break;
            case '"': v.type = Type::String; v.string = string(); break;
            case 't': expect_word("true"); v.type = Type::Bool; v.boolean = true; break;
            case 'f': expect_word("false"); v.type = Type::Bool; break;
            case 'n': expect_word("null"); break;
            default: v.type = Type::Number; v.number = number(); break;
        }
        return v;
    }

    void object(Value& v, int depth) {
        v.type = Type::Object;
        ++i_;
        if (peek() == '}') { ++i_; return; }
        for (;;) {
            if (peek() != '"') fail("expected key");
            v.keys.push_back(string());
            if (peek() != ':') fail("expected ':'");
            ++i_;
            v.items.push_back(value(depth + 1));
            const char c = peek();
            ++i_;
            if (c == '}') return;
            if (c != ',') fail("expected ',' or '}'");
        }
    }

    void array(Value& v, int depth) {
        v.type = Type::Array;
        ++i_;
        if (peek() == ']') { ++i_; return; }
        for (;;) {
            v.items.push_back(value(depth + 1));
            const char c = peek();
            ++i_;
            if (c == ']') return;
            if (c != ',') fail("expected ',' or ']'");
        }
    }

    uint32_t hex4() {
        if (i_ + 4 > s_.size()) fail("short \\u escape");
        uint32_t cp = 0;
        for (int k = 0; k < 4; ++k) {
            const char c = s_[i_++];
            cp <<= 4;
            if (c >= '0' && c <= '9') cp |= static_cast<uint32_t>(c - '0');
            else if (c >= 'a' && c <= 'f') cp |= static_cast<uint32_t>(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') cp |= static_cast<uint32_t>(c - 'A' + 10);
            else fail("bad \\u escape");
        }
        return cp;
    }

    // Code point after "\u". Unpaired surrogates become U+FFFD; a following escape that is
    // not the matching low half is left in place to be decoded on its own.
    uint32_t code_point() {
        const uint32_t cp = hex4();
        if (cp >= 0xDC00 && cp <= 0xDFFF) return 0xFFFD;
        if (cp < 0xD800 || cp > 0xDBFF) return cp;
        if (i_ + 2 > s_.size() || s_[i_] != '\\' || s_[i_ + 1] != 'u') return 0xFFFD;
        const size_t next = i_;
        i_ += 2;
        const uint32_t lo = hex4();
        if (lo >= 0xDC00 && lo <= 0xDFFF) return 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
        i_ = next;
        return 0xFFFD;
    }

    // Copies one raw multi-byte sequence whose lead byte was just consumed. JSON text must be
    // UTF-8: overlong forms, surrogates and values past U+10FFFF are errors.
    void raw_utf8(std::string& out, unsigned char lead) {
        const size_t len = (lead >= 0xC2 && lead <= 0xDF) ? 2
                           : (lead >= 0xE0 && lead <= 0xEF) ? 3
                           : (lead >= 0xF0 && lead <= 0xF4) ? 4
                                                            : 0;
        if (len == 0 || i_ + len - 1 > s_.size()) fail("invalid UTF-8");
        // The second byte has a narrower range after E0, ED, F0 and F4.
        const unsigned lo = lead == 0xE0 ? 0xA0 : lead == 0xF0 ? 0x90 : 0x80;
        const unsigned hi = lead == 0xED ? 0x9F : lead == 0xF4 ? 0x8F : 0xBF;
        out += static_cast<char>(lead);
        for (size_t k = 1; k < len; ++k) {
            const auto b = static_cast<unsigned char>(s_[i_++]);
            if (b < (k == 1 ? lo : 0x80u) || b > (k == 1 ? hi : 0xBFu)) fail("invalid UTF-8");
            out += static_cast<char>(b);
        }
    }

    std::string string() {
        ++i_;  // opening quote
        std::string out;
        for (;;) {
            if (i_ >= s_.size()) fail("unterminated string");
            const char c = s_[i_++];
            if (c == '"') return out;
            if (static_cast<unsigned char>(c) < 0x20) fail("control character in string");
            if (static_cast<unsigned char>(c) >= 0x80) {
                raw_utf8(out, static_cast<unsigned char>(c));
                continue;
            }
            if (c != '\\') { out += c; continue; }
            if (i_ >= s_.size()) fail("unterminated escape");
            switch (s_[i_++]) {
                case '"': out += '"'; break;
                case '\\': out += '\\'; break;
                case '/': out += '/'; break;
                case 'b': out += '\b'; break;
                case 'f': out += '\f'; break;
                case 'n': out += '\n'; break;
                case 'r': out += '\r'; break;
                case 't': out += '\t'; break;
                case 'u': append_utf8(out, code_point()); break;
                default: fail("bad escape");
            }
        }
    }

    double number() {
        const size_t start = i_;
        if (i_ < s_.size() && s_[i_] == '-') ++i_;
        auto digits = [&] {
            const size_t from = i_;
            while (i_ < s_.size() && s_[i_] >= '0' && s_[i_] <= '9') ++i_;
            return i_ > from;
        };
        if (i_ + 1 < s_.size() && s_[i_] == '0' && s_[i_ + 1] >= '0' && s_[i_ + 1] <= '9') fail("leading zero");
        if (!digits()) fail("invalid value");
        if (i_ < s_.size() && s_[i_] == '.') { ++i_; if (!digits()) fail("bad fraction"); }
        if (i_ < s_.size() && (s_[i_] == 'e' || s_[i_] == 'E')) {
            ++i_;
            if (i_ < s_.size() && (s_[i_] == '+' || s_[i_] == '-')) ++i_;
            if (!digits()) fail("bad exponent");
        }
        double out = 0.0;
        const auto res = std::from_chars(s_.data() + start, s_.data() + i_, out);
        if (res.ec != std::errc{}) fail("number out of range");
        return out;
    }
};

const std::vector<Value>& empty_list() {
    static const std::vector<Value> empty;
    return empty;
}

}  // namespace

const Value* Value::get(std::string_view key) const {
    if (type != Type::Object) return nullptr;
    for (size_t k = 0; k < keys.size() && k < items.size(); ++k) {
        if (keys[k] == key) return &items[k];
    }
    return nullptr;
}

std::string Value::as_text(std::string_view fallback) const {
    switch (type) {
        case Type::String: return string;
        case Type::Number: {
            if (std::isfinite(number) && number == std::floor(number) && std::fabs(number) < 1e15) {
                return std::to_string(static_cast<long long>(number));
            }
            char buf[64];
            const auto res = std::to_chars(buf, buf + sizeof buf, number);  // Shortest round-trip form.
            return std::string(buf, res.ptr);
        }
        case Type::Bool: return boolean ? "true" : "false";
        default: return std::string(fallback);
    }
}

std::string Value::text(std::string_view key, std::string_view fallback) const {
    const Value* v = get(key);
    return v ? v->as_text(fallback) : std::string(fallback);
}

double Value::num(std::string_view key, double fallback) const {
    const Value* v = get(key);
    if (!v) return fallback;
    if (v->type == Type::Number) return v->number;
    if (v->type == Type::String) {
        double out = 0.0;
        const auto res = std::from_chars(v->string.data(), v->string.data() + v->string.size(), out);
        if (res.ec == std::errc{} && res.ptr == v->string.data() + v->string.size()) return out;
    }
    return fallback;
}

const std::vector<Value>& Value::list(std::string_view key) const {
    const Value* v = get(key);
    return (v && v->type == Type::Array) ? v->items : empty_list();
}

const Value* Value::path(std::initializer_list<std::string_view> path_keys) const {
    const Value* cur = this;
    for (const auto key : path_keys) {
        cur = cur->get(key);
        if (!cur) return nullptr;
    }
    return cur;
}

ParseResult parse(std::string_view text) {
    ParseResult r;
    try {
        r.value = Parser(text).run();
    } catch (const ParseError& e) {
        r.error = e.what();
        r.offset = e.offset;
    }
    return r;
}

}  // namespace starfetch::json
