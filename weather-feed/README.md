# [Weather Feed](https://weather.bartek.lol/)

[![Weather CI](https://github.com/travnie/twojstar/actions/workflows/weather-ci.yml/badge.svg?branch=main)](https://github.com/travnie/twojstar/actions/workflows/weather-ci.yml) [![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?logo=cloudflareworkers&logoColor=white&style=flat-square)](https://developers.cloudflare.com/workers/) [![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white&style=flat-square)](https://www.typescriptlang.org/)

Cloudflare Worker for Kościelec/Chrzanów (50.14 N, 19.42 E). Normalizes up to five weather sources; publishes **changes**, not repeated readings. [Canonical host](https://weather.bartek.lol/) stays authoritative for schema, sitemap and Atom IDs.

## Public routes

| Route | Output |
| --- | --- |
| `/` | Weather dashboard |
| `/feed.atom` | All change events, including weather, air quality and IMGW alerts |
| `/warnings.atom` | IMGW alerts |
| `/events/:id` | Readable, permanent-while-retained page for an individual Atom event |
| `/state.json` | Ensemble, 7-day forecast, warnings, air quality, station reference |
| `/healthz` | 503 for stale/unhealthy **current** cycle; forecast health reported separately in JSON body |

- Atom feeds expose strong ETags and revision-aware Last-Modified validators for conditional requests. Last-Modified for legacy warning records may be absent until the next KV update; ETags remain authoritative.
- Each entry links to a dedicated event detail URL; events available while retained in WEATHER_KV.

## Agent discovery

- `/.well-known/ard.json` (and legacy `ai-catalog.json`) advertises real read-only HTTP and browser WebMCP capabilities.
- `/.well-known/api-catalog` serves an RFC 9727 Linkset pointing at `/openapi.json`, `/llms-full.txt`, and `/healthz`.
- `/.well-known/agent-skills/index.json` lists a weather skill with the SHA-256 of the exact published Markdown bytes. Browser `read_weather_state` remains read-only and requires a supporting browser.
- No OAuth, agent registration or remote MCP server; users can read existing public endpoints without credentials.

## Schedule / behavior

- `0 */2 * * *`: current observations, air quality and IMGW warnings. `0 5 * * *`: 7-day forecast (`state:forecast`, every successful run) and forecast revisions (`baseline:forecast`: replaced on a revision, otherwise only extended with new days).
- Ensemble: median and spread. Change triggers include ≥3 °C, rain start/stop, major forecast revision. OpenWeather 3-hour slots use `Europe/Warsaw` days.
- IMGW meteo limited to powiat `1203`, hydro to Małopolskie. Partial outages preserve still-valid alerts and **never fabricate an alert-cleared event**. Station readings are reference only, not blended.
- Read-only HTTP paths; scheduled events own KV writes. Quotas cap refresh frequency.

## Work / deploy

Local dev needs no Cloudflare login. Deploy with a scoped `CLOUDFLARE_API_TOKEN` (Worker/KV permissions only; no billing); Wrangler 4.168+ default OAuth login requests `billing:write`, so avoid broad interactive login for this project.

```sh
cd weather-feed
npm ci
npm run check
npm run dev
# Set up the environment before a production deploy (examples):
# npx wrangler kv namespace create WEATHER_KV  # new environments only; bind ID in wrangler.jsonc
# npx wrangler secret put OPENWEATHER_KEY
# npx wrangler secret put VISUALCROSSING_KEY
# npx wrangler secret put XWEATHER_CLIENT_ID
# npx wrangler secret put XWEATHER_CLIENT_SECRET
# npx wrangler secret put PIRATEWEATHER_API_KEY
# npm run deploy
```

Local KV begins empty. Trigger both configured schedules in [Local Explorer](https://developers.cloudflare.com/workers/local-development/local-explorer/), or run:

```sh
npx wrangler dev --test-scheduled
# In another shell, invoke the current cycle and forecast cycle:
curl -G --data-urlencode 'cron=0 */2 * * *' http://localhost:8787/cdn-cgi/local/scheduled
curl -G --data-urlencode 'cron=0 5 * * *' http://localhost:8787/cdn-cgi/local/scheduled
```

Without a completed current cycle, local `/healthz` may report 503. The two cron values select different handlers; `/__scheduled` is not the Wrangler route.

- Secrets: `OPENWEATHER_KEY`, `VISUALCROSSING_KEY`; Xweather uses `XWEATHER_CLIENT_ID` + `XWEATHER_CLIENT_SECRET` or `XWEATHER_API_KEY`; Pirate Weather uses `PIRATEWEATHER_API_KEY`.
- Open-Meteo/IMGW need no keys; missing paid providers degrade coverage rather than break the service.
- Current `wrangler.jsonc` binds production `WEATHER_KV`; use a **separate KV namespace** for a new environment.
- CI validates TypeScript/tests (IMGW outages, expiry, Warsaw time, Atom IDs). See [workflow](../.github/workflows/weather-ci.yml).
