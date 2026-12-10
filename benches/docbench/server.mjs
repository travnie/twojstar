import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import workerModule from "./src/index.ts";

const worker = workerModule?.fetch ? workerModule : workerModule?.default;
const rootDir = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(rootDir, "public");
const port = Number(process.env.PORT || 3000);
const host = "0.0.0.0";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

function contentTypeFor(filePath) {
  return MIME_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream";
}

async function resolveAsset(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const relative = decoded.replace(/^\/+/, "");
  const candidate = resolve(publicDir, relative);
  if (candidate !== publicDir && !candidate.startsWith(publicDir + sep)) {
    return null;
  }

  const tryFiles = [];
  if (decoded === "/" || decoded.endsWith("/")) {
    tryFiles.push(join(candidate, "index.html"));
  } else {
    tryFiles.push(candidate, join(candidate, "index.html"));
  }

  for (const filePath of tryFiles) {
    try {
      const info = await stat(filePath);
      if (info.isFile()) {
        const body = await readFile(filePath);
        return { body, filePath };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

const env = {
  ASSETS: {
    async fetch(request) {
      const url = new URL(request.url);
      const asset = await resolveAsset(url.pathname);
      if (!asset) {
        return new Response("Not Found", {
          status: 404,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      const headers = new Headers({
        "content-type": contentTypeFor(asset.filePath),
        "content-length": String(asset.body.byteLength),
      });
      return new Response(request.method === "HEAD" ? null : asset.body, {
        status: 200,
        headers,
      });
    },
  },
};

function sanitizePreviewHeaders(headers) {
  const out = new Headers(headers);
  // Allow rendering inside the AI Studio preview iframe.
  out.delete("x-frame-options");
  const csp = out.get("content-security-policy");
  if (csp) {
    const cleaned = csp
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part && !part.toLowerCase().startsWith("frame-ancestors"))
      .join("; ");
    out.set("content-security-policy", cleaned);
  }
  return out;
}

const server = createServer(async (req, res) => {
  try {
    const reqHost = req.headers.host || `localhost:${port}`;
    const protocol = req.headers["x-forwarded-proto"] || "http";
    const url = new URL(req.url || "/", `${protocol}://${reqHost}`);

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) headers.append(key, item);
      } else if (typeof value === "string") {
        headers.set(key, value);
      }
    }

    const webRequest = new Request(url, {
      method: req.method || "GET",
      headers,
    });

    const response = await worker.fetch(webRequest, env);
    const outHeaders = sanitizePreviewHeaders(response.headers);

    res.statusCode = response.status;
    outHeaders.forEach((value, key) => {
      res.setHeader(key, value);
    });

    if (req.method === "HEAD" || !response.body) {
      res.end();
      return;
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    res.end(buffer);
  } catch (error) {
    console.error("Request error:", error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "text/plain; charset=utf-8");
    }
    res.end("Internal Server Error");
  }
});

server.listen(port, host, () => {
  console.log(`Doc Bench listening on http://${host}:${port}`);
});
