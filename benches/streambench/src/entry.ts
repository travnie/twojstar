import { faviconResponse } from "./favicons.ts";
import worker from "./index.ts";
import { handleMediaApi } from "./media-api.ts";
import { handleSignedMediaApi } from "./signed-media-api.ts";
import { annotateProviderPlaylistResponse } from "./source-signing.ts";

function isProviderPlaylist(pathname: string): boolean {
  return pathname === "/api/playlist"
    || /^\/api\/providers\/[a-z0-9-]+\/playlist$/.test(pathname);
}

// Origins of portable.html: "null" when opened as a file, the other one inside an Android WebView
// that serves it through WebViewAssetLoader (Kanarek). Any app using that loader can present it, so
// it earns the same trust as "null". Exact matches only.
const PORTABLE_ORIGINS = new Set(["null", "https://streambench.appassets.androidplatform.net"]);

function portableOrigin(request: Request, url: URL): string | null {
  const origin = request.headers.get("origin");
  return url.pathname.startsWith("/api/") && origin && PORTABLE_ORIGINS.has(origin) ? origin : null;
}

function portableApiRequest(request: Request, url: URL): Request {
  if (!portableOrigin(request, url)) return request;
  const headers = new Headers(request.headers);
  headers.set("sec-fetch-site", "same-origin");
  return new Request(request, { headers });
}

function portableApiResponse(request: Request, url: URL, response: Response): Response {
  const origin = portableOrigin(request, url);
  const isApi = url.pathname.startsWith("/api/") || url.pathname === "/health";
  if (!origin && !isApi) return response;
  const headers = new Headers(response.headers);
  if (isApi) headers.set("x-robots-tag", "noindex");
  if (origin) {
    headers.set("access-control-allow-origin", origin);
    // The one custom header the client reads; cross-origin scripts cannot see it otherwise.
    headers.set("access-control-expose-headers", "x-streambench-source-count");
    headers.set("vary", [headers.get("vary"), "Origin"].filter(Boolean).join(", "));
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    _context: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/index.html") {
      url.pathname = "/";
      return Response.redirect(url.toString(), 301);
    }
    const preflightOrigin = request.method === "OPTIONS" ? portableOrigin(request, url) : null;
    if (preflightOrigin) {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": preflightOrigin,
          "access-control-allow-methods": "GET, HEAD, OPTIONS",
          "access-control-allow-headers": "Range",
          "access-control-max-age": "86400",
          vary: "Origin",
        },
      });
    }

    const apiRequest = portableApiRequest(request, url);
    const signedMediaApi = await handleSignedMediaApi(apiRequest, env);
    if (signedMediaApi) return portableApiResponse(request, url, signedMediaApi);

    const mediaApi = await handleMediaApi(apiRequest, env);
    if (mediaApi) return portableApiResponse(request, url, mediaApi);

    const icon = faviconResponse(url.pathname);
    if (icon) {
      return request.method === "HEAD"
        ? new Response(null, { status: icon.status, headers: icon.headers })
        : icon;
    }

    const response = await worker.fetch(apiRequest, env);
    const annotated = isProviderPlaylist(url.pathname)
      ? await annotateProviderPlaylistResponse(response, url, env.STREAMBENCH_RELAY_SECRET)
      : response;
    return portableApiResponse(request, url, annotated);
  },
} satisfies ExportedHandler<Env>;
