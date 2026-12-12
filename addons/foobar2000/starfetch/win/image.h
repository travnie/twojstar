// Cover art decode / resize / JPEG encode through Windows Imaging Component.
// The calling thread must have COM initialized (see ComScope).
#pragma once

#include "art_policy.h"

#include <cstdint>
#include <string>
#include <vector>

namespace starfetch::win {

class ComScope {
public:
    ComScope();
    ~ComScope();
    ComScope(const ComScope&) = delete;
    ComScope& operator=(const ComScope&) = delete;

private:
    bool owned_ = false;
};

struct FittedImage {
    std::vector<uint8_t> bytes;
    int width = 0;
    int height = 0;
    bool reencoded = false;
};

// Returns false and sets `error` when the data is not a usable image or cannot be made to
// fit. A JPEG or PNG already within the limits is returned byte-for-byte.
bool fit_image(const void* data, size_t size, const ArtLimits& limits, FittedImage& out, std::string& error);

// The image scaled into max_side as a 32-bit bitmap (an HBITMAP, the caller deletes it);
// nullptr when it cannot be decoded.
void* decode_bitmap(const void* data, size_t size, int max_side);

}  // namespace starfetch::win
