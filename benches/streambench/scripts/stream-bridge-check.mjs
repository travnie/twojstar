import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { itemKey } from "../public/local-state.js";
import { isRecoverableHlsError, shouldWaitForHlsRecovery } from "../public/playback-recovery-policy.js";
import { isNativeTvpiUrl, nativeTvpiUrl, tvpiLink } from "../public/tvpi-link.js";
import { parseProviderRelays } from "../public/provider-relay.js";
import { relayTarget } from "../public/stream-bridge.js";
import { activePlaylistIndex, playbackSubmissionContext, setActivePlaylistIndex, submitPlaybackForm } from "../public/playback-submission.js";

assert.deepEqual(tvpiLink("#tvpi=tvp1"), {
  slug: "tvp1",
  url: "https://tvpi.bartek.lol/tvp1.m3u8",
  hubAlias: "https://bartek.lol/tv/tvp1.m3u8",
});
assert.equal(tvpiLink("#tvpi=../tvp1"), null);
assert.equal(tvpiLink("#tvpi=https%3A%2F%2Fexample.com%2Ftvp1"), null);
assert.equal(tvpiLink("#player"), null);
const tvpi = tvpiLink("#tvpi=tvp1");
assert.equal(itemKey({ providerId: "direct", url: tvpi.hubAlias }), "direct:https://bartek.lol/tv/tvp1.m3u8");
for (const legacy of [
  "https://bartek.lol/tv/tvp1.m3u",
  "https://bartek.lol/tv/tvp1.m3u8",
  "https://tvpi.travny.workers.dev/tvp1.m3u8",
]) {
  assert.equal(nativeTvpiUrl(legacy), tvpi.url);
  assert.equal(relayTarget(legacy, { bundledUrls: new Set([tvpi.url]), portable: true })?.searchParams.get("url"), tvpi.url);
}
assert.equal(nativeTvpiUrl("https://bartek.lol/tv/tvp1.m3u8?x=1"), "https://bartek.lol/tv/tvp1.m3u8?x=1");
assert.equal(isNativeTvpiUrl(tvpi.url), true);
assert.equal(isNativeTvpiUrl("https://tvpi.bartek.lol.evil.test/tvp1.m3u8"), false);
assert.equal(isNativeTvpiUrl("https://tvpi.bartek.lol/other/tvp1.m3u8"), false);
assert.equal(relayTarget(tvpi.url, { bundledUrls: new Set([tvpi.url]) }), null);
assert.equal(relayTarget(tvpi.url, {
  bundledUrls: new Set([tvpi.url]), portable: true,
})?.searchParams.get("url"), tvpi.url);
assert.equal(relayTarget(tvpi.url, { portable: true }), null);

const origin = "https://streambench.example";
const httpRadio = "http://radio.example/live.mp3?token=abc";
const hls = "https://video.example/live/master.m3u8?token=abc";
const httpsAudio = "https://radio.example/live.mp3";
const bundledUrls = new Set([httpRadio, hls, httpsAudio]);

const radioRelay = relayTarget(httpRadio, { origin, bundledUrls });
assert.equal(radioRelay?.origin, origin);
assert.equal(radioRelay?.pathname, "/api/relay");
assert.equal(radioRelay?.searchParams.get("url"), httpRadio);
assert.equal(radioRelay?.hash, "#streambench.mp3");

const hlsRelay = relayTarget(hls, { origin, bundledUrls });
assert.equal(hlsRelay?.searchParams.get("url"), hls);
assert.equal(hlsRelay?.hash, "#streambench.m3u8");

const providerSource = "http://provider.example/live/master.m3u8";
const providerRelay = `${origin}/api/relay?url=${encodeURIComponent(providerSource)}&sig=${"a".repeat(43)}#streambench.m3u8`;
const providerRelays = parseProviderRelays(
  `#EXTM3U\n#EXTINF:-1 streambench-relay="${providerRelay}",Provider\n${providerSource}\n`,
  origin,
);
const signedRelay = relayTarget(providerSource, { origin, bundledUrls, providerRelays });
assert.equal(signedRelay?.href, providerRelay);

assert.equal(relayTarget(httpsAudio, { origin, bundledUrls }), null);
assert.equal(relayTarget("http://other.example/live.mp3", { origin, bundledUrls }), null);
assert.equal(relayTarget("not a url", { origin, bundledUrls }), null);

assert.equal(isRecoverableHlsError("HLS: manifestLoadError"), true);
assert.equal(isRecoverableHlsError("HLS: fragLoadTimeOut"), true);
assert.equal(isRecoverableHlsError("HLS: bufferAppendError"), false);
assert.equal(isRecoverableHlsError("HLS: manifestLoadError", "loading"), false);
assert.equal(shouldWaitForHlsRecovery("HLS: manifestLoadError", "error", "idle"), true);
assert.equal(shouldWaitForHlsRecovery("HLS: manifestLoadError", "error", "pending"), true);
assert.equal(shouldWaitForHlsRecovery("HLS: manifestLoadError", "error", "exhausted"), false);

const submitted = [];
const fakeForm = {
  dataset: {},
  requestSubmit() { submitted.push(playbackSubmissionContext(fakeForm)); },
};
setActivePlaylistIndex(fakeForm, 0);
assert.equal(activePlaylistIndex(fakeForm), 0);
submitPlaybackForm(fakeForm, { preserveAttempt: true, mutedFallback: true });
assert.deepEqual(submitted, [{ playlistIndex: 0, preserveSelection: true, preserveAttempt: true, mutedFallback: true }]);
assert.equal(activePlaylistIndex(fakeForm), 0);
assert.equal(playbackSubmissionContext(fakeForm).playlistIndex, -1);
assert.equal(playbackSubmissionContext(fakeForm).mutedFallback, false);

const [appSource, workspaceSource, bridgeSource, recoverySource, sourceWorkspaceSource] = await Promise.all([
  readFile(new URL("../client/app.ts", import.meta.url), "utf8"),
  readFile(new URL("../client/playlist-workspace.ts", import.meta.url), "utf8"),
  readFile(new URL("../client/stream-bridge.ts", import.meta.url), "utf8"),
  readFile(new URL("../client/playback-recovery.ts", import.meta.url), "utf8"),
  readFile(new URL("../client/source-workspace.ts", import.meta.url), "utf8"),
]);
assert.match(appSource, /import "\.\/stream-bridge\.js";/);
const playbackStart = appSource.indexOf("async function startPlaylistPlayback");
const playbackEnd = appSource.indexOf("function stopStreamPlayback", playbackStart);
assert.ok(playbackStart >= 0 && playbackEnd > playbackStart);
const webmcpPlayback = appSource.slice(playbackStart, playbackEnd);
assert.match(webmcpPlayback, /action\.click\(\)/);
assert.doesNotMatch(webmcpPlayback, /\bplayStream\s*\(\s*item\.url\b/);
assert.match(appSource, /playbackSubmissionContext/);
const player = appSource.slice(appSource.indexOf("function playStream"), appSource.indexOf("for (const media", appSource.indexOf("function playStream")));
assert.match(player, /streambenchActiveMutedFallback = String\(Boolean\(options.mutedFallback\)\)/);
assert.match(recoverySource, /mutedFallback: form.dataset.streambenchActiveMutedFallback === "true"/);
assert.match(workspaceSource, /StreambenchWorkspace/);
assert.match(workspaceSource, /submitPlaybackForm/);
assert.match(workspaceSource, /url: location.protocol === "file:" \? link.url : link.hubAlias/);
assert.match(bridgeSource, /submitPlaybackForm/);
assert.doesNotMatch(bridgeSource, /streambench:channel/);
assert.match(recoverySource, /streambench:playback-stop/);
assert.match(sourceWorkspaceSource, /streambench:playback-stop/);
assert.match(sourceWorkspaceSource, /generation !== sourceGeneration/);

console.log("stream bridge checks passed");
