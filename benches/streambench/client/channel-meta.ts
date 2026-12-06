const EXTERNAL_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "twitch.tv",
  "www.twitch.tv",
  "player.twitch.tv",
  "vimeo.com",
  "www.vimeo.com",
  "player.vimeo.com",
  // TVP's CDN sends CORS headers only for vod.tvp.pl and geo-blocks Cloudflare, so browsers
  // and the relay can't play TVPI streams. Hand them to a native player (MPC-HC, VLC, IPTV apps).
  "tvpi.travny.workers.dev",
]);

// Hub alias of the same streams: bartek.lol/tv/<slug>.m3u8 redirects to the TVPI Worker.
const TVPI_HUB_PLAYLIST = /^\/tv\/[a-z0-9-]{1,32}\.m3u8$/i;

const AUDIO_PATTERN =/\.(mp3|aac|m4a|ogg|opus|flac)(?:$|[?#])/i;
const VIDEO_FILE_PATTERN = /\.(mp4|m4v|webm|ogv|mov)(?:$|[?#])/i;
const HLS_PATTERN = /\.m3u8(?:$|[?#])/i;

export type ChannelClassificationOptions = {
  title?: string;
  radio?: boolean;
  quality?: string;
};

export type ChannelClassification = {
  external: boolean;
  playback: "Stream" | "Link" | "HLS" | "Audio" | "Plik";
  protocol: "HTTPS" | "HTTP";
  quality: string;
};

export function inferQuality(title = "", declared = ""): string {
  const declaredLabel = String(declared || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 48);
  const source = `${declaredLabel} ${title}`.toUpperCase();
  if (/\b(4K|UHD|2160P)\b/.test(source)) return "4K";
  if (/\b(FHD|1080P)\b/.test(source)) return "FHD";
  if (/\b(HD|720P)\b/.test(source)) return "HD";
  if (/\b(SD|576P|480P)\b/.test(source)) return "SD";
  return declaredLabel;
}

export function classifyChannel(
  rawUrl: string,
  { title = "", radio = false, quality = "" }: ChannelClassificationOptions = {},
): ChannelClassification {
  const url = new URL(rawUrl);
  const host = url.hostname.toLowerCase();
  const external = EXTERNAL_HOSTS.has(host) || (host === "bartek.lol" && TVPI_HUB_PLAYLIST.test(url.pathname));
  let playback: ChannelClassification["playback"] = "Stream";

  if (external) playback = "Link";
  else if (HLS_PATTERN.test(url.href)) playback = "HLS";
  else if (radio || AUDIO_PATTERN.test(url.href)) playback = "Audio";
  else if (VIDEO_FILE_PATTERN.test(url.href)) playback = "Plik";

  return {
    external,
    playback,
    protocol: url.protocol === "https:" ? "HTTPS" : "HTTP",
    quality: inferQuality(title, quality),
  };
}
