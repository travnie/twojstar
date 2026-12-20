#include "sources.h"

#include "text.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>

namespace starfetch::sources {

namespace {

std::string search_album_title(const LocalAlbum& album) {
    std::string t = text::strip_qualifiers(album.album);
    return t.empty() ? text::trim(album.album) : t;
}

std::string quoted_phrase(std::string_view value) {
    return "\"" + text::lucene_escape(value) + "\"";
}

// Replaces the first "<digits>x<digits>" run that is followed by `suffix_lead`.
std::string replace_size_token(std::string_view url, int side, char suffix_lead) {
    std::string s(url);
    for (size_t i = s.size(); i-- > 0;) {
        if (s[i] != 'x' || i == 0) continue;
        size_t a = i;
        while (a > 0 && std::isdigit(static_cast<unsigned char>(s[a - 1]))) --a;
        size_t b = i + 1;
        while (b < s.size() && std::isdigit(static_cast<unsigned char>(s[b]))) ++b;
        if (a == i || b == i + 1 || b >= s.size() || s[b] != suffix_lead) continue;
        if (a == 0 || s[a - 1] != '/') continue;
        const std::string n = std::to_string(side);
        s.replace(a, b - a, n + "x" + n);
        return s;
    }
    return s;
}

int int_of(const json::Value& v, std::string_view key) {
    return static_cast<int>(v.num(key, 0.0));
}

}  // namespace

std::string user_agent(std::string_view version) {
    return "foo_starfetch/" + std::string(version) + " ( https://github.com/travnie/twojstar )";
}

int min_interval_ms(std::string_view host) {
    if (host == "musicbrainz.org") return 1100;      // Documented: 1 request/second.
    if (host == "itunes.apple.com") return 3000;     // ~20 requests/minute.
    if (host == "api.deezer.com") return 150;        // 50 requests / 5 seconds.
    if (host == "api.discogs.com") return 1100;      // 60/minute authenticated.
    if (host == "ws.audioscrobbler.com") return 250;
    return 0;
}

std::string host_of(std::string_view url) {
    const size_t scheme = url.find("://");
    if (scheme == std::string_view::npos) return {};
    const size_t start = scheme + 3;
    size_t end = url.find_first_of("/:?#", start);
    if (end == std::string_view::npos) end = url.size();
    std::string host(url.substr(start, end - start));
    std::transform(host.begin(), host.end(), host.begin(),
                   [](char c) { return static_cast<char>(std::tolower(static_cast<unsigned char>(c))); });
    return host;
}

std::string prefer_https(std::string_view url) {
    if (url.rfind("http://", 0) != 0) return std::string(url);
    const std::string host = host_of(url);
    if (host == "coverartarchive.org" || host == "archive.org" || host.ends_with(".archive.org")) {
        return "https://" + std::string(url.substr(7));
    }
    return std::string(url);
}

namespace {

// Fields shared by search hits and lookups.
ReleaseCandidate parse_header(const json::Value& r) {
    ReleaseCandidate c;
    c.source = "musicbrainz";
    c.id = r.text("id");
    c.title = r.text("title");
    c.date = r.text("date");
    c.country = r.text("country");
    c.barcode = r.text("barcode");
    c.track_count = int_of(r, "track-count");
    c.source_score = int_of(r, "score");
    for (const auto& credit : r.list("artist-credit")) {
        c.artist += credit.text("name") + credit.text("joinphrase");
        if (c.artist_id.empty()) {
            if (const auto* id = credit.path({"artist", "id"})) c.artist_id = id->as_text();
        }
    }
    if (const auto* rg = r.get("release-group")) c.release_group_id = rg->text("id");
    for (const auto& li : r.list("label-info")) {
        if (c.label.empty()) {
            if (const auto* name = li.path({"label", "name"})) c.label = name->as_text();
        }
        if (c.catno.empty()) c.catno = li.text("catalog-number");
    }
    const auto& media = r.list("media");
    c.disc_count = static_cast<int>(media.size());
    std::vector<std::string> formats;
    for (const auto& m : media) formats.push_back(m.text("format", "?"));
    if (!formats.empty()) {
        const bool same = std::all_of(formats.begin(), formats.end(), [&](const auto& f) { return f == formats[0]; });
        if (same) {
            c.format = formats.size() > 1 ? std::to_string(formats.size()) + "\xC3\x97" + formats[0] : formats[0];
        } else {
            for (const auto& f : formats) c.format += (c.format.empty() ? "" : " + ") + f;
        }
    }
    return c;
}

std::string title_case(std::string s) {
    bool word_start = true;
    for (char& c : s) {
        if (word_start && c >= 'a' && c <= 'z') c = static_cast<char>(c - 32);
        word_start = c == ' ' || c == '-';
    }
    return s;
}

// Up to three genres, by votes; those far behind the leader are noise.
std::vector<std::string> top_genres(const json::Value* owner) {
    if (!owner) return {};
    std::vector<std::pair<int, std::string>> ranked;
    for (const auto& g : owner->list("genres")) {
        if (const auto name = g.text("name"); !name.empty()) ranked.emplace_back(int_of(g, "count"), name);
    }
    std::sort(ranked.begin(), ranked.end(), [](const auto& a, const auto& b) {
        return a.first != b.first ? a.first > b.first : a.second < b.second;
    });
    std::vector<std::string> out;
    for (const auto& [votes, name] : ranked) {
        if (out.size() == 3 || votes * 3 < ranked.front().first) break;
        out.push_back(title_case(name));
    }
    return out;
}

}  // namespace

namespace musicbrainz {

std::string release_search_url(const LocalAlbum& album, int limit) {
    std::string q = "release:" + quoted_phrase(search_album_title(album));
    if (!text::trim(album.artist).empty()) q += " AND artist:" + quoted_phrase(text::trim(album.artist));
    return "https://musicbrainz.org/ws/2/release?fmt=json&limit=" + std::to_string(limit) +
           "&query=" + text::url_encode(q);
}

std::vector<ReleaseCandidate> parse_release_search(const json::Value& root) {
    std::vector<ReleaseCandidate> out;
    for (const auto& r : root.list("releases")) {
        ReleaseCandidate c = parse_header(r);
        if (!c.id.empty()) out.push_back(std::move(c));
    }
    return out;
}

std::string release_lookup_url(std::string_view mbid) {
    return "https://musicbrainz.org/ws/2/release/" + text::url_encode(mbid) +
           "?fmt=json&inc=artist-credits+labels+recordings+release-groups+media+isrcs+genres";
}

std::optional<ReleaseCandidate> parse_release_lookup(const json::Value& root) {
    ReleaseCandidate c = parse_header(root);
    if (c.id.empty() || c.title.empty()) return std::nullopt;
    // The release group collects far more genre votes than a single edition.
    c.genres = top_genres(root.get("release-group"));
    if (c.genres.empty()) c.genres = top_genres(&root);
    int disc = 0;
    for (const auto& m : root.list("media")) {
        ++disc;
        const int position = int_of(m, "position");
        for (const auto& t : m.list("tracks")) {
            TrackInfo track;
            track.disc = position > 0 ? position : disc;
            track.number = int_of(t, "position");
            track.disc_tracks = int_of(m, "track-count");
            track.title = t.text("title");
            track.length_ms = int_of(t, "length");
            track.media = m.text("format");
            for (const auto& credit : t.list("artist-credit")) {
                track.artist += credit.text("name") + credit.text("joinphrase");
                if (track.artist_id.empty()) {
                    if (const auto* id = credit.path({"artist", "id"})) track.artist_id = id->as_text();
                }
            }
            if (const auto* recording = t.get("recording")) {
                track.recording_id = recording->text("id");
                const auto& isrcs = recording->list("isrcs");
                if (!isrcs.empty()) track.isrc = isrcs.front().as_text();
            }
            c.tracks.push_back(std::move(track));
        }
    }
    c.track_count = static_cast<int>(c.tracks.size());
    return c;
}

}  // namespace musicbrainz

namespace caa {

std::string release_url(std::string_view mbid) {
    return "https://coverartarchive.org/release/" + std::string(mbid);
}

std::vector<ArtCandidate> parse_release(const json::Value& root, int source_rank) {
    std::vector<ArtCandidate> out;
    for (const auto& img : root.list("images")) {
        const auto* front = img.get("front");
        if (!front || front->type != json::Type::Bool || !front->boolean) continue;
        const auto* thumbs = img.get("thumbnails");
        if (!thumbs) continue;
        const std::string small = prefer_https(thumbs->text("250", thumbs->text("small")));
        const std::string t500 = thumbs->text("500", thumbs->text("large"));
        const std::string t1200 = thumbs->text("1200");
        if (!t500.empty()) out.push_back({"caa", prefer_https(t500), small, 500, 500, source_rank});
        if (!t1200.empty()) out.push_back({"caa", prefer_https(t1200), small, 1200, 1200, source_rank});
        break;  // One front cover is enough.
    }
    return out;
}

}  // namespace caa

namespace itunes {

std::string album_search_url(const LocalAlbum& album, int limit) {
    const std::string term = text::trim(text::trim(album.artist) + " " + search_album_title(album));
    return "https://itunes.apple.com/search?media=music&entity=album&limit=" + std::to_string(limit) +
           "&term=" + text::url_encode(term);
}

std::string resize_art_url(std::string_view url, int side) {
    return replace_size_token(url, side, 'b');
}

namespace {

// What a search hit and a lookup both say about a collection.
void read_collection(const json::Value& r, ReleaseCandidate& c) {
    c.id = r.text("collectionId");
    c.title = r.text("collectionName");
    c.artist = r.text("artistName");
    c.date = r.text("releaseDate").substr(0, 10);
    if (const auto g = r.text("primaryGenreName"); !g.empty()) c.genres = {g};
}

}  // namespace

std::vector<ReleaseCandidate> parse_album_search(const json::Value& root, int art_side, int source_rank) {
    std::vector<ReleaseCandidate> out;
    for (const auto& r : root.list("results")) {
        if (r.text("wrapperType") != "collection") continue;
        ReleaseCandidate c;
        c.source = "itunes";
        read_collection(r, c);
        c.track_count = int_of(r, "trackCount");
        c.format = "Digital Media";
        const std::string art = r.text("artworkUrl100");
        if (!art.empty() && art_side > 0) {
            c.art.push_back({"itunes", resize_art_url(art, art_side), resize_art_url(art, 200), art_side, art_side,
                             source_rank});
        }
        out.push_back(std::move(c));
    }
    return out;
}

std::string lookup_url(std::string_view id) {
    return "https://itunes.apple.com/lookup?entity=song&limit=200&id=" + text::url_encode(id);
}

std::optional<ReleaseCandidate> parse_lookup(const json::Value& root) {
    ReleaseCandidate c;
    c.source = "itunes";
    for (const auto& r : root.list("results")) {
        if (r.text("wrapperType") == "collection") {
            read_collection(r, c);
        } else if (r.text("wrapperType") == "track" && r.text("kind") == "song") {
            TrackInfo track;
            track.title = r.text("trackName");
            track.artist = r.text("artistName");
            track.disc = std::max(1, int_of(r, "discNumber"));
            track.number = int_of(r, "trackNumber");
            track.disc_tracks = int_of(r, "trackCount");
            track.length_ms = int_of(r, "trackTimeMillis");
            c.disc_count = std::max(c.disc_count, int_of(r, "discCount"));
            c.tracks.push_back(std::move(track));
        }
    }
    if (c.id.empty() || c.tracks.empty()) return std::nullopt;
    c.track_count = static_cast<int>(c.tracks.size());
    return c;
}

}  // namespace itunes

namespace deezer {

std::string album_search_url(const LocalAlbum& album, int limit) {
    // Deezer has no escape for quotes inside a quoted term: drop them.
    auto unquoted = [](std::string s) {
        std::erase(s, '"');
        return s;
    };
    std::string q = "album:\"" + unquoted(search_album_title(album)) + "\"";
    if (!text::trim(album.artist).empty()) q = "artist:\"" + unquoted(text::trim(album.artist)) + "\" " + q;
    return "https://api.deezer.com/search/album?limit=" + std::to_string(limit) + "&q=" + text::url_encode(q);
}

std::vector<ReleaseCandidate> parse_album_search(const json::Value& root, int art_side, int source_rank) {
    std::vector<ReleaseCandidate> out;
    for (const auto& r : root.list("data")) {
        ReleaseCandidate c;
        c.source = "deezer";
        c.id = r.text("id");
        c.title = r.text("title");
        if (const auto* name = r.path({"artist", "name"})) c.artist = name->as_text();
        c.track_count = int_of(r, "nb_tracks");
        c.format = "Digital Media";
        const std::string thumb = r.text("cover_medium");
        const std::string xl = r.text("cover_xl");
        const std::string big = r.text("cover_big");
        // The CDN renders any square size: ask for exactly the cap.
        if (!xl.empty() && art_side > 0) {
            c.art.push_back({"deezer", replace_size_token(xl, art_side, '-'), thumb, art_side, art_side, source_rank});
        }
        if (!big.empty()) c.art.push_back({"deezer", big, thumb, 500, 500, source_rank});
        out.push_back(std::move(c));
    }
    return out;
}

std::string album_url(std::string_view id) {
    return "https://api.deezer.com/album/" + text::url_encode(id);
}

std::string tracks_url(std::string_view id) { return album_url(id) + "/tracks?limit=500"; }

std::optional<ReleaseCandidate> parse_album(const json::Value& album, const json::Value& tracks) {
    ReleaseCandidate c;
    c.source = "deezer";
    c.id = album.text("id");
    c.title = album.text("title");
    if (const auto* name = album.path({"artist", "name"})) c.artist = name->as_text();
    c.date = album.text("release_date");
    c.barcode = album.text("upc");
    c.label = album.text("label");
    if (const auto* genres = album.get("genres")) {
        for (const auto& g : genres->list("data")) {
            if (const auto name = g.text("name"); !name.empty()) c.genres.push_back(name);
        }
    }
    for (const auto& t : tracks.list("data")) {
        TrackInfo track;
        track.title = t.text("title");
        if (const auto* name = t.path({"artist", "name"})) track.artist = name->as_text();
        track.isrc = t.text("isrc");
        track.disc = std::max(1, int_of(t, "disk_number"));
        track.number = int_of(t, "track_position");
        track.length_ms = int_of(t, "duration") * 1000;
        c.disc_count = std::max(c.disc_count, track.disc);
        c.tracks.push_back(std::move(track));
    }
    if (c.id.empty() || c.tracks.empty()) return std::nullopt;
    for (auto& track : c.tracks) {
        track.disc_tracks = static_cast<int>(std::count_if(
            c.tracks.begin(), c.tracks.end(), [&](const TrackInfo& o) { return o.disc == track.disc; }));
    }
    c.track_count = static_cast<int>(c.tracks.size());
    return c;
}

}  // namespace deezer

namespace discogs {

namespace {

// Discogs tells namesakes apart with a number: "Nirvana (2)".
std::string plain_name(std::string_view name) {
    std::string s = text::trim(name);
    if (s.size() > 4 && s.back() == ')') {
        const size_t open = s.rfind(" (");
        if (open != std::string::npos && open + 3 < s.size() &&
            std::all_of(s.begin() + static_cast<std::ptrdiff_t>(open) + 2, s.end() - 1,
                        [](char c) { return std::isdigit(static_cast<unsigned char>(c)) != 0; })) {
            s.erase(open);
        }
    }
    return s;
}

// "Artist A", "," -> "Artist A, "; "Artist A", "&" -> "Artist A & ".
std::string credit_names(const std::vector<json::Value>& artists) {
    std::string out;
    for (const auto& a : artists) {
        out += plain_name(a.text("name"));
        const std::string join = text::trim(a.text("join"));
        if (join == ",") {
            out += ", ";
        } else if (!join.empty()) {
            out += " " + join + " ";
        }
    }
    return text::trim(out);
}

// "1991-09-00" -> "1991-09", "1991-00-00" -> "1991".
std::string clean_date(std::string date) {
    while (date.size() >= 3 && date.compare(date.size() - 3, 3, "-00") == 0) date.resize(date.size() - 3);
    return date;
}

struct Position {
    int disc = 0;  // 0 = no usable numbers (vinyl sides "A1", empty).
    int number = 0;
};

// "7", "1-7", "2.3" and "CD2-3" carry numbers; "A1" is a side, so the caller counts instead.
Position parse_position(std::string_view p) {
    size_t i = 0;
    while (i < p.size() && std::isalpha(static_cast<unsigned char>(p[i]))) ++i;
    const bool lettered = i > 0;
    const auto digits = [&](int& out) {
        const size_t start = i;
        int v = 0;
        while (i < p.size() && std::isdigit(static_cast<unsigned char>(p[i])) && v < 10000) {
            v = v * 10 + (p[i] - '0');
            ++i;
        }
        out = v;
        return i > start;
    };
    int a = 0, b = 0;
    if (!digits(a)) return {};
    if (i == p.size()) return lettered ? Position{} : Position{1, a};
    if (p[i] != '-' && p[i] != '.') return {};
    ++i;
    if (digits(b) && i == p.size()) return {a, b};
    return {};
}

// "3:45" or "1:02:03" in milliseconds; 0 when absent or odd.
int duration_ms(std::string_view d) {
    int total = 0, part = 0, groups = 0;
    for (const char c : d) {
        if (c == ':') {
            total = total * 60 + part;
            part = 0;
            ++groups;
        } else if (std::isdigit(static_cast<unsigned char>(c))) {
            part = part * 10 + (c - '0');
        } else {
            return 0;
        }
    }
    if (groups == 0 || groups > 2) return 0;
    return (total * 60 + part) * 1000;
}

std::string first_text(const std::vector<json::Value>& values) {
    for (const auto& v : values) {
        if (const auto t = text::trim(v.as_text()); !t.empty()) return t;
    }
    return {};
}

// Discogs serves a placeholder image for releases without one.
bool real_image(const std::string& url) {
    return !url.empty() && url.find("spacer.gif") == std::string::npos;
}

}  // namespace

std::string auth_header(std::string_view token) {
    const std::string t = text::trim(token);
    if (t.empty()) return {};
    for (const char c : t) {
        if (c <= ' ' || c > '~') return {};
    }
    return "Authorization: Discogs token=" + t;
}

std::string search_url(const LocalAlbum& album, int limit) {
    std::string url = "https://api.discogs.com/database/search?type=release&per_page=" + std::to_string(limit) +
                      "&release_title=" + text::url_encode(search_album_title(album));
    if (!text::trim(album.artist).empty()) url += "&artist=" + text::url_encode(text::trim(album.artist));
    return url;
}

std::vector<ReleaseCandidate> parse_search(const json::Value& root, int source_rank) {
    std::vector<ReleaseCandidate> out;
    for (const auto& r : root.list("results")) {
        if (r.text("type", "release") != "release") continue;
        ReleaseCandidate c;
        c.source = "discogs";
        c.id = r.text("id");
        // "Artist - Title" in one string.
        const std::string heading = r.text("title");
        const size_t dash = heading.find(" - ");
        c.artist = plain_name(dash == std::string::npos ? std::string_view{} : std::string_view(heading).substr(0, dash));
        c.title = text::trim(dash == std::string::npos ? heading : heading.substr(dash + 3));
        c.date = r.text("year");
        c.country = r.text("country");
        c.format = first_text(r.list("format"));
        c.label = plain_name(first_text(r.list("label")));
        c.catno = r.text("catno");
        c.barcode = first_text(r.list("barcode"));
        const std::string cover = r.text("cover_image");
        if (real_image(cover)) c.art.push_back({"discogs", cover, r.text("thumb"), 0, 0, source_rank});
        if (!c.id.empty()) out.push_back(std::move(c));
    }
    return out;
}

std::string release_url(std::string_view id) {
    return "https://api.discogs.com/releases/" + text::url_encode(id);
}

std::optional<ReleaseCandidate> parse_release(const json::Value& root, int source_rank) {
    ReleaseCandidate c;
    c.source = "discogs";
    c.id = root.text("id");
    c.title = text::trim(root.text("title"));
    c.artist = credit_names(root.list("artists"));
    c.date = clean_date(root.text("released", root.text("year")));
    c.country = root.text("country");
    if (const auto& labels = root.list("labels"); !labels.empty()) {
        c.label = plain_name(labels.front().text("name"));
        c.catno = labels.front().text("catno");
    }
    if (const auto& formats = root.list("formats"); !formats.empty()) {
        const std::string name = formats.front().text("name");
        const int qty = std::atoi(formats.front().text("qty", "1").c_str());
        c.format = qty > 1 ? std::to_string(qty) + "\xC3\x97" + name : name;
    }
    for (const auto& id : root.list("identifiers")) {
        if (id.text("type") != "Barcode") continue;
        std::string value = id.text("value");
        std::erase(value, ' ');
        if (!value.empty()) {
            c.barcode = value;
            break;
        }
    }
    for (const char* key : {"genres", "styles"}) {
        for (const auto& g : root.list(key)) {
            if (c.genres.size() < 3 && !g.as_text().empty()) c.genres.push_back(g.as_text());
        }
    }

    // Headings are not tracks; an index track holds its real tracks as sub_tracks.
    std::vector<Position> positions;
    const auto add_track = [&](const json::Value& t) {
        TrackInfo track;
        track.title = text::trim(t.text("title"));
        if (track.title.empty()) return;
        const auto& credits = t.list("artists");
        if (!credits.empty()) track.artist = credit_names(credits);
        track.length_ms = duration_ms(t.text("duration"));
        positions.push_back(parse_position(t.text("position")));
        c.tracks.push_back(std::move(track));
    };
    for (const auto& t : root.list("tracklist")) {
        const std::string type = t.text("type_", "track");
        if (type == "track") {
            add_track(t);
        } else if (type == "index") {
            for (const auto& sub : t.list("sub_tracks")) add_track(sub);
        }
    }
    // Real disc and track numbers only when every track has them. Otherwise (vinyl sides
    // "A1", "3.a" sub-tracks) a running number on one disc, so numbers never collide.
    const bool numbered = std::all_of(positions.begin(), positions.end(), [](const Position& p) { return p.disc > 0; });
    for (size_t i = 0; i < c.tracks.size(); ++i) {
        c.tracks[i].disc = numbered ? positions[i].disc : 1;
        c.tracks[i].number = numbered ? positions[i].number : static_cast<int>(i) + 1;
    }
    for (auto& track : c.tracks) {
        c.disc_count = std::max(c.disc_count, track.disc);
        track.disc_tracks = static_cast<int>(std::count_if(
            c.tracks.begin(), c.tracks.end(), [&](const TrackInfo& o) { return o.disc == track.disc; }));
    }
    c.track_count = static_cast<int>(c.tracks.size());

    // The primary image is the front; other images are back covers, inlays and photos.
    const json::Value* chosen = nullptr;
    for (const auto& img : root.list("images")) {
        if (!real_image(img.text("uri"))) continue;
        if (img.text("type") == "primary") {
            chosen = &img;
            break;
        }
        if (!chosen) chosen = &img;
    }
    if (chosen) {
        c.art.push_back({"discogs", chosen->text("uri"), chosen->text("uri150"),
                         static_cast<int>(chosen->num("width", 0.0)), static_cast<int>(chosen->num("height", 0.0)),
                         source_rank});
    }
    if (c.id.empty() || c.title.empty() || c.tracks.empty()) return std::nullopt;
    return c;
}

}  // namespace discogs

namespace lastfm {

namespace {

// The XML-to-JSON conversion makes a lone child an object: array elements or that object.
std::vector<const json::Value*> each(const json::Value* v) {
    std::vector<const json::Value*> out;
    if (!v) return out;
    if (v->is_array()) {
        for (const auto& item : v->items) out.push_back(&item);
    } else if (v->is_object()) {
        out.push_back(v);
    }
    return out;
}

// "artist" is a string in album.getInfo, an object ({"name": ...}) in some other answers.
std::string name_of(const json::Value* v) {
    if (!v) return {};
    return text::trim(v->is_object() ? v->text("name") : v->as_text());
}

// Tags are what listeners typed: mood, ownership, decades and the artist's own name are not genres.
bool noise_tag(std::string_view name, const std::string& artist_key, const std::string& title_key) {
    const std::string key = text::normalize(name);
    if (key.empty() || name.size() > 30 || key == artist_key || key == title_key) return true;
    static constexpr std::string_view kJunk[] = {"seen live", "favorites",  "favourites", "favorite",  "favourite",
                                                 "albums i own", "owned",   "my music",   "awesome",   "best",
                                                 "love",         "loved",   "good",       "cool",      "amazing",
                                                 "own it",       "i own",   "check out",  "to listen", "all"};
    if (std::find(std::begin(kJunk), std::end(kJunk), key) != std::end(kJunk)) return true;
    // "1999", "90s", "1990s": years and decades.
    size_t digits = 0;
    while (digits < key.size() && std::isdigit(static_cast<unsigned char>(key[digits]))) ++digits;
    return digits > 0 && (digits == key.size() || (digits + 1 == key.size() && key[digits] == 's'));
}

// Last.fm serves one picture under several sizes: when two sizes share a URL, the larger
// one is just the smaller one again.
void add_art(ReleaseCandidate& c, const json::Value& root, int source_rank) {
    std::string extralarge, mega, thumb;
    for (const json::Value* img : each(root.get("image"))) {
        std::string url = text::trim(img->text("#text"));
        if (url.rfind("https://", 0) != 0 && url.rfind("http://", 0) != 0) continue;  // Empty or odd.
        const std::string size = img->text("size");
        if (size == "extralarge") {
            extralarge = url;
        } else if (size == "mega" || size.empty()) {
            mega = url;
        } else if (size == "large" || (size == "medium" && thumb.empty())) {
            thumb = url;
        }
    }
    if (thumb.empty()) thumb = extralarge;
    if (!extralarge.empty()) c.art.push_back({"lastfm", extralarge, thumb, 300, 300, source_rank});
    if (!mega.empty() && mega != extralarge) c.art.push_back({"lastfm", mega, thumb, 0, 0, source_rank});
}

}  // namespace

bool valid_key(std::string_view key) {
    return key.size() == 32 && std::all_of(key.begin(), key.end(), [](char c) {
               return std::isdigit(static_cast<unsigned char>(c)) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
           });
}

std::string key_query(std::string_view key) {
    const std::string k = text::trim(key);
    return valid_key(k) ? "api_key=" + k : std::string();
}

std::string album_url(const LocalAlbum& album) {
    const std::string artist = text::trim(album.artist);
    if (artist.empty()) return {};
    return "https://ws.audioscrobbler.com/2.0/?method=album.getinfo&format=json&autocorrect=1&artist=" +
           text::url_encode(artist) + "&album=" + text::url_encode(search_album_title(album));
}

int error_code(const json::Value& root) {
    return root.is_object() ? int_of(root, "error") : 0;
}

std::optional<ReleaseCandidate> parse_album(const json::Value& root, int source_rank) {
    if (error_code(root) != 0) return std::nullopt;
    const json::Value* album = root.get("album");
    if (!album || !album->is_object()) return std::nullopt;

    ReleaseCandidate c;
    c.source = "lastfm";
    c.title = text::trim(album->text("name"));
    c.artist = name_of(album->get("artist"));
    if (c.title.empty() || c.artist.empty()) return std::nullopt;
    c.id = c.artist + " - " + c.title;  // Last.fm has no ID of its own; the MBID it may carry is not ours to write.
    c.format = "Digital Media";

    const std::string artist_key = text::normalize(c.artist), title_key = text::normalize(c.title);
    if (const json::Value* tags = album->get("toptags")) {
        for (const json::Value* tag : each(tags->get("tag"))) {
            const std::string name = text::trim(tag->text("name"));
            if (c.genres.size() < 3 && !noise_tag(name, artist_key, title_key)) c.genres.push_back(title_case(name));
        }
    }
    if (const json::Value* tracks = album->get("tracks")) {
        int position = 0;
        for (const json::Value* t : each(tracks->get("track"))) {
            ++position;
            TrackInfo track;
            track.title = text::trim(t->text("name"));
            if (track.title.empty()) continue;  // Its number stays taken: the others keep theirs.
            if (const std::string by = name_of(t->get("artist")); by != c.artist) track.artist = by;
            track.length_ms = std::max(0, int_of(*t, "duration")) * 1000;
            // The rank is the track number; the position in the list stands in when it is missing.
            const json::Value* rank = t->path({"@attr", "rank"});
            const int number = rank ? std::atoi(rank->as_text().c_str()) : 0;
            track.number = number > 0 ? number : position;
            c.tracks.push_back(std::move(track));
        }
    }
    for (auto& track : c.tracks) track.disc_tracks = static_cast<int>(c.tracks.size());
    c.track_count = static_cast<int>(c.tracks.size());
    c.disc_count = c.tracks.empty() ? 0 : 1;
    add_art(c, *album, source_rank);
    return c;
}

}  // namespace lastfm

}  // namespace starfetch::sources
