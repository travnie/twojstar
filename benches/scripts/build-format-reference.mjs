import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";

const { guide } = await import(pathToFileURL(resolve("format-reference.mjs")));
const { app, origin, path, title, description, action, entries, socialImage } = guide;
const indexUrl = origin + path;
const escape = (value) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const json = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");
const formatUrl = (id) => indexUrl + id + "/";
const heading = ({ name }) => escape(name);

function page({ url, name, summary, schema, content, parent = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escape(name)} | ${app}</title>
<meta name="description" content="${escape(summary)}">
<link rel="canonical" href="${url}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${app}">
<meta property="og:title" content="${escape(name)} | ${app}">
<meta property="og:description" content="${escape(summary)}">
<meta property="og:url" content="${url}">
${socialImage ? `<meta property="og:image" content="${origin + socialImage}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${origin + socialImage}">` : ""}
<script type="application/ld+json">${json({
  "@context": "https://schema.org", name, description: summary, url, inLanguage: "en",
  isPartOf: { "@type": "WebSite", name: app, url: origin + "/" },
  creator: { "@type": "Person", "@id": "https://bartek.lol/#creator", name: "Bartek", url: "https://bartek.lol/about/" },
  ...schema,
})}</script>
<style>
  body{margin:0;padding:clamp(1rem,5vw,3.5rem);font:1rem/1.6 system-ui,sans-serif;color:CanvasText;background:Canvas}
  main,nav{max-width:65ch;margin:auto}
  nav{display:flex;flex-wrap:wrap;gap:.35rem .6rem;margin-bottom:1.5rem;font-size:.9rem}
  h1,h2{line-height:1.2}
  h1{font-size:clamp(1.8rem,6vw,2.7rem);margin:.6rem 0 1rem}
  h2{font-size:1.15rem;margin:1.6rem 0 .4rem}
  a{color:LinkText;text-underline-offset:.15em}
  li{margin:.35em 0}
  .action{display:inline-block;padding:.45em .8em;border:1px solid currentColor;border-radius:.25rem;font-weight:650}
  pre{overflow:auto;padding:.75rem;border:1px solid GrayText;border-radius:.25rem}
</style>
</head>
<body>
<nav aria-label="Breadcrumb"><a href="/">${app}</a>${parent}</nav>
<main>
<h1>${escape(name)}</h1>
<p>${escape(summary)}</p>
${content}
</main>
</body>
</html>
`;
}

const formats = Object.entries(entries);
for (const [id, entry] of formats) {
  if (!/^[a-z0-9-]+$/.test(id) || new URL(entry.source).protocol !== "https:") {
    throw new Error(`Invalid reference entry: ${id}`);
  }
}

const dir = "public" + path;
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
await writeFile(dir + "index.html", page({
  url: indexUrl, name: title, summary: description,
  schema: { "@type": "CollectionPage" },
  content: "<ul>\n" + formats.map(([id, entry]) =>
    `<li><a href="${path}${id}/">${heading(entry)}</a></li>`).join("\n") + "\n</ul>",
}));

await Promise.all(formats.map(async ([id, entry]) => {
  const { name, summary, use, source, sample } = entry;
  const url = formatUrl(id);
  await mkdir(dir + id);
  await writeFile(`${dir}${id}/index.html`, page({
    url, name, summary,
    schema: {
      "@type": "WebPage",
      mainEntity: { "@type": "DefinedTerm", name, description: summary },
      citation: { "@type": "CreativeWork", url: source },
    },
    parent: ` / <a href="${path}">${title}</a>`,
    content: `<h2>Using ${heading(entry)} in ${app}</h2>
<p>${escape(use)}</p>
<p><a class="action" href="/#format=${id}">${escape(action(entry))}</a></p>
${sample ? `<h2>Example</h2><pre><code>${escape(sample)}</code></pre>` : ""}
<p><a href="${escape(source)}">${heading(entry)} reference</a></p>`,
  }));
}));

const clientPath = fileURLToPath(new URL("../shared/format-reference.js", import.meta.url));
const client = await readFile(clientPath, "utf8");
const clientEntries = Object.fromEntries(formats.map(([id, { name, summary, source, mode, sample, eol }]) => [
  id, { name, summary, source, mode, sample, eol, url: formatUrl(id) },
]));
await writeFile("public/format-reference.js", `(${client.trim()})(${json(clientEntries)});\n`);

const urls = [origin + "/", indexUrl, ...formats.map(([id]) => formatUrl(id))];
await writeFile("public/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${url}</loc></url>`).join("\n")}
</urlset>
`);
