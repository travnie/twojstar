const TVPI_HUB = "https://bartek.lol/tv/";
const TVPI_WORKER = "https://tvpi.travny.workers.dev/";
const HUB_PLAYLIST = /^https:\/\/bartek\.lol\/tv\/([a-z0-9-]{1,32})\.m3u8$/;
const NATIVE_PLAYLIST = /^https:\/\/tvpi\.travny\.workers\.dev\/[a-z0-9-]{1,32}\.m3u8$/;

export function isNativeTvpiUrl(url: string): boolean {
  return NATIVE_PLAYLIST.test(url);
}

export function nativeTvpiUrl(url: string): string {
  const match = HUB_PLAYLIST.exec(url);
  return match ? `${TVPI_WORKER}${match[1]}.m3u8` : url;
}

export function tvpiLink(fragment: string) {
  const slug = new URLSearchParams(fragment.slice(1)).get("tvpi");
  return slug && /^[a-z0-9-]{1,32}$/.test(slug)
    ? { slug, url: `${TVPI_WORKER}${slug}.m3u8`, hubAlias: `${TVPI_HUB}${slug}.m3u8` }
    : null;
}
