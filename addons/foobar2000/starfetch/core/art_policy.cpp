#include "art_policy.h"

#include <algorithm>
#include <cmath>

namespace starfetch {

bool fits(int width, int height, size_t bytes, const ArtLimits& limits) {
    return width > 0 && height > 0 && width <= limits.max_side && height <= limits.max_side &&
           bytes <= limits.max_bytes && (!limits.crop_square || width == height);
}

ScalePlan plan_scale(int width, int height, size_t bytes, const ArtLimits& limits) {
    ScalePlan p;
    if (width <= 0 || height <= 0) return p;
    p.valid = true;
    p.crop_w = width;
    p.crop_h = height;
    if (limits.crop_square && width != height) {
        const int side = std::min(width, height);
        p.crop_x = (width - side) / 2;
        p.crop_y = (height - side) / 2;
        p.crop_w = side;
        p.crop_h = side;
        p.reencode = true;
    }
    p.out_w = p.crop_w;
    p.out_h = p.crop_h;
    const int longest = std::max(p.crop_w, p.crop_h);
    if (longest > limits.max_side) {
        const double scale = static_cast<double>(limits.max_side) / longest;
        p.out_w = std::max(1, static_cast<int>(std::lround(p.crop_w * scale)));
        p.out_h = std::max(1, static_cast<int>(std::lround(p.crop_h * scale)));
        p.out_w = std::min(p.out_w, limits.max_side);
        p.out_h = std::min(p.out_h, limits.max_side);
        p.reencode = true;
    }
    if (bytes > limits.max_bytes) p.reencode = true;
    return p;
}

ScalePlan shrink_step(const ScalePlan& previous) {
    ScalePlan p = previous;
    p.out_w = std::max(1, static_cast<int>(previous.out_w * 0.85));
    p.out_h = std::max(1, static_cast<int>(previous.out_h * 0.85));
    p.reencode = true;
    return p;
}

const std::vector<float>& jpeg_quality_steps() {
    static const std::vector<float> steps = {0.92f, 0.88f, 0.84f, 0.80f, 0.75f, 0.70f, 0.65f, 0.60f, 0.50f};
    return steps;
}

namespace {

// Longest side that survives cropping: the shorter one when cropping to a square.
int usable_side(const ArtCandidate& c, const ArtLimits& limits) {
    return limits.crop_square ? std::min(c.width, c.height) : std::max(c.width, c.height);
}

int tier(const ArtCandidate& c, const ArtLimits& limits) {
    if (c.width <= 0 || c.height <= 0) return 2;
    if (usable_side(c, limits) < limits.preferred_min_side) return 3;
    const int longest = std::max(c.width, c.height);
    // With crop_square a non-square image needs re-encoding, so it does not fit natively.
    const bool needs_crop = limits.crop_square && c.width != c.height;
    // The cap is a ceiling, not a target: an original that fits is kept as it is.
    if (longest <= limits.max_side && !needs_crop) return 0;
    return 1;
}

}  // namespace

std::vector<ArtCandidate> rank_candidates(std::vector<ArtCandidate> candidates, const ArtLimits& limits) {
    std::stable_sort(candidates.begin(), candidates.end(), [&](const ArtCandidate& a, const ArtCandidate& b) {
        const int ta = tier(a, limits);
        const int tb = tier(b, limits);
        if (ta != tb) return ta < tb;
        if (a.source_rank != b.source_rank) return a.source_rank < b.source_rank;
        const int la = usable_side(a, limits);
        const int lb = usable_side(b, limits);
        // Within "fits": larger is better. Oversized: smaller download is better.
        return ta == 1 ? la < lb : la > lb;
    });
    return candidates;
}

}  // namespace starfetch
