// Minimal JSON reader for web API responses. Read-only, UTF-8 in/out.
#pragma once

#include <cstddef>
#include <initializer_list>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace starfetch::json {

enum class Type { Null, Bool, Number, String, Array, Object };

class Value {
public:
    Type type = Type::Null;
    bool boolean = false;
    double number = 0.0;
    std::string string;
    std::vector<Value> items;       // Array elements, or Object values.
    std::vector<std::string> keys;  // Object keys, parallel to `items`.

    bool is_null() const { return type == Type::Null; }
    bool is_object() const { return type == Type::Object; }
    bool is_array() const { return type == Type::Array; }

    // get(), list() and path() return pointers/references into this tree: keep the owning
    // Value (or ParseResult) alive while using them.
    // Object member or nullptr. First match wins on duplicate keys.
    const Value* get(std::string_view key) const;
    // Member as text: strings as-is, numbers without trailing ".0", booleans "true"/"false";
    // fallback for missing, null, array and object members.
    std::string text(std::string_view key, std::string_view fallback = {}) const;
    double num(std::string_view key, double fallback = 0.0) const;
    // Array member elements, or empty when missing / not an array.
    const std::vector<Value>& list(std::string_view key) const;
    // Walks nested object members: path({"a", "b"}) == get("a")->get("b").
    const Value* path(std::initializer_list<std::string_view> keys) const;

    std::string as_text(std::string_view fallback = {}) const;
};

struct ParseResult {
    std::optional<Value> value;
    std::string error;  // Empty on success.
    size_t offset = 0;  // Byte offset of the error.
};

ParseResult parse(std::string_view text);

}  // namespace starfetch::json
