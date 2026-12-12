// Windows-only tests for the WIC pipeline. Exit code 0 = pass.
#include "../win/image.h"

#include <windows.h>

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace {

int g_failed = 0;

void check(bool ok, const char* expr, int line) {
    if (!ok) {
        ++g_failed;
        std::fprintf(stderr, "FAIL image_tests.cpp:%d: %s\n", line, expr);
    }
}

#define CHECK(x) check((x), #x, __LINE__)

// 24 bpp BMP with deterministic noise (worst case for JPEG) or a flat colour.
std::vector<uint8_t> make_bmp(int width, int height, bool noise) {
    const uint32_t stride = static_cast<uint32_t>((width * 3 + 3) & ~3);
    const uint32_t data = stride * static_cast<uint32_t>(height);
    std::vector<uint8_t> out(54 + data, 0);
    auto put32 = [&](size_t at, uint32_t v) { std::memcpy(out.data() + at, &v, 4); };
    out[0] = 'B';
    out[1] = 'M';
    put32(2, static_cast<uint32_t>(out.size()));
    put32(10, 54);
    put32(14, 40);
    put32(18, static_cast<uint32_t>(width));
    put32(22, static_cast<uint32_t>(height));
    out[26] = 1;
    out[28] = 24;
    put32(34, data);
    uint32_t seed = 0x12345678;
    for (size_t i = 54; i < out.size(); ++i) {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        out[i] = noise ? static_cast<uint8_t>(seed) : 0x80;
    }
    return out;
}

bool is_jpeg(const std::vector<uint8_t>& b) { return b.size() > 2 && b[0] == 0xFF && b[1] == 0xD8; }

}  // namespace

int main() {
    using namespace starfetch;
    const win::ComScope com;
    const ArtLimits limits;
    std::string error;
    win::FittedImage out;

    const auto noise = make_bmp(3000, 3000, true);
    CHECK(win::fit_image(noise.data(), noise.size(), limits, out, error));
    CHECK(out.reencoded);
    CHECK(is_jpeg(out.bytes));
    CHECK(out.width <= 720 && out.height <= 720);
    CHECK(out.bytes.size() <= limits.max_bytes);
    std::printf("noise 3000x3000 -> %dx%d, %zu bytes\n", out.width, out.height, out.bytes.size());

    // A JPEG already inside the limits passes through untouched.
    const std::vector<uint8_t> first = out.bytes;
    win::FittedImage again;
    CHECK(win::fit_image(first.data(), first.size(), limits, again, error));
    CHECK(!again.reencoded);
    CHECK(again.bytes == first);

    const auto wide = make_bmp(1600, 900, false);
    CHECK(win::fit_image(wide.data(), wide.size(), limits, out, error));
    CHECK(out.width == 720 && out.height == 405);

    ArtLimits square = limits;
    square.crop_square = true;
    CHECK(win::fit_image(wide.data(), wide.size(), square, out, error));
    CHECK(out.width == 720 && out.height == 720);

    // Small images are not upscaled.
    const auto tiny = make_bmp(300, 200, false);
    CHECK(win::fit_image(tiny.data(), tiny.size(), limits, out, error));
    CHECK(out.width == 300 && out.height == 200);
    CHECK(is_jpeg(out.bytes));

    // A byte cap too tight for full size shrinks the image instead of failing.
    ArtLimits tight = limits;
    tight.max_bytes = 40 * 1024;
    CHECK(win::fit_image(noise.data(), noise.size(), tight, out, error));
    CHECK(out.bytes.size() <= tight.max_bytes);
    CHECK(out.width < 720);

    // Preview bitmaps: scaled into the box, aspect kept, junk refused.
    const auto preview = static_cast<HBITMAP>(win::decode_bitmap(wide.data(), wide.size(), 250));
    CHECK(preview != nullptr);
    BITMAP info{};
    CHECK(preview && GetObjectW(preview, sizeof info, &info) != 0);
    CHECK(info.bmWidth == 250 && info.bmHeight == 140 && info.bmBitsPixel == 32);
    if (preview) DeleteObject(preview);
    CHECK(win::decode_bitmap("junk", 4, 250) == nullptr);

    const char junk[] = "not an image";
    CHECK(!win::fit_image(junk, sizeof junk, limits, out, error));
    CHECK(!error.empty());

    std::printf("image tests: %d failed\n", g_failed);
    return g_failed == 0 ? 0 : 1;
}
