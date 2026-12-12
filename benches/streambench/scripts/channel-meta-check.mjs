import { classifyChannel, inferQuality } from "../public/channel-meta.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(inferQuality("Kanał 4K") === "4K", "4K quality was not detected");
assert(inferQuality("Kanał", "1080p") === "FHD", "FHD quality was not detected");
assert(inferQuality("Kanał HD") === "HD", "HD quality was not detected");
assert(inferQuality("Kanał") === "", "unknown quality should stay empty");
assert(inferQuality("Radio", "MP3 · 128 kb/s") === "MP3 · 128 kb/s", "declared technical label was not preserved");

const hls = classifyChannel("https://example.com/live.m3u8", { title: "News HD" });
assert(hls.playback === "HLS" && hls.protocol === "HTTPS" && hls.quality === "HD", "HLS metadata mismatch");

const radio = classifyChannel("http://example.com/live", { radio: true, quality: "AAC · 192 kb/s" });
assert(radio.playback === "Audio" && radio.protocol === "HTTP", "radio metadata mismatch");
assert(radio.quality === "AAC · 192 kb/s", "radio technical metadata mismatch");

const file = classifyChannel("https://example.com/video.mp4");
assert(file.playback === "Plik", "video file metadata mismatch");

for (const url of [
  "https://www.youtube.com/watch?v=test",
  "https://player.vimeo.com/video/123",
]) {
  const external = classifyChannel(url);
  assert(external.external && external.playback === "Link", `external page metadata mismatch: ${url}`);
}

for (const url of [
  "https://tvpi.bartek.lol/tvp1.m3u8",
  "https://tvpi.travny.workers.dev/tvp1.m3u8",
  "https://bartek.lol/tv/tvp1.m3u8",
  "https://bartek.lol/tv/tvp1.m3u",
]) {
  const channel = classifyChannel(url);
  assert(!channel.external && channel.playback === "HLS", `TVPI should play as HLS: ${url}`);
}

for (const url of ["https://bartek.lol/tv/", "https://bartek.lol/radio/live.m3u8", "https://bartek.lol/tv/a/b.m3u8"]) {
  assert(!classifyChannel(url).external, `non-TVPI bartek.lol URL must stay playable: ${url}`);
}

console.log("channel metadata checks passed");
