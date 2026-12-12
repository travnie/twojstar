// Cover art size caps: which candidate to download and how to shrink it.
#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace starfetch {

struct ArtLimits {
    int max_side = 720;              // Pixels, both dimensions.
    size_t max_bytes = 360 * 1024;   // Encoded file size.
    int preferred_min_side = 500;    // Below this a candidate is a last resort.
    bool crop_square = false;        // Center-crop non-square art before scaling.
};

struct ArtCandidate {
    std::string source;     // "caa", "itunes", "deezer", ...
    std::string url;        // Full image to download.
    std::string thumb_url;  // Small preview for pickers; may be empty.
    int width = 0;          // Declared size; 0 = unknown until decoded.
    int height = 0;
    int source_rank = 0;    // Lower = earlier in the user's source order.
};

bool fits(int width, int height, size_t bytes, const ArtLimits& limits);

struct ScalePlan {
    int crop_x = 0, crop_y = 0, crop_w = 0, crop_h = 0;  // Source rectangle.
    int out_w = 0, out_h = 0;
    bool valid = false;     // False = dimensions unknown; do not store the image.
    bool reencode = false;  // False (and valid) = keep the original bytes untouched.
};

// Never upscales. Keeps aspect unless crop_square.
ScalePlan plan_scale(int width, int height, size_t bytes, const ArtLimits& limits);

// Smaller target after an encode at the lowest quality still exceeded max_bytes.
ScalePlan shrink_step(const ScalePlan& previous);

// JPEG quality ladder tried in order until the result fits max_bytes.
const std::vector<float>& jpeg_quality_steps();

// Best first: natively fitting and large enough, then oversized (needs resize),
// then unknown size, then too small. Ties by source_rank, then size.
std::vector<ArtCandidate> rank_candidates(std::vector<ArtCandidate> candidates, const ArtLimits& limits);

}  // namespace starfetch
