// SDK-free unit tests for starfetch core. Exit code = number of failed checks.
#include "../core/art_policy.h"
#include "../core/field_policy.h"
#include "../core/json.h"
#include "../core/match.h"
#include "../core/sources.h"
#include "../core/tagging.h"
#include "../core/text.h"

#include <cmath>
#include <cstdio>
#include <fstream>
#include <functional>
#include <iterator>
#include <set>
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

    CHECK_EQ(only_known({"ARTIST", "DISCOGS_RELEASE_ID", "DATE"}), (std::vector<std::string>{"ARTIST", "DATE"}));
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
    CHECK_EQ(ranked[1].url, std::string("u3"));  // Also fits: smaller than the cap is fine.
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

json::Value fixture(const char* name) {
    std::ifstream in(std::string(STARFETCH_FIXTURES) + "/" + name, std::ios::binary);
    CHECK(in.good());
    const std::string body((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    auto parsed = json::parse(body);
    CHECK(parsed.error.empty());
    return parsed.value.value_or(json::Value{});
}

void test_sources() {
    const LocalAlbum local{"Daft Punk", "Discovery (Deluxe)", 14, "", ""};

    const auto mb = sources::musicbrainz::parse_release_search(fixture("mb_release_search.json"));
    CHECK_EQ(mb.size(), size_t{2});
    CHECK_EQ(mb[0].title, std::string("Discovery"));
    CHECK_EQ(mb[0].artist, std::string("Daft Punk"));
    CHECK_EQ(mb[0].track_count, 14);
    CHECK_EQ(mb[0].format, std::string("CD"));
    CHECK(!mb[0].id.empty() && !mb[0].release_group_id.empty() && !mb[0].artist_id.empty());
    CHECK(!mb[0].label.empty());

    const auto itunes = sources::itunes::parse_album_search(fixture("itunes_album_search.json"), 720, 1);
    CHECK(!itunes.empty());
    CHECK_EQ(itunes[0].title, std::string("Discovery"));
    CHECK_EQ(itunes[0].date, std::string("2001-03-12"));
    CHECK_EQ(itunes[0].art.size(), size_t{1});
    CHECK(itunes[0].art[0].url.ends_with("/720x720bb.jpg"));

    const auto deezer = sources::deezer::parse_album_search(fixture("deezer_album_search.json"), 720, 2);
    CHECK(!deezer.empty());
    CHECK_EQ(deezer[0].artist, std::string("Daft Punk"));
    CHECK_EQ(deezer[0].art.size(), size_t{2});
    CHECK(deezer[0].art[0].url.find("/720x720-") != std::string::npos);

    const auto caa = sources::caa::parse_release(fixture("caa_release.json"), 0);
    CHECK_EQ(caa.size(), size_t{2});
    CHECK(caa[0].url.starts_with("https://"));
    CHECK_EQ(caa[1].width, 1200);

    CHECK_EQ(sources::itunes::resize_art_url("https://x/a.jpg", 720), std::string("https://x/a.jpg"));
    CHECK_EQ(sources::prefer_https("http://coverartarchive.org/a"), std::string("https://coverartarchive.org/a"));
    CHECK_EQ(sources::prefer_https("http://example.com/a"), std::string("http://example.com/a"));
    CHECK_EQ(sources::host_of("https://API.Deezer.com:443/x"), std::string("api.deezer.com"));
    CHECK(sources::min_interval_ms("musicbrainz.org") >= 1000);
    const std::string url = sources::musicbrainz::release_search_url(local, 5);
    CHECK(url.find("release%3A%22Discovery%22") != std::string::npos);  // Qualifier dropped.
    CHECK(url.find(' ') == std::string::npos);

    CHECK(match_score(local, mb[0]) >= kAutoAcceptScore);
    ReleaseCandidate other = mb[0];
    other.title = "Homework";
    CHECK(match_score(local, other) < kAutoAcceptScore);
    const auto ranked = rank_releases(local, {other, mb[0]});
    CHECK_EQ(ranked[0].release.title, std::string("Discovery"));
    // Same title and track count by another artist must not be accepted.
    const LocalAlbum hits{"Madonna", "Greatest Hits", 12, "", ""};
    ReleaseCandidate wrong;
    wrong.title = "Greatest Hits";
    wrong.artist = "Rihanna";
    wrong.track_count = 12;
    CHECK(match_score(hits, wrong) < kAutoAcceptScore);
    wrong.artist = "Madonna feat. Justin Timberlake";
    CHECK(match_score(hits, wrong) >= kAutoAcceptScore);
    wrong.artist = "The Madonna";
    CHECK(match_score(hits, wrong) >= kAutoAcceptScore);
    // Equal scores: the year in the files first, else the earliest release.
    auto edition = [&](const char* date) {
        ReleaseCandidate c = mb[0];
        c.date = date;
        return c;
    };
    const std::vector<ReleaseCandidate> editions = {edition("2021"), edition(""), edition("2001"),
                                                    edition("2001-02-26"), edition("2014-05-01")};
    CHECK_EQ(rank_releases(local, editions)[0].release.date, std::string("2001-02-26"));
    CHECK_EQ(rank_releases(local, editions).back().release.date, std::string(""));
    LocalAlbum dated = local;
    dated.year = "2014";
    CHECK_EQ(rank_releases(dated, editions)[0].release.date, std::string("2014-05-01"));
    LocalAlbum tagged = local;
    tagged.mb_album_id = other.id;
    CHECK(match_score(tagged, other) > 0.99);
}

void test_lastfm() {
    // Hand-written like the Discogs fixtures: no key is kept here, and the API refuses requests
    // without one. The shapes follow the documented album.getInfo answer plus the quirks of its
    // XML-to-JSON conversion (lone children as objects, numbers as strings).
    CHECK(sources::lastfm::valid_key("0123456789abcdef0123456789ABCDEF"));
    CHECK(!sources::lastfm::valid_key("0123456789abcdef0123456789abcde"));    // 31 characters.
    CHECK(!sources::lastfm::valid_key("0123456789abcdef0123456789abcdeg"));   // Not hex.
    CHECK(!sources::lastfm::valid_key("0123456789abcdef0123456789ab&x=1"));  // Cannot add a parameter.
    CHECK(!sources::lastfm::valid_key(""));
    CHECK_EQ(sources::lastfm::key_query("  0123456789abcdef0123456789abcdef\n"),
             std::string("api_key=0123456789abcdef0123456789abcdef"));
    CHECK_EQ(sources::lastfm::key_query("not a key"), std::string());

    const LocalAlbum local{"Daft Punk", "Discovery (Deluxe)", 3, "", ""};
    const std::string url = sources::lastfm::album_url(local);
    CHECK(url.starts_with("https://ws.audioscrobbler.com/2.0/?method=album.getinfo&format=json"));
    CHECK(url.find("&artist=Daft%20Punk&album=Discovery") != std::string::npos);  // Qualifier dropped.
    CHECK(url.find("api_key") == std::string::npos);                              // The key is added by the client.
    CHECK_EQ(sources::lastfm::album_url(LocalAlbum{"", "Discovery", 3, "", ""}), std::string());
    CHECK(sources::min_interval_ms("ws.audioscrobbler.com") > 0);

    const auto album = sources::lastfm::parse_album(fixture("lastfm_album.json"), 4);
    CHECK(album.has_value());
    CHECK_EQ(album->source, std::string("lastfm"));
    CHECK_EQ(album->title, std::string("Discovery"));
    CHECK_EQ(album->artist, std::string("Daft Punk"));
    CHECK_EQ(album->id, std::string("Daft Punk - Discovery"));  // Not the MBID: only MusicBrainz IDs are written.
    CHECK(album->date.empty());
    CHECK_EQ(album->tracks.size(), size_t{3});  // The nameless one (rank 1) is dropped.
    CHECK_EQ(album->track_count, 3);
    CHECK_EQ(album->disc_count, 1);
    CHECK_EQ(album->tracks[0].title, std::string("One More Time"));
    CHECK_EQ(album->tracks[0].number, 2);  // Its rank: dropping rank 1 does not renumber the rest.
    CHECK_EQ(album->tracks[1].number, 3);
    CHECK_EQ(album->tracks[2].number, 4);  // No rank: its position in the list.
    CHECK_EQ(album->tracks[0].disc, 1);
    CHECK_EQ(album->tracks[0].disc_tracks, 3);
    // Local files map by title, and by disc 1 plus track number when the title is blank.
    CHECK_EQ(map_tracks({{"Aerodynamic", 0, 3, 212000}, {"One More Time", 0, 2, 320000}}, album->tracks),
             (std::vector<int>{1, 0}));
    CHECK_EQ(map_tracks({{"", 1, 3, 212000}}, album->tracks), (std::vector<int>{1}));
    CHECK(map_tracks({{"", 2, 3, 212000}}, album->tracks).empty());  // Disc 2 does not exist.
    CHECK_EQ(album->tracks[0].length_ms, 320000);
    CHECK(album->tracks[0].artist.empty());  // Same as the album artist: not repeated.
    CHECK_EQ(album->tracks[2].length_ms, 0);
    CHECK_EQ(album->tracks[2].artist, std::string("Daft Punk feat. Someone"));
    // Not genres: ownership, the artist's name, a year. Three at most.
    CHECK_EQ(album->genres.size(), size_t{3});
    CHECK_EQ(album->genres[0], std::string("Electronic"));
    CHECK_EQ(album->genres[1], std::string("French House"));
    CHECK_EQ(album->genres[2], std::string("House"));
    CHECK_EQ(album->art.size(), size_t{2});
    CHECK_EQ(album->art[0].url, std::string("https://lastfm.example/i/u/300x300/aaaa.png"));
    CHECK_EQ(album->art[0].width, 300);
    CHECK_EQ(album->art[0].thumb_url, std::string("https://lastfm.example/i/u/174s/aaaa.png"));
    CHECK_EQ(album->art[1].url, std::string("https://lastfm.example/i/u/aaaa.png"));
    CHECK_EQ(album->art[1].width, 0);  // "mega": the decoded size decides.
    CHECK_EQ(album->art[1].source_rank, 4);
    CHECK(match_score(local, *album) >= kAutoAcceptScore);

    // A lone track and a lone tag are objects; "mega" repeating "extralarge" is no larger picture.
    const auto lone = sources::lastfm::parse_album(fixture("lastfm_lone.json"), 4);
    CHECK(lone.has_value());
    CHECK_EQ(lone->artist, std::string("Someone"));  // "artist" as an object.
    CHECK_EQ(lone->tracks.size(), size_t{1});
    CHECK_EQ(lone->tracks[0].length_ms, 181000);
    CHECK_EQ(lone->genres.size(), size_t{1});
    CHECK_EQ(lone->genres[0], std::string("Ambient"));
    CHECK_EQ(lone->art.size(), size_t{1});
    CHECK_EQ(lone->art[0].thumb_url, lone->art[0].url);

    // Errors arrive as objects, with or without an HTTP error status.
    const auto missing = json::parse(R"({"error":6,"message":"Album not found"})");
    CHECK(missing.value.has_value());
    CHECK_EQ(sources::lastfm::error_code(*missing.value), 6);
    CHECK(!sources::lastfm::parse_album(*missing.value, 4).has_value());
    const auto refused = json::parse(R"({"error":10,"message":"Invalid API key"})");
    CHECK_EQ(sources::lastfm::error_code(*refused.value), 10);
    CHECK_EQ(sources::lastfm::error_code(fixture("lastfm_album.json")), 0);
    CHECK(!sources::lastfm::parse_album(json::parse(R"({"album":{"name":"","artist":"x"}})").value.value(), 4));
    CHECK(!sources::lastfm::parse_album(json::parse("[]").value.value(), 4));
}

void test_discogs() {
    // Fixtures are written by hand from the documented response shape, not recorded: the API
    // answers 401 without a token, and none is kept in this repository.
    const LocalAlbum local{"Daft Punk", "Discovery (Deluxe)", 5, "", ""};
    const std::string url = sources::discogs::search_url(local, 8);
    CHECK(url.starts_with("https://api.discogs.com/database/search?type=release&per_page=8"));
    CHECK(url.find("release_title=Discovery&") != std::string::npos);  // Qualifier dropped.
    CHECK(url.find("artist=Daft%20Punk") != std::string::npos);
    CHECK(url.find("token") == std::string::npos);  // The token never goes into a URL.
    CHECK(sources::min_interval_ms("api.discogs.com") >= 1000);

    CHECK_EQ(sources::discogs::auth_header("abc123"), std::string("Authorization: Discogs token=abc123"));
    CHECK_EQ(sources::discogs::auth_header("  abc123 \n"), std::string("Authorization: Discogs token=abc123"));
    CHECK_EQ(sources::discogs::auth_header(""), std::string());
    CHECK_EQ(sources::discogs::auth_header("a b"), std::string());
    CHECK_EQ(sources::discogs::auth_header("a\r\nX-Evil: 1"), std::string());
    CHECK_EQ(sources::discogs::auth_header("t\xC3\xB3ken"), std::string());

    const auto hits = sources::discogs::parse_search(fixture("discogs_search.json"), 3);
    CHECK_EQ(hits.size(), size_t{2});  // The master is not a release.
    CHECK_EQ(hits[0].id, std::string("249504"));
    CHECK_EQ(hits[0].artist, std::string("Daft Punk"));
    CHECK_EQ(hits[0].title, std::string("Discovery"));
    CHECK_EQ(hits[0].date, std::string("2001"));
    CHECK_EQ(hits[0].format, std::string("CD"));
    CHECK_EQ(hits[0].label, std::string("Virgin"));  // "(2)" namesake marker dropped.
    CHECK_EQ(hits[0].barcode, std::string("7 24384 95502 5"));
    CHECK_EQ(hits[0].art.size(), size_t{1});
    CHECK_EQ(hits[0].art[0].url, std::string("https://i.discogs.com/cover-249504.jpeg"));
    CHECK_EQ(hits[0].art[0].thumb_url, std::string("https://i.discogs.com/thumb-249504.jpeg"));
    CHECK_EQ(hits[0].art[0].source_rank, 3);
    CHECK(hits[1].art.empty());  // spacer.gif is a placeholder, not a cover.
    CHECK(match_score(local, hits[0]) >= kAutoAcceptScore);

    const auto release = sources::discogs::parse_release(fixture("discogs_release.json"), 3);
    CHECK(release.has_value());
    CHECK_EQ(release->title, std::string("Discovery"));
    CHECK_EQ(release->artist, std::string("Daft Punk"));
    CHECK_EQ(release->date, std::string("2001-03-12"));
    CHECK_EQ(release->label, std::string("Virgin"));
    CHECK_EQ(release->catno, std::string("8495502"));
    CHECK_EQ(release->barcode, std::string("724384955025"));  // Spaces removed.
    CHECK_EQ(release->format, std::string("CD"));
    CHECK_EQ(release->genres, (std::vector<std::string>{"Electronic", "House", "Disco"}));  // Three at most.
    // Heading skipped; the index track is replaced by its sub-tracks.
    CHECK_EQ(release->tracks.size(), size_t{5});
    CHECK_EQ(release->tracks[2].title, std::string("Digital Love"));
    CHECK_EQ(release->tracks[0].length_ms, 320000);
    // "3.a" has no number, so every track gets a running number on disc 1.
    CHECK_EQ(release->tracks[2].number, 3);
    CHECK_EQ(release->tracks[4].number, 5);
    CHECK_EQ(release->tracks[4].disc_tracks, 5);
    CHECK_EQ(release->tracks[4].artist, std::string("Daft Punk, Guest"));
    CHECK_EQ(release->disc_count, 1);
    CHECK_EQ(release->art.size(), size_t{1});
    CHECK_EQ(release->art[0].url, std::string("https://i.discogs.com/front.jpeg"));  // Primary, not the first image.
    CHECK_EQ(release->art[0].height, 596);

    // The tracks map onto files, and the tags carry the Discogs-only strengths.
    const std::vector<LocalTrack> files = {{"One More Time", 1, 1, 0}, {"Aerodynamic", 1, 2, 0}, {"Crescendolls", 0, 0, 0}};
    CHECK_EQ(map_tracks(files, release->tracks), (std::vector<int>{0, 1, 4}));
    const TagMap tags = release_tags(*release);
    CHECK_EQ(tags.at("LABEL").front(), std::string("Virgin"));
    CHECK_EQ(tags.at("CATALOGNUMBER").front(), std::string("8495502"));
    CHECK(tags.find("MUSICBRAINZ_ALBUMID") == tags.end());

    // Multi-disc numbering when every position has it; vinyl sides count on.
    const auto multi = json::parse(
        R"({"id":1,"title":"Two","artists":[{"name":"A","join":""}],"tracklist":[
            {"position":"1-1","type_":"track","title":"a"},{"position":"1-2","type_":"track","title":"b"},
            {"position":"2-1","type_":"track","title":"c"}]})");
    CHECK(multi.value.has_value());
    const auto discs = sources::discogs::parse_release(*multi.value, 3);
    CHECK(discs.has_value());
    CHECK_EQ(discs->disc_count, 2);
    CHECK_EQ(discs->tracks[2].disc, 2);
    CHECK_EQ(discs->tracks[2].number, 1);
    CHECK_EQ(discs->tracks[0].disc_tracks, 2);
    const auto vinyl = json::parse(
        R"({"id":2,"title":"Side","released":"1991-09-00","tracklist":[
            {"position":"A1","type_":"track","title":"x","duration":"1:02:03"},
            {"position":"B1","type_":"track","title":"y"}]})");
    CHECK(vinyl.value.has_value());
    const auto sides = sources::discogs::parse_release(*vinyl.value, 3);
    CHECK(sides.has_value());
    CHECK_EQ(sides->date, std::string("1991-09"));  // "-00" day dropped.
    CHECK_EQ(sides->tracks[1].number, 2);
    CHECK_EQ(sides->tracks[0].length_ms, 3723000);
    const auto none = json::parse(R"({"id":3,"title":"None","tracklist":[]})");
    CHECK(none.value.has_value());
    CHECK(!sources::discogs::parse_release(*none.value, 3).has_value());
}

void test_tagging() {
    const auto mb = sources::musicbrainz::parse_release_lookup(fixture("mb_release_lookup.json"));
    CHECK(mb.has_value());
    if (!mb) return;
    CHECK_EQ(mb->title, std::string("Discovery"));
    CHECK(!mb->tracks.empty());
    CHECK_EQ(mb->tracks[0].title, std::string("One More Time"));
    CHECK_EQ(mb->tracks[0].disc, 1);
    CHECK_EQ(mb->tracks[0].disc_tracks, 14);  // Per medium, not the length of the trimmed list.
    CHECK(!mb->tracks[0].isrc.empty() && !mb->tracks[0].recording_id.empty());
    // Release group votes win over the single votes on this edition.
    CHECK_EQ(mb->genres, (std::vector<std::string>{"House", "Electronic", "French House"}));

    const auto it = sources::itunes::parse_lookup(fixture("itunes_lookup.json"));
    CHECK(it.has_value());
    if (!it) return;
    CHECK_EQ(it->tracks.size(), size_t{3});
    CHECK_EQ(it->tracks[0].disc_tracks, 14);
    CHECK_EQ(it->genres, (std::vector<std::string>{"Dance"}));

    const auto dz = sources::deezer::parse_album(fixture("deezer_album.json"), fixture("deezer_tracks.json"));
    CHECK(dz.has_value());
    if (!dz) return;
    CHECK_EQ(dz->tracks.size(), size_t{3});
    CHECK_EQ(dz->tracks[0].length_ms, 320000);
    CHECK_EQ(dz->barcode, std::string("724384960650"));
    CHECK(!sources::deezer::parse_album(json::Value{}, json::Value{}).has_value());

    // Every emitted name must be a known field, or plan_changes drops it silently.
    std::set<std::string> known;
    for (const auto& f : known_fields()) known.insert(f.name);
    TagMap all = release_tags(*mb);
    const TagMap track = track_tags(*mb, mb->tracks[0]);
    all.insert(track.begin(), track.end());
    for (const auto& [name, values] : all) CHECK(known.count(name) == 1);
    for (const char* name : {"ALBUM", "ALBUM ARTIST", "DATE", "GENRE", "LABEL", "MEDIA", "TITLE", "ARTIST",
                             "TRACKNUMBER", "TOTALTRACKS", "DISCNUMBER", "TOTALDISCS", "MUSICBRAINZ_ALBUMID"}) {
        CHECK(all.count(name) == 1);
    }
    // Stores describe a download, not an edition.
    CHECK(release_tags(*it).count("RELEASECOUNTRY") == 0);
    CHECK(release_tags(*it).count("MUSICBRAINZ_ALBUMID") == 0);

    // Skip existing keeps a hand-set genre and fills the rest.
    const TagMap current{{"GENRE", {"My genre"}}, {"ALBUM", {"Discovery"}}};
    const TagMap changes = plan_changes(current, all, {default_fields(), true});
    CHECK(changes.count("GENRE") == 0);
    CHECK(changes.count("ALBUM") == 0);
    CHECK(changes.count("DATE") == 1);
    CHECK(plan_changes(all, all, {default_fields(), false}).empty());
}

void test_plan_writes() {
    const TagMap current{{"MUSICBRAINZ_ALBUMID", {"old"}}, {"BARCODE", {"111"}}, {"DATE", {"2001"}},
                         {"GENRE", {"Mine"}}};
    const TagMap fetched{{"MUSICBRAINZ_ALBUMID", {"new"}}, {"DATE", {"2001"}}, {"GENRE", {"House"}},
                         {"LABEL", {"Virgin"}}};
    const FieldPolicy policy{{"GENRE", "DATE"}, true};
    CHECK(plan_writes(current, fetched, policy, false).empty());
    const TagMap moved = plan_writes(current, fetched, policy, true);
    // Edition fields that are set follow the pick, even when not enabled; others stay.
    CHECK_EQ(moved.at("MUSICBRAINZ_ALBUMID"), (std::vector<std::string>{"new"}));
    CHECK(moved.at("BARCODE").empty());  // The pick has none: removed.
    CHECK(moved.count("DATE") == 0 && moved.count("GENRE") == 0 && moved.count("LABEL") == 0);
    // Fetched values are cleaned here too: padding is no change, blanks mean remove.
    const TagMap messy{{"DATE", {" 2001 ", "2001"}}, {"BARCODE", {"  "}}};
    const TagMap tidy = plan_writes(current, messy, policy, true);
    CHECK(tidy.count("DATE") == 0);
    CHECK(tidy.at("BARCODE").empty());
}

void test_retagged() {
    const TagMap tagged{{"MUSICBRAINZ_ALBUMID", {"a"}}};
    CHECK(!names_another_release(tagged, "a"));
    CHECK(names_another_release(tagged, "b"));
    CHECK(names_another_release(tagged, ""));  // Tagged only after the picker looked.
    CHECK(!names_another_release({}, "a"));
    CHECK(!names_another_release({{"MUSICBRAINZ_ALBUMID", {" a ", ""}}}, "a"));
    CHECK(names_another_release({{"MUSICBRAINZ_ALBUMID", {"a", "b"}}}, "a"));
}

void test_map_tracks() {
    const std::vector<TrackInfo> remote = {
        {"One More Time", "", "", "", "", "", 1, 1, 3, 320000},
        {"Aerodynamic", "", "", "", "", "", 1, 2, 3, 207000},
        {"Digital Love", "", "", "", "", "", 1, 3, 3, 301000},
    };
    // Titles beat wrong numbers.
    CHECK_EQ(map_tracks({{"Aerodynamic", 0, 1, 2000}, {"One More Time", 0, 2, 2000}}, remote),
             (std::vector<int>{1, 0}));
    // No titles: number plus a matching length.
    CHECK_EQ(map_tracks({{"", 1, 3, 302000}}, remote), (std::vector<int>{2}));
    // A junk title is overruled by number and length.
    CHECK_EQ(map_tracks({{"Track 02", 0, 2, 207500}}, remote), (std::vector<int>{1}));
    // Same number but another song of another length: wrong edition.
    CHECK(map_tracks({{"Something Else", 0, 1, 100000}}, remote).empty());
    // One stranger rejects the whole release.
    CHECK(map_tracks({{"Aerodynamic", 0, 2, 207000}, {"Bonus Demo", 0, 9, 90000}}, remote).empty());
    // More files than tracks, or a wrong disc.
    CHECK(map_tracks({{"Aerodynamic", 0, 2, 0}, {"Aerodynamic", 0, 2, 0}}, remote).empty());
    CHECK(map_tracks({{"", 2, 1, 320000}}, remote).empty());

    // An exact title wins over a near-namesake sitting at the file's track number.
    const std::vector<TrackInfo> parts = {
        {"Song Part 1", "", "", "", "", "", 1, 1, 2, 200000},
        {"Song Part 2", "", "", "", "", "", 1, 2, 2, 200000},
    };
    CHECK_EQ(map_tracks({{"Song Part 1", 0, 2, 0}, {"Song Part 2", 0, 1, 0}}, parts), (std::vector<int>{0, 1}));
    // A fuzzy title must not take the track another file names exactly.
    CHECK_EQ(map_tracks({{"Song Part 3", 0, 1, 200000}, {"Song Part 1", 0, 0, 0}}, parts),
             (std::vector<int>{1, 0}));

    // Punctuation-only titles still match; a bare number without a known length does not.
    const std::vector<TrackInfo> odd = {
        {"!!!", "", "", "", "", "", 1, 1, 2, 0},
        {"???", "", "", "", "", "", 1, 2, 2, 0},
    };
    CHECK_EQ(map_tracks({{"???", 0, 0, 0}, {"!!!", 0, 0, 0}}, odd), (std::vector<int>{1, 0}));
    CHECK(map_tracks({{"", 0, 1, 200000}}, odd).empty());

    // The picker shows which files are left over.
    CHECK_EQ(map_tracks({{"???", 0, 0, 0}, {"Unknown", 0, 0, 0}}, odd, true), (std::vector<int>{1, -1}));

    LocalTrack named;
    fill_from_filename(named, "03 - Digital Love");
    CHECK_EQ(named.number, 3);
    CHECK_EQ(named.title, std::string("Digital Love"));
    LocalTrack year;
    fill_from_filename(year, "1979");
    CHECK_EQ(year.number, 0);
    CHECK_EQ(year.title, std::string("1979"));
    LocalTrack kept{"Real", 0, 7, 0};
    fill_from_filename(kept, "02. Other");
    CHECK_EQ(kept.number, 7);
    CHECK_EQ(kept.title, std::string("Real"));
}

}  // namespace

int main() {
    const std::vector<std::pair<const char*, std::function<void()>>> tests = {
        {"json_basic", test_json_basic},   {"json_errors", test_json_errors}, {"text", test_text},
        {"field_policy", test_field_policy}, {"art_policy", test_art_policy}, {"sources", test_sources},
        {"tagging", test_tagging},          {"map_tracks", test_map_tracks},
        {"discogs", test_discogs},          {"lastfm", test_lastfm},
        {"plan_writes", test_plan_writes},
        {"retagged", test_retagged},
    };
    for (const auto& [name, fn] : tests) {
        std::printf("%s\n", name);
        std::fflush(stdout);
        fn();
    }
    std::printf("%d checks, %d failed\n", g_checks, g_failed);
    return g_failed == 0 ? 0 : 1;
}
