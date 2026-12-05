import {createHash, randomUUID} from "node:crypto";
import {closeSync, constants, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from "node:fs";
import {basename, extname, join, relative, sep} from "node:path";
import {fileURLToPath} from "node:url";
import {load, JSON_SCHEMA} from "js-yaml";

const here = fileURLToPath(new URL(".", import.meta.url));
const roots = [
  join(here, "skills/gremlin"),
  join(here, "../../plugins/spacemolt/skills/spacemolt"),
];
const mime = {
  ".md":"text/markdown", ".txt":"text/plain", ".yaml":"application/yaml",
  ".yml":"application/yaml", ".json":"application/json", ".svg":"image/svg+xml",
};
function walk(dir) {
  return readdirSync(dir, {withFileTypes:true}).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    .flatMap(entry => {
      const path = join(dir, entry.name);
      if (entry.name.startsWith(".env") || /^(?:credentials?|secrets?|id_rsa|id_ed25519)(?:\.|$)/i.test(entry.name) || /\.(?:pyc|pem|key|p12|pfx|crt|cer)$/i.test(entry.name)) {
        throw new Error(`Secret/transient-shaped skill entry: ${path}`);
      }
      if (entry.isDirectory()) return walk(path);
      if (!entry.isFile()) throw new Error(`Non-regular skill entry: ${path}`);
      return [path];
    });
}

const entries = [], files = [];
for (const root of roots) {
  const name = basename(root);
  const uri = `skill://${name}/SKILL.md`;
  let frontmatter = null;
  const resources = [];
  let size = 0;
  for (const path of walk(root)) {
    if (resources.length >= 512) throw new Error(`Skill exceeds file count: ${root}`);
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let bytes;
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || size + info.size > 16 * 1024 * 1024) throw new Error(`Skill exceeds size limits or is non-regular: ${root}`);
      bytes = readFileSync(fd);
    } finally { closeSync(fd); }
    if (size + bytes.length > 16 * 1024 * 1024) throw new Error(`Skill exceeds size limits: ${root}`);
    const fileUri = `skill://${name}/${relative(root, path).split(sep).map(encodeURIComponent).join("/")}`;
    const mimeType = mime[extname(path).toLowerCase()] ?? "application/octet-stream";
    const text = bytes.toString("utf8");
    const isText = mimeType !== "application/octet-stream" && Buffer.from(text, "utf8").equals(bytes);
    if (fileUri === uri) {
      const yaml = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
      if (!isText || !yaml) throw new Error(`Missing skill frontmatter: ${root}`);
      frontmatter = load(yaml, {schema:JSON_SCHEMA});
      if (frontmatter?.name !== name || typeof frontmatter.description !== "string" || !frontmatter.description.trim()) throw new Error(`Invalid skill identity: ${root}`);
    }
    resources.push({uri:fileUri, digest:`sha256:${createHash("sha256").update(bytes).digest("hex")}`, size:bytes.length});
    files.push({uri:fileUri, mimeType, ...(isText ? {text} : {blob:bytes.toString("base64")})});
    size += bytes.length;
  }
  if (!frontmatter) throw new Error(`Missing skill frontmatter: ${root}`);
  entries.push({uri, frontmatter, resources});
}

const output = join(here, ".cache");
mkdirSync(output, {recursive:true});
const temp = join(output, `skills-${randomUUID()}.tmp`);
try {
  writeFileSync(temp, `export const entries = ${JSON.stringify(entries)};\nexport const files = ${JSON.stringify(files)};\n`, {flag:"wx"});
  renameSync(temp, join(output, "skills.js"));
} finally { rmSync(temp,{force:true}); }
