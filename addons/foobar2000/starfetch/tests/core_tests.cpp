// SDK-free unit tests for starfetch core. Exit code = number of failed checks.
#include "../core/art_policy.h"
#include "../core/field_policy.h"
#include "../core/json.h"
#include "../core/text.h"

#include <cmath>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

namespace {

int g_failed = 0;
int g_checks = 0;

void check(bool ok, const char* expr, const char* file, int line) {
    ++g_checks;
    if (!ok) {
        ++g_failed;
        std::fprintf(stderr, "FAIL %s:%d: %s\n", file, line, expr);
    }
}

#define CHECK(x) check((x), #x, __FILE__, __LINE__)
#define CHECK_EQ(a, b) check((a) == (b), #a " == " #b, __FILE__, __LINE__)

using namespace starfetch;

void test_json_basic() {
    auto r = json::parse(R"({"a":1,"b":"xé🎵","c":[true,false,null],"d":{"e":-2.5e1},"n":"14"})");
    CHECK(r.error.empty());
    CHECK(r.value.has_value());
    const auto& v = *r.value;
    CHECK_EQ(v.text("a"), std::string("1"));
    CHECK_EQ(v.text("b"), std::string("x\xC3\xA9\xF0\x9F\x8E\xB5"));
    CHECK_EQ(v.list("c").size(), size_t{3});
    CHECK(v.list("c")[0].boolean);
    CHECK(v.list("c")[2].is_null());
    CHECK(v.path({"d", "e"}) != nullptr);
    CHECK(std::fabs(v.path({"d", "e"})->number + 25.0) < 1e-9);
    CHECK_EQ(v.num("n"), 14.0);
    CHECK(v.get("missing") == nullptr);
    CHECK(v.list("missing").empty());
    CHECK_EQ(v.text("missing", "fb"), std::string("fb"));
}

void test_json_errors() {
    CHECK(!json::parse("{").error.empty());
    CHECK(!json::parse(R"({"a":1,})").error.empty());
    CHECK(!json::parse("[1] x").error.empty());
    CHECK(!json::parse("\"\x01\"").error.empty());
    CHECK(!json::parse("tru").error.empty());
    std::string deep(500, '[');
    CHECK(!json::parse(deep).error.empty());
    CHECK(json::parse("\xEF\xBB\xBF{}").error.empty());
    CHECK(json::parse("  [ ]  ").error.empty());
    // Raw bytes inside strings must be well-formed UTF-8.
    CHECK(!json::parse("\"\xC0\xAF\"").error.empty());
    CHECK(!json::parse("\"\xED\xA0\x80\"").error.empty());
    CHECK(!json::parse("\"\xF4\x90\x80\x80\"").error.empty());
    CHECK(!json::parse("\"\x80\"").error.empty());
    CHECK(!json::parse("\"\xC3\"").error.empty());
    CHECK(json::parse("\"\xC3\xA9\xF0\x9F\x8E\xB5\"").error.empty());
}

void test_text() {
    CHECK_EQ(text::url_encode("AC/DC & Me"), std::string("AC%2FDC%20%26%20Me"));
    CHECK_EQ(text::lucene_escape("a:b (c)"), std::string("a\\:b \\(c\\)"));
    CHECK_EQ(text::normalize("The Beatles"), std::string("beatles"));
    CHECK_EQ(text::normalize("Sigur Rós"), std::string("sigur ros"));
    CHECK_EQ(text::normalize("Łódź  Kaliska!"), std::string("lodz kaliska"));
    CHECK_EQ(text::normalize("Simon & Garfunkel"), std::string("simon and garfunkel"));
    CHECK_EQ(text::normalize("Don\xE2\x80\x99t Stop"), std::string("dont stop"));
    CHECK_EQ(text::strip_qualifiers("Discovery (Remastered 2011) [Deluxe]"), std::string("Discovery"));
    CHECK_EQ(text::strip_qualifiers("(What's the Story) Morning Glory?"), std::string("(What's the Story) Morning Glory?"));
    CHECK(text::similarity("Discovery", "discovery (Deluxe Edition)") > 0.99);
    CHECK(text::similarity("Daft Punk", "Daft Punk") > 0.99);
    CHECK(text::similarity("Daft Punk", "Justice") < 0.5);
    CHECK(text::similarity("", "") < 0.01);
    CHECK(text::similarity("!!!", "...") < 0.01);
    CHECK(text::similarity("!!!", "!!!") > 0.99);
    CHECK_EQ(text::strip_qualifiers("Album (Live at Wembley (1986))"), std::string("Album"));
    CHECK_EQ(text::normalize("КИНО"), std::string("кино"));
    // Overlong, surrogate and out-of-range byte sequences never reach the output.
    CHECK_EQ(text::normalize("a\xC0\xAF" "b"), std::string("a b"));
    CHECK_EQ(text::normalize("a\xED\xA0\x80" "b"), std::string("a b"));
    CHECK_EQ(text::normalize("a\xF4\x90\x80\x80" "b"), std::string("a b"));
    CHECK(json::parse(R"(01)").value == std::nullopt);
    CHECK(json::parse("1e400").value == std::nullopt);
    CHECK_EQ(json::parse("0.1").value->as_text(), std::string("0.1"));
    CHECK_EQ(json::parse(R"("\ud800🎵")").value->string, std::string("\xEF\xBF\xBD\xF0\x9F\x8E\xB5"));
    CHECK_EQ(text::year_of("2001-03-12T08:00:00Z"), std::string("2001"));
    CHECK_EQ(text::year_of("n/a"), std::string());
    CHECK_EQ(text::parse_number_of("3/12").number, 3);
    CHECK_EQ(text::parse_number_of("3/12").total, 12);
    CHECK_EQ(text::parse_number_of("07").number, 7);
    CHECK_EQ(text::parse_number_of("A1").number, 0);
    CHECK_EQ(text::split("a;;b", ';').size(), size_t{3});
}

void test_field_policy() {
    TagMap current = {{"ARTIST", {"Daft Punk"}}, {"ALBUM", {"  "}}, {"GENRE", {"House"}}};
    TagMap fetched = {{"ARTIST", {"Daft Punk (FR)"}},
                      {"ALBUM", {"Discovery"}},
                      {"GENRE", {"Electronic", "Electronic", "French House"}},
                      {"DATE", {"2001"}},
                      {"LABEL", {"Virgin"}},
                      {"TITLE", {""}}};

    FieldPolicy keep{{"ARTIST", "ALBUM", "GENRE", "DATE", "TITLE"}, true};
    TagMap c = plan_changes(current, fetched, keep);
    CHECK_EQ(c.size(), size_t{2});  // ALBUM (blank) + DATE (missing).
    CHECK(c.count("ALBUM") == 1);
    CHECK(c.count("DATE") == 1);
    CHECK(c.count("ARTIST") == 0);
    CHECK(c.count("LABEL") == 0);  // Not enabled.
    CHECK(c.count("TITLE") == 0);  // Fetched blank.

    FieldPolicy overwrite{{"ARTIST", "GENRE"}, false};
    c = plan_changes(current, fetched, overwrite);
    CHECK_EQ(c.size(), size_t{2});
    CHECK_EQ(c["GENRE"].size(), size_t{2});  // Deduplicated.

    TagMap same = {{"ARTIST", {"Daft Punk"}}};
    c = plan_changes(current, same, overwrite);
    CHECK(c.empty());  // Unchanged value is not rewritten.

    CHECK(plan_changes(current, fetched, FieldPolicy{{}, false}).empty());

    const auto parsed = parse_fields(" artist;ALBUM;;artist; date ");
    CHECK_EQ(parsed.size(), size_t{3});
    CHECK_EQ(serialize_fields(parsed), std::string("ARTIST;ALBUM;DATE"));
    CHECK(!default_fields().empty());
}

void test_art_policy() {
    ArtLimits lim;
    CHECK(fits(720, 720, 360 * 1024, lim));
    CHECK(!fits(721, 600, 1000, lim));
    CHECK(!fits(500, 500, 360 * 1024 + 1, lim));

    auto p = plan_scale(500, 500, 80000, lim);
    CHECK(!p.reencode);
    CHECK_EQ(p.out_w, 500);

    p = plan_scale(1400, 1000, 200000, lim);
    CHECK(p.reencode);
    CHECK_EQ(p.out_w, 720);
    CHECK(p.out_h <= 720);
    CHECK_EQ(p.out_h, 514);

    p = plan_scale(600, 600, 500000, lim);
    CHECK(p.reencode);
    CHECK_EQ(p.out_w, 600);  // Never upscales; only re-encodes for size.

    ArtLimits sq = lim;
    sq.crop_square = true;
    p = plan_scale(1000, 800, 100, sq);
    CHECK_EQ(p.crop_w, 800);
    CHECK_EQ(p.crop_x, 100);
    CHECK_EQ(p.out_w, 720);
    CHECK_EQ(p.out_h, 720);
    CHECK(!fits(700, 600, 100, sq));

    const auto s = shrink_step(p);
    CHECK(s.out_w < p.out_w);

    std::vector<ArtCandidate> cands = {
        {"caa", "u1", "", 1200, 1200, 0},
        {"itunes", "u2", "", 720, 720, 1},
        {"deezer", "u3", "", 500, 500, 2},
        {"x", "u4", "", 0, 0, 0},
        {"y", "u5", "", 250, 250, 0},
        {"z", "u6", "", 1000, 1000, 3},
    };
    const auto ranked = rank_candidates(cands, lim);
    CHECK_EQ(ranked[0].url, std::string("u2"));  // Fits, earlier source than deezer.
    CHECK_EQ(ranked[1].url, std::string("u3"));
    CHECK_EQ(ranked[2].url, std::string("u1"));  // Oversized, source rank 0.
    CHECK_EQ(ranked[3].url, std::string("u6"));
    CHECK_EQ(ranked[4].url, std::string("u4"));  // Unknown.
    CHECK_EQ(ranked[5].url, std::string("u5"));  // Too small.

    const auto& steps = jpeg_quality_steps();
    CHECK(!steps.empty());
    for (size_t i = 0; i < steps.size(); ++i) {
        CHECK(steps[i] > 0.0f && steps[i] <= 1.0f);
        if (i > 0) CHECK(steps[i] < steps[i - 1]);  // Tried in order: strictly descending.
    }
    CHECK(!plan_scale(0, 10, 1, lim).valid);
    CHECK(plan_scale(10, 10, 1, lim).valid);
    // Cropping leaves only the shorter side: a wide strip counts as too small.
    const auto cropped = rank_candidates({{"a", "wide", "", 1000, 400, 0}, {"b", "square", "", 500, 500, 1}}, sq);
    CHECK_EQ(cropped[0].url, std::string("square"));
    // A square that fits natively beats a larger image that still needs cropping.
    const auto native = rank_candidates({{"a", "uncropped", "", 700, 600, 0}, {"b", "native", "", 690, 690, 1}}, sq);
    CHECK_EQ(native[0].url, std::string("native"));
}

}  // namespace

int main() {
    const std::vector<std::pair<const char*, std::function<void()>>> tests = {
        {"json_basic", test_json_basic},   {"json_errors", test_json_errors}, {"text", test_text},
        {"field_policy", test_field_policy}, {"art_policy", test_art_policy},
    };
    for (const auto& [name, fn] : tests) {
        std::printf("%s\n", name);
        std::fflush(stdout);
        fn();
    }
    std::printf("%d checks, %d failed\n", g_checks, g_failed);
    return g_failed == 0 ? 0 : 1;
}
