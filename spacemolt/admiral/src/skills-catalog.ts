import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SkillsExtension,
  type SkillCatalog,
  type SkillFileEntry,
  type SkillFiles,
} from "@modelcontextprotocol/server/ext/skills";
import { nodeSkillFiles } from "@modelcontextprotocol/server/ext/skills/node";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIRAL_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ADMIRAL_ROOT, "..", "..");

export const PLUGIN_SKILLS_DIR = path.join(REPO_ROOT, "plugins", "spacemolt", "skills");
export const ADMIRAL_SKILLS_DIR = path.join(ADMIRAL_ROOT, "skills");

function createCombinedSkillFiles(): SkillFiles {
  const roots: Record<string, SkillFiles> = {
    spacemolt: nodeSkillFiles(PLUGIN_SKILLS_DIR),
    admiral: nodeSkillFiles(ADMIRAL_SKILLS_DIR),
  };

  return {
    async list(dir: string): Promise<SkillFileEntry[]> {
      const normalized = dir.replace(/^\/+|\/+$/g, "");
      if (!normalized) {
        return [
          { name: "spacemolt", kind: "directory" },
          { name: "admiral", kind: "directory" },
        ];
      }
      const [top] = normalized.split("/");
      const adapter = roots[top];
      if (!adapter) {
        return [];
      }
      return adapter.list(normalized);
    },

    async read(filePath: string): Promise<Uint8Array> {
      const normalized = filePath.replace(/^\/+/, "");
      const [top] = normalized.split("/");
      const adapter = roots[top];
      if (!adapter) {
        throw new Error(`Unknown skill root: ${filePath}`);
      }
      return adapter.read(normalized);
    },
  };
}

export interface SkillInspectorEntry {
  uri: string;
  name: string;
  description: string;
  source: string;
  files: Array<{
    uri: string;
    path: string;
    size: number;
    digest: string;
  }>;
}

let cachedCatalog: SkillCatalog | null = null;
const combinedFiles = createCombinedSkillFiles();

export async function getSkillCatalog(): Promise<SkillCatalog> {
  if (!cachedCatalog) {
    cachedCatalog = await SkillsExtension.load(combinedFiles, {
      cacheHint: { ttlMs: 60_000, cacheScope: "public" },
      onWarning: (warning) => {
        console.warn(`[skills] ${warning.path}: ${warning.message}`);
      },
    });
  }
  return cachedCatalog;
}

export async function inspectSkillsCatalog(): Promise<SkillInspectorEntry[]> {
  const catalog = await getSkillCatalog();
  return catalog.entries.map((entry) => {
    const rawResources = entry.resources as unknown;
    const resourceList = Array.isArray(rawResources)
      ? rawResources
      : rawResources && typeof rawResources === "object" && "files" in rawResources && Array.isArray((rawResources as { files?: unknown }).files)
        ? ((rawResources as { files: unknown[] }).files)
        : [];
    const basePrefix = entry.uri.replace(/SKILL\.md$/, "");
    const files = resourceList.map((raw) => {
      const file = raw as { uri: string; size: number; digest: string };
      return {
        uri: file.uri,
        path: file.uri.replace(basePrefix, ""),
        size: file.size,
        digest: file.digest,
      };
    });
    return {
      uri: entry.uri,
      name: entry.frontmatter.name,
      description: entry.frontmatter.description,
      source: entry.frontmatter.name === "spacemolt" ? "plugins/spacemolt/skills/spacemolt" : "spacemolt/admiral/skills/admiral",
      files,
    };
  });
}

export async function readSkillFileText(skillName: string, relativePath: string): Promise<string | null> {
  if (!/^[a-z0-9-]+$/.test(skillName)) return null;
  const cleaned = relativePath.replace(/^\/+/, "");
  if (cleaned.includes("..") || cleaned.includes("\\")) return null;
  try {
    const bytes = await combinedFiles.read(`${skillName}/${cleaned}`);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}
