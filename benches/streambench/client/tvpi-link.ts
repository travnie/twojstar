const TVPI_ORIGIN = "https://tvpi.bartek.lol/";
const TVPI_HUB = "https://bartek.lol/tv/";
const LEGACY_PLAYLIST = /^https:\/\/(?:bartek\.lol\/tv\/([a-z0-9-]{1,32})\.m3u8?|tvpi\.travny\.workers\.dev\/([a-z0-9-]{1,32})\.m3u8)$/;
const NATIVE_PLAYLIST = /^https:\/\/tvpi\.bartek\.lol\/[a-z0-9-]{1,32}\.m3u8$/;

export function isNativeTvpiUrl(url: string): boolean {
  return NATIVE_PLAYLIST.test(url);
}

export function nativeTvpiUrl(url: string): string {
  const match = LEGACY_PLAYLIST.exec(url);
  return match ? `${TVPI_ORIGIN}${match[1] ?? match[2]}.m3u8` : url;
}

export function tvpiLink(fragment: string) {
  const slug = new URLSearchParams(fragment.slice(1)).get("tvpi");
  return slug && /^[a-z0-9-]{1,32}$/.test(slug)
    ? { slug, url: `${TVPI_ORIGIN}${slug}.m3u8`, hubAlias: `${TVPI_HUB}${slug}.m3u8` }
    : null;
}
