import { CONFIG } from "./config";
import { renderFeedEntryPage, renderPage } from "./page";
import { buildDayEnsembles, buildEnsemble } from "./ensemble";
import {
  airQualityChange, currentChange, FEED_ID, forecastRevision, renderAtom, warningEntries,
} from "./feed";
import {
  type Env, fetchImgwStation, fetchImgwWarnings, fetchOpenMeteo,
  fetchOpenMeteoAirQuality, fetchOpenWeather, fetchPirateWeather, fetchVisualCrossing, fetchXweather,
} from "./sources";
import type {
  AirQuality, CurrentState, DayEnsemble, Ensemble, FeedEntry, ForecastState, Reading, SourceId, Warning,
} from "./types";
import { reconcileWarnings } from "./warnings";
import { WEBMCP_SCRIPT } from "./webmcp";
import { weatherAgentDiscovery, AGENT_DISCOVERY_LINK } from "./agent-discovery";

const SITE_ORIGIN = "https://weather.bartek.lol";
const INDEXNOW_KEY = "d715f047a08ac671e4dc69cc036a7410";
const INDEXNOW_PATH = `/${INDEXNOW_KEY}.txt`;
const DISCOVERY_LINK = '</index.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="alternate"; type="text/plain", </llms.txt>; rel="describedby", ' + AGENT_DISCOVERY_LINK;

const ROBOTS = `# AI crawlers and user-triggered fetchers explicitly welcome.
User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: OAI-AdsBot
User-agent: ChatGPT-User
User-agent: anthropic-ai
User-agent: ClaudeBot
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: Claude-Agent
User-agent: Claude-Web
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: MistralAI-Index
User-agent: MistralAI-Training
User-agent: MistralAI-User
User-agent: KimiBot
User-agent: Kimi-SearchBot
User-agent: Kimi-User
User-agent: Meta-WebIndexer
User-agent: Meta-ExternalFetcher
User-agent: Meta-ExternalAgent
User-agent: Meta-ExternalAds
User-agent: facebookexternalhit
User-agent: HatchFeed
User-agent: Googlebot
User-agent: Googlebot-News
User-agent: Googlebot-Image
User-agent: Googlebot-Video
User-agent: Googlebot-Mobile
User-agent: GoogleOther
User-agent: GoogleOther-Image
User-agent: GoogleOther-Video
User-agent: Google-InspectionTool
User-agent: Google-Extended
User-agent: Google-Agent
User-agent: APIs-Google
User-agent: Applebot
User-agent: Applebot-Extended
User-agent: BingBot
User-agent: DuckDuckBot
User-agent: DuckAssistBot
User-agent: YandexBot
User-agent: YandexFavicons
User-agent: QwantBot
User-agent: SeznamBot
User-agent: MojeekBot
User-agent: SeekportBot
User-agent: search.marginalia.nu
User-agent: CCBot
User-agent: SemanticScholarBot
Content-Signal: ai-train=yes, search=yes, ai-input=yes
Allow: /

User-agent: *
Content-Signal: ai-train=yes, search=yes, ai-input=yes
Allow: /
Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
const SITEMAP = `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE_ORIGIN}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>
</urlset>
`;
const INDEX_MD = `# Pogoda Chrzanów · Kościelec

> Multi-source local weather dashboard for Kościelec in Chrzanów, Poland.

The dashboard combines several weather sources instead of presenting a single-provider forecast. It publishes current conditions, forecast ensembles, air quality, pollen observations and IMGW warnings.

## Machine-readable resources

- [Current state JSON](${SITE_ORIGIN}/state.json)
- [Weather changes Atom feed](${SITE_ORIGIN}/feed.atom)
- [IMGW warnings Atom feed](${SITE_ORIGIN}/warnings.atom)
- [Concise LLM guide](${SITE_ORIGIN}/llms.txt)
- [Full LLM guide](${SITE_ORIGIN}/llms-full.txt)
- [API catalog](${SITE_ORIGIN}/.well-known/api-catalog)
- [TRAVNY hub](https://bartek.lol/)
`;

const LLMS_RESOURCES = `## Resources

- [Dashboard](${SITE_ORIGIN}/index.md): Markdown description of the local weather dashboard.
- [Current state JSON](${SITE_ORIGIN}/state.json): machine-readable current ensemble and 7-day forecast.
- [Weather changes feed](${SITE_ORIGIN}/feed.atom): Atom feed of meaningful changes.
- [IMGW warnings feed](${SITE_ORIGIN}/warnings.atom): warning-only Atom feed.
- [ARD manifest](${SITE_ORIGIN}/.well-known/ard.json): public agent resources.
- [API catalog](${SITE_ORIGIN}/.well-known/api-catalog): RFC 9727 read-only weather API discovery.
- [OpenAPI](${SITE_ORIGIN}/openapi.json): weather endpoints, output formats and health.
- [Agent Skills](${SITE_ORIGIN}/.well-known/agent-skills/index.json): verified read-only weather skill.
- WebMCP: read_weather_state exposes the current published state on supporting browser hosts.
- [TRAVNY hub](https://bartek.lol/): related tools and services.`;

const LLMS = `# Pogoda Chrzanów · Kościelec

> Multi-source local weather dashboard with air quality, pollen and IMGW warnings.

${LLMS_RESOURCES}
- [Full LLM guide](${SITE_ORIGIN}/llms-full.txt): complete weather-service guide in one file.
`;

const LLMS_FULL = `# Pogoda Chrzanów · Kościelec full documentation

Source: ${SITE_ORIGIN}/

Description: Complete LLM-oriented guide to the TRAVNY multi-source weather service for Kościelec in Chrzanów, Poland.

## Dashboard

The service combines Open-Meteo, OpenWeather, Visual Crossing, Vaisala Xweather, Pirate Weather and IMGW data where available. The dashboard presents an ensemble rather than pretending one provider is authoritative. It includes current temperature, feels-like temperature, humidity, wind, conditions, air quality, pollen and active IMGW warnings.

${LLMS_RESOURCES}
- [Concise LLM guide](${SITE_ORIGIN}/llms.txt)

## Freshness

Current observations are refreshed on the Worker schedule and health status tracks staleness. Consumers should prefer timestamps published in JSON/feed payloads over assuming a successful HTTP response is fresh.

## Source

- [Source](https://github.com/travnie/twojstar/tree/main/weather-feed)
`;

const K = {
  entries: "entries",
  baselineCurrent: "baseline:current",
  baselineForecast: "baseline:forecast",
  baselineAir: "baseline:air",
  warnings: "warnings:active",
  current: "state:current",
  forecast: "state:forecast",
  lastGood: "lastgood:current",
  statusCurrent: "status:current",
  statusForecast: "status:forecast",
  pendingCurrent: "pending:current",
  pendingForecast: "pending:forecast",
} as const;

const KV_ROUTES = new Set(["/feed.atom", "/warnings.atom", "/state.json", "/healthz", "/"]);

const POINT_SOURCES: readonly SourceId[] = ["openmeteo", "openweather", "visualcrossing", "xweather", "pirateweather"];
type LastGood = Partial<Record<SourceId, { reading: Reading; storedAt: number }>>;
interface CycleStatus {
  ok: boolean;
  completedAt: string;
  sources?: SourceId[];
  warningsFresh?: ("meteo" | "hydro")[];
  message?: string;
}
interface PendingCurrent {
  entries: FeedEntry[];
  baselineCurrent?: Ensemble;
  baselineAir?: AirQuality;
  warnings?: Warning[];
  currentState?: CurrentState;
}
interface PendingForecast {
  entries: FeedEntry[];
  baselineForecast: DayEnsemble[];
}

async function load<T>(env: Env, key: string): Promise<T | null> {
  return env.WEATHER_KV.get(key, "json") as Promise<T | null>;
}

/** YYYY-MM-DD in the forecast time zone. */
function localToday(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: CONFIG.tz }).format(new Date());
}

/** Upcoming days only, so a stalled forecast cycle shrinks instead of showing the past. */
async function loadForecast(env: Env): Promise<ForecastState> {
  const stored = await load<ForecastState>(env, K.forecast);
  // Before the first cycle writes state:forecast, the baseline is the closest thing available.
  const days = stored?.days ?? (await load<DayEnsemble[]>(env, K.baselineForecast)) ?? [];
  const today = localToday();
  return {
    updatedAt: stored?.updatedAt ?? null,
    days: days.filter((day) => day.date >= today).slice(0, CONFIG.visibleForecastDays),
  };
}

interface EntriesMetadata {
  updatedAt: string;
  warningsUpdatedAt: string;
}

async function loadEntries(env: Env): Promise<{ entries: FeedEntry[]; metadata: EntriesMetadata | null }> {
  // Legacy KV mocks and records may have no metadata.
  if (typeof env.WEATHER_KV.getWithMetadata !== "function") {
    return { entries: (await load<FeedEntry[]>(env, K.entries)) ?? [], metadata: null };
  }
  const result = await env.WEATHER_KV.getWithMetadata(K.entries, "json") as {
    value: FeedEntry[] | null;
    metadata: EntriesMetadata | null;
  };
  return { entries: result.value ?? [], metadata: result.metadata ?? null };
}

function log(level: "info" | "warn" | "error", fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ level, ...fields }));
}

export async function pushEntries(env: Env, fresh: FeedEntry[]): Promise<void> {
  if (fresh.length === 0) return;
  const { entries: existing, metadata: previousMetadata } = await loadEntries(env);
  const unique = new Map<string, FeedEntry>();
  for (const entry of [...existing, ...fresh]) {
    const previous = unique.get(entry.id);
    if (!previous || Date.parse(entry.published) >= Date.parse(previous.published)) {
      unique.set(entry.id, entry);
    }
  }
  const merged = [...unique.values()]
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
    .slice(0, CONFIG.maxEntries);
  const payload = JSON.stringify(merged);
  if (payload === JSON.stringify(existing)) return;
  const isWarning = (entry: FeedEntry) => entry.kind === "warning_new" || entry.kind === "warning_lifted";
  const warningsChanged = JSON.stringify(existing.filter(isWarning)) !== JSON.stringify(merged.filter(isWarning));
  // HTTP dates have one-second precision. Distinct revisions must have distinct dates.
  const revisionAfter = (previous?: string): string => {
    const prior = previous ? Date.parse(previous) : NaN;
    const now = Math.floor(Date.now() / 1000) * 1000;
    return new Date(Number.isFinite(prior) ? Math.max(now, Math.floor(prior / 1000) * 1000 + 1000) : now).toISOString();
  };
  const updatedAt = revisionAfter(previousMetadata?.updatedAt);
  const metadata: EntriesMetadata = {
    updatedAt,
    warningsUpdatedAt: warningsChanged
      ? revisionAfter(previousMetadata?.warningsUpdatedAt)
      : previousMetadata?.warningsUpdatedAt
        ?? existing.find(isWarning)?.published
        ?? "2026-07-22T00:00:00.000Z",
  };
  await env.WEATHER_KV.put(K.entries, payload, { metadata });
  log("info", { msg: "entries appended", added: fresh.length, total: merged.length });
}

export async function completePendingCurrent(env: Env): Promise<boolean> {
  const pending = await load<PendingCurrent>(env, K.pendingCurrent);
  if (!pending) return false;
  if (pending.baselineCurrent) await env.WEATHER_KV.put(K.baselineCurrent, JSON.stringify(pending.baselineCurrent));
  if (pending.baselineAir) await env.WEATHER_KV.put(K.baselineAir, JSON.stringify(pending.baselineAir));
  if (pending.warnings) await env.WEATHER_KV.put(K.warnings, JSON.stringify(pending.warnings));
  if (pending.currentState) await env.WEATHER_KV.put(K.current, JSON.stringify(pending.currentState));
  await pushEntries(env, pending.entries);
  await env.WEATHER_KV.delete(K.pendingCurrent);
  return true;
}

async function completePendingForecast(env: Env): Promise<boolean> {
  const pending = await load<PendingForecast>(env, K.pendingForecast);
  if (!pending) return false;
  await env.WEATHER_KV.put(K.baselineForecast, JSON.stringify(pending.baselineForecast));
  await pushEntries(env, pending.entries);
  await env.WEATHER_KV.delete(K.pendingForecast);
  return true;
}

async function runCurrent(env: Env): Promise<void> {
  await completePendingCurrent(env);
  const [om, ow, vc, xw, pw, air, warningFetch, station] = await Promise.all([
    fetchOpenMeteo("current").catch(asNull("openmeteo")),
    fetchOpenWeather(env, "current").catch(asNull("openweather")),
    fetchVisualCrossing(env, "current").catch(asNull("visualcrossing")),
    fetchXweather(env, "current").catch(asNull("xweather")),
    fetchPirateWeather(env, "current").catch(asNull("pirateweather")),
    fetchOpenMeteoAirQuality().catch(asNull("airquality")),
    fetchImgwWarnings().catch(asNull("imgw-warnings")),
    fetchImgwStation(CONFIG.imgwStation).catch(asNull("imgw-station")),
  ]);

  const liveReadings = [om?.current, ow?.current, vc?.current, xw?.current, pw?.current]
    .filter((r): r is Reading => r != null);

  const now = Date.now();
  const cache = (await load<LastGood>(env, K.lastGood)) ?? {};
  const readings: Reading[] = [...liveReadings];
  for (const id of POINT_SOURCES) {
    if (readings.some((r) => r.source === id)) continue;
    const hit = cache[id];
    if (hit && now - hit.storedAt <= CONFIG.lastGoodMaxAgeMs) {
      readings.push(hit.reading);
      log("info", { msg: "source from cache", source: id, ageMs: now - hit.storedAt });
    }
  }
  if (liveReadings.length > 0) {
    const next: LastGood = { ...cache };
    for (const r of liveReadings) next[r.source] = { reading: r, storedAt: now };
    await env.WEATHER_KV.put(K.lastGood, JSON.stringify(next));
  }
  log("info", { msg: "current sources", n: readings.length, sources: readings.map((r) => r.source) });

  const fresh: FeedEntry[] = [];
  let ensemble: Ensemble | null = null;
  let baselineCurrent: Ensemble | null = null;
  let baselineAir: AirQuality | null = null;

  if (readings.length > 0) {
    ensemble = buildEnsemble(readings);
    const prev = await load<Ensemble>(env, K.baselineCurrent);
    const entry = currentChange(prev, ensemble);
    if (entry) {
      fresh.push(entry);
      baselineCurrent = ensemble;
    }
  }

  if (air) {
    const prevAir = await load<AirQuality>(env, K.baselineAir);
    const entry = airQualityChange(prevAir, air);
    if (entry) {
      fresh.push(entry);
      baselineAir = air;
    }
  }

  const prevWarnings = (await load<Warning[]>(env, K.warnings)) ?? [];
  const warningResult = warningFetch ?? { warnings: [], succeeded: [] };
  const warnings = reconcileWarnings(prevWarnings, warningResult);
  fresh.push(...warningEntries(prevWarnings, warnings));
  const warningsChanged = JSON.stringify(warnings) !== JSON.stringify(prevWarnings);
  if (warningResult.succeeded.length === 0) {
    log("warn", { msg: "IMGW warnings unavailable; preserving unexpired previous state" });
  }

  const prevState = await load<CurrentState>(env, K.current);
  let currentState: CurrentState | undefined;
  if (ensemble) {
    currentState = {
      ensemble,
      warnings,
      airQuality: air ?? prevState?.airQuality ?? null,
      imgwStation: station ?? prevState?.imgwStation ?? null,
    };
  } else if (prevState) {
    currentState = {
      ...prevState,
      warnings,
      airQuality: air ?? prevState.airQuality,
      imgwStation: station ?? prevState.imgwStation,
    };
  }

  const pending: PendingCurrent = { entries: fresh };
  if (baselineCurrent) pending.baselineCurrent = baselineCurrent;
  if (baselineAir) pending.baselineAir = baselineAir;
  if (warningsChanged || warningResult.succeeded.length > 0) pending.warnings = warnings;
  if (currentState) pending.currentState = currentState;
  if (fresh.length || pending.baselineCurrent || pending.baselineAir || pending.warnings || pending.currentState) {
    await env.WEATHER_KV.put(K.pendingCurrent, JSON.stringify(pending));
    await completePendingCurrent(env);
  }
  const status: CycleStatus = {
    ok: liveReadings.length > 0,
    completedAt: new Date().toISOString(),
    sources: liveReadings.map((reading) => reading.source),
    warningsFresh: warningFetch?.succeeded ?? [],
  };
  await env.WEATHER_KV.put(K.statusCurrent, JSON.stringify(status));
}

async function runForecast(env: Env): Promise<void> {
  await completePendingForecast(env);
  const [om, ow, vc, xw, pw] = await Promise.all([
    fetchOpenMeteo("forecast").catch(asNull("openmeteo")),
    fetchOpenWeather(env, "forecast").catch(asNull("openweather")),
    fetchVisualCrossing(env, "forecast").catch(asNull("visualcrossing")),
    fetchXweather(env, "forecast").catch(asNull("xweather")),
    fetchPirateWeather(env, "forecast").catch(asNull("pirateweather")),
  ]);

  const perSource = [om?.days ?? [], ow?.days ?? [], vc?.days ?? [], xw?.days ?? [], pw?.days ?? []]
    .filter((d) => d.length > 0);
  if (perSource.length === 0) {
    log("warn", { msg: "no forecast sources" });
    const status: CycleStatus = { ok: false, completedAt: new Date().toISOString(), message: "no forecast sources" };
    await env.WEATHER_KV.put(K.statusForecast, JSON.stringify(status));
    return;
  }

  const next = buildDayEnsembles(perSource);
  const prev = await load<DayEnsemble[]>(env, K.baselineForecast);
  const entry = forecastRevision(prev, next);
  if (entry) {
    const pending: PendingForecast = { entries: [entry], baselineForecast: next };
    await env.WEATHER_KV.put(K.pendingForecast, JSON.stringify(pending));
    await completePendingForecast(env);
  } else {
    // Keep reference values for known days, add new ones. Otherwise the baseline
    // expires after a quiet week and no later revision can ever match a date.
    // Future days absent from a partial cycle stay, so restored coverage is still compared.
    const days = new Map([...next, ...(prev ?? [])].map((day) => [day.date, day]));
    const today = localToday();
    const baseline = [...days.values()].filter((day) => day.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date));
    await env.WEATHER_KV.put(K.baselineForecast, JSON.stringify(baseline));
  }
  // After the revision: a failed write here must not lose a feed entry.
  const forecast: ForecastState = { updatedAt: new Date().toISOString(), days: next };
  await env.WEATHER_KV.put(K.forecast, JSON.stringify(forecast));
  const sources = [om, ow, vc, xw, pw]
    .flatMap((result) => result?.days[0]?.source ? [result.days[0].source] : []);
  const status: CycleStatus = { ok: true, completedAt: new Date().toISOString(), sources };
  await env.WEATHER_KV.put(K.statusForecast, JSON.stringify(status));
}

function asNull(source: string) {
  return (e: unknown) => {
    log("warn", { msg: "source failed", source, error: e instanceof Error ? e.message : String(e) });
    return null;
  };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;
    if (pathname === "/index.html") {
      url.protocol = "https:";
      url.pathname = "/";
      return Response.redirect(url.toString(), 301);
    }

    if (pathname === INDEXNOW_PATH && url.origin !== SITE_ORIGIN) {
      return new Response("not found", { status: 404 });
    }

    const agentDiscovery = await weatherAgentDiscovery(req);
    if (agentDiscovery) return agentDiscovery;

    const discovery = discoveryResponse(pathname);
    if (discovery) return discovery;

    if (pathname.startsWith("/events/")) {
      const encodedId = pathname.slice("/events/".length);
      if (!encodedId || encodedId.length > 512 || encodedId.includes("/")) {
        return new Response("not found", { status: 404 });
      }
      let id: string;
      try {
        id = decodeURIComponent(encodedId);
      } catch {
        return new Response("not found", { status: 404 });
      }
      const entries = (await load<FeedEntry[]>(env, K.entries)) ?? [];
      const entry = entries.find((item) => item.id === id);
      if (!entry) return new Response("not found", { status: 404 });
      return new Response(req.method === "HEAD" ? null : renderFeedEntryPage(SITE_ORIGIN, entry), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "public, max-age=600",
        },
      });
    }
    if (!KV_ROUTES.has(pathname)) return new Response("not found", { status: 404 });
    const { entries, metadata } = await loadEntries(env);

    switch (pathname) {
      case "/feed.atom": {
        const updated = metadata?.updatedAt ?? entries[0]?.published;
        return atom(renderAtom(entries, `Pogoda — ${CONFIG.place}`, SITE_ORIGIN, "/feed.atom", FEED_ID, updated), req, updated);
      }
      case "/warnings.atom": {
        const warnings = entries.filter((e) => e.kind === "warning_new" || e.kind === "warning_lifted");
        const updated = metadata?.warningsUpdatedAt ?? warnings[0]?.published;
        return atom(renderAtom(
          warnings,
          `Ostrzeżenia IMGW — ${CONFIG.place}`,
          SITE_ORIGIN,
          "/warnings.atom",
          `${FEED_ID}:warnings`,
          updated,
        ), req, updated);
      }
      case "/state.json": {
        const [state, forecast] = await Promise.all([load<CurrentState>(env, K.current), loadForecast(env)]);
        return json({ place: CONFIG.place, ...state, forecast, entryCount: entries.length });
      }
      case "/healthz": {
        const [current, forecast] = await Promise.all([
          load<CycleStatus>(env, K.statusCurrent),
          load<CycleStatus>(env, K.statusForecast),
        ]);
        const currentAgeMs = current ? Date.now() - Date.parse(current.completedAt) : null;
        const healthy = Boolean(current?.ok && currentAgeMs !== null && currentAgeMs <= CONFIG.currentStaleAfterMs);
        return json({ ok: healthy, entries: entries.length, current, forecast, currentAgeMs }, healthy ? 200 : 503);
      }
      case "/": {
        const [state, forecast] = await Promise.all([load<CurrentState>(env, K.current), loadForecast(env)]);
        return new Response(renderPage(SITE_ORIGIN, state, entries, forecast), {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "public, max-age=300, stale-while-revalidate=600",
            "link": DISCOVERY_LINK,
          },
        });
      }
      default:
        return new Response("not found", { status: 404 });
    }
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const job = event.cron === "0 5 * * *" ? runForecast(env) : runCurrent(env);
    ctx.waitUntil(job.catch((e) => log("error", { msg: "cron failed", cron: event.cron, error: String(e) })));
  },
};

function discoveryResponse(pathname: string): Response | undefined {
  switch (pathname) {
    case INDEXNOW_PATH:
      return cachedResponse(INDEXNOW_KEY, "text/plain; charset=utf-8", 86400);
    case "/robots.txt":
      return cachedResponse(ROBOTS, "text/plain; charset=utf-8", 86400);
    case "/webmcp.js":
      return cachedResponse(WEBMCP_SCRIPT, "text/javascript; charset=utf-8", 3600);
    case "/sitemap.xml":
      return cachedResponse(SITEMAP, "application/xml; charset=utf-8", 86400);
    case "/index.md":
      return cachedResponse(INDEX_MD, "text/markdown; charset=utf-8", 3600, { link: `<${SITE_ORIGIN}/>; rel="canonical"` });
    case "/llms.txt":
      return cachedResponse(LLMS, "text/plain; charset=utf-8", 3600);
    case "/llms-full.txt":
      return cachedResponse(LLMS_FULL, "text/plain; charset=utf-8", 3600);
  }
}

function cachedResponse(body: string, contentType: string, maxAge: number, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    headers: {
      "content-type": contentType,
      "cache-control": `max-age=${maxAge}`,
      ...extra,
    },
  });
}

async function atom(body: string, request: Request, lastUpdate?: string): Promise<Response> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)));
  const etag = '"' + Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("") + '"';
  const updatedMs = lastUpdate ? Date.parse(lastUpdate) : NaN;
  const headers = new Headers({
    "content-type": "application/atom+xml; charset=utf-8",
    "cache-control": "max-age=600",
    "access-control-allow-origin": "*",
    etag,
  });
  if (Number.isFinite(updatedMs)) {
    headers.set("last-modified", new Date(updatedMs).toUTCString());
  }

  if (request.method === "GET" || request.method === "HEAD") {
    const ifNoneMatch = request.headers.get("if-none-match");
    const ifModifiedSince = request.headers.get("if-modified-since");
    // Quoted entity-tags may contain commas and '*' (RFC 9110).
    const matchesTag = ifNoneMatch?.trim() === "*" ||
      (ifNoneMatch?.match(/(?:W\/)?"[^"]*"/g) ?? []).some((tag) =>
        tag.replace(/^W\//, "") === etag);
    const modifiedSince = ifModifiedSince ? Date.parse(ifModifiedSince) : NaN;
    const notModified = ifNoneMatch !== null ? matchesTag : (
      Number.isFinite(updatedMs) && Number.isFinite(modifiedSince)
      && Math.ceil(updatedMs / 1000) <= Math.floor(modifiedSince / 1000)
    );
    if (notModified) return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : body, { headers });
}
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    },
  });
}
