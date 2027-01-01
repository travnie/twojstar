import { favicon16Response } from "./favicon-16.ts";
import { faviconResponse } from "./favicons.ts";
import { benchDiscoveryResponse, agentDiscoveryLink } from "../../shared/agent-discovery.ts";

const SITE_URL = "https://codebench.bartek.lol/";
const TITLE = "Code Bench — QR Code Generator, Barcode Maker & Scanner";
const DESCRIPTION =
  "Free browser-based QR code generator, barcode maker and scanner. Create styled QR codes, Code 128, EAN, Data Matrix, Aztec and PDF417 locally, without uploads.";

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.nekuda.ai",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self' https:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join("; "),
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(self), microphone=(), geolocation=()",
};

const SCHEMA = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "Code Bench",
  url: SITE_URL,
  creator: { "@id": "https://bartek.lol/#creator" },
  isPartOf: { "@id": "https://bartek.lol/#website" },
  applicationCategory: "UtilitiesApplication",
  operatingSystem: "Any",
  browserRequirements: "Requires a modern browser; camera scanning requires HTTPS.",
  description: DESCRIPTION,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  featureList: [
    "QR code generator",
    "QR and barcode scanner",
    "Barcode generator",
    "Styled and circular QR codes",
    "Structured Wi-Fi, contact and event payloads",
    "PNG, SVG, WebP, JPEG and terminal QR export",
    "Client-side private processing",
  ],
}).replaceAll("<", "\\u003c");

class RemoveElement {
  element(element: Element): void {
    element.remove();
  }
}

class SetText {
  private readonly value: string;

  constructor(value: string) { this.value = value; }

  element(element: Element): void {
    element.setInnerContent(this.value);
  }
}

class InjectHead {
  element(element: Element): void {
    element.append(
      `<meta name="description" content="${DESCRIPTION}">`
      + '<meta name="robots" content="index,follow,max-image-preview:large">'
      + '<meta name="mobile-web-app-capable" content="yes">'
      + '<meta name="apple-mobile-web-app-capable" content="yes">'
      + '<meta name="apple-mobile-web-app-title" content="Code Bench">'
      + `<link rel="canonical" href="${SITE_URL}">`
      + '<link rel="alternate" type="text/markdown" href="/index.md" title="Code Bench Markdown">'
      + '<link rel="alternate" type="text/plain" href="/llms.txt" title="Code Bench llms.txt">'
      + '<link rel="describedby" href="/llms.txt" title="Code Bench llms.txt">'
      + '<link rel="icon" type="image/svg+xml" href="/favicon.svg">'
      + '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">'
      + '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">'
      + '<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png">'
      + '<link rel="icon" href="/favicon.ico" sizes="any">'
      + '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">'
      + '<link rel="mask-icon" href="/favicon.svg" color="#DA2B1F">'
      + '<link rel="manifest" href="/site.webmanifest">'
      + '<meta property="og:type" content="website">'
      + '<meta property="og:locale" content="en_US">'
      + `<meta property="og:title" content="${TITLE}">`
      + `<meta property="og:description" content="${DESCRIPTION}">`
      + `<meta property="og:url" content="${SITE_URL}">`
      + `<meta property="og:image" content="${SITE_URL}og.png">`
      + '<meta property="og:image:width" content="1200">'
      + '<meta property="og:image:height" content="630">'
      + '<meta name="twitter:card" content="summary_large_image">'
      + `<meta name="twitter:title" content="${TITLE}">`
      + `<meta name="twitter:description" content="${DESCRIPTION}">`
      + `<script type="application/ld+json">${SCHEMA}</script>`
      + '<link rel="stylesheet" href="/fonts.css">',
      { html: true },
    );
  }
}

class InjectBody {
  element(element: Element): void {
    element.append(
      '<script src="/hardening.js"></script><script src="/privacy-guard.js"></script><script src="/logo-compat.js"></script><script src="/module-shapes.js"></script><script src="/style-picker.js"></script><script src="/corner-palette.js"></script><script src="/frame-presets.js"></script><script src="/svg-compat.js"></script><script src="/qr-raster.js"></script><script src="/qr-palette.js"></script><script src="/qr-output-plus.js"></script><script src="/qr-self-test.js"></script><script src="/barcode-formats.js"></script><script src="/format-reference.js"></script><script src="/barcode-assist.js"></script><script src="/barcode-options.js"></script><script src="/scanner-compat.js"></script><script src="/scanner-details.js"></script>',
      { html: true },
    );
  }
}

function textResponse(
  body: string,
  contentType: string,
  cacheControl = "public, max-age=3600",
): Response {
  return new Response(body, {
    headers: {
      "content-type": contentType,
      "cache-control": cacheControl,
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const discovery = await benchDiscoveryResponse(request, "codebench");
    if (discovery) {
      for (const [key, value] of Object.entries(SECURITY_HEADERS)) discovery.headers.set(key, value);
      return discovery;
    }
    const url = new URL(request.url);
    if (url.pathname === "/index.html") {
      url.protocol = "https:";
      if (url.pathname === "/index.html") url.pathname = "/";
      return Response.redirect(url.toString(), 301);
    }
    const generatedIcon = favicon16Response(url.pathname) || faviconResponse(url.pathname);
    if (generatedIcon) return generatedIcon;

    if (url.pathname === "/robots.txt") {
      return textResponse(
        `# AI crawlers and user-triggered fetchers explicitly welcome.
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
Sitemap: ${SITE_URL}sitemap.xml
`,
        "text/plain; charset=utf-8",
        "public, max-age=86400",
      );
    }

    const asset = await env.ASSETS.fetch(request);
    const portable = url.pathname === "/portable.html";
    const response = new Response(asset.body, asset);
    const { headers } = response;
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!portable || name !== "content-security-policy") headers.set(name, value);
    }

    if (url.pathname === "/index.md") headers.set("link", `<${SITE_URL}>; rel="canonical"`);
    if (url.pathname.startsWith("/portable")) headers.set("x-robots-tag", "noindex");

    const type = headers.get("content-type") ?? "";
    if (url.pathname === "/" && asset.ok && type.includes("text/html")) {
      headers.set(
        "link",
        '</index.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="alternate"; type="text/plain", </llms.txt>; rel="describedby"' + ', ' + agentDiscoveryLink("codebench"),
      );
    }
    if (url.pathname !== "/" || !asset.ok || !type.includes("text/html")) return response;

    return new HTMLRewriter()
      .on("title", new SetText(TITLE))
      .on('link[href^="https://fonts.googleapis.com"]', new RemoveElement())
      .on('link[href^="https://fonts.gstatic.com"]', new RemoveElement())
      .on('link[rel="icon"]', new RemoveElement())
      .on('link[rel="shortcut icon"]', new RemoveElement())
      .on('link[rel="apple-touch-icon"]', new RemoveElement())
      .on('link[rel="mask-icon"]', new RemoveElement())
      .on('link[rel="manifest"]', new RemoveElement())
      .on("head", new InjectHead())
      .on("body", new InjectBody())
      .transform(response);
  },
} satisfies ExportedHandler<Env>;
