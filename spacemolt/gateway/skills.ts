import {entries, files} from "./.cache/skills.js";
import type {SkillEntry, SkillFile} from "./.cache/skills.js";
import type {JsonValue} from "./contracts.ts";

// SEP-2640: https://modelcontextprotocol.io/extensions/skills/overview
export const SKILL_CAPABILITIES = {resources:{}, extensions:{"io.modelcontextprotocol/skills":{}}};
export const SKILL_INSTRUCTIONS = "For Gremlin-5 gameplay, load the gremlin skill. If the host cannot load MCP skills, call gremlin_skill with uri=skill://gremlin/SKILL.md. The gateway handles authentication; use its own gameplay tools.";
export const cached = {resultType:"complete", ttlMs:300000, cacheScope:"private"};
// Lookup keys arrive untrusted, so the maps key on unknown; a miss reads as undefined either way.
const byUri = new Map<unknown, SkillFile>(files.map((file): [unknown, SkillFile] => [file.uri, file]));
const bySkill = new Map<unknown, SkillEntry>(entries.map((skill): [unknown, SkillEntry] => [skill.uri, skill]));
const resourceList = files.map(({uri,mimeType}) => ({uri, name:uri.slice("skill://".length), mimeType}));

export const SKILL_TOOL = {
  name:"gremlin_skill",
  description:"Read Gremlin-5 operating instructions or supporting SpaceMolt skill files when native MCP skills are unavailable. Omit uri to list skills; use skill://gremlin/SKILL.md for the gateway playbook.",
  annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false},
  inputSchema:{type:"object",properties:{uri:{type:"string"}},additionalProperties:false},
};

export function skillTool(args: JsonValue = {}) {
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(key => key !== "uri") || (Object.hasOwn(args,"uri") && typeof args.uri !== "string")) {
    return {error:"invalid_skill_arguments"};
  }
  if (args.uri === undefined) return {skills:entries.map(({uri,frontmatter}) => ({uri,name:frontmatter.name,description:frontmatter.description}))};
  const file = byUri.get(args.uri);
  return file ?? {error:"unknown_skill_resource"};
}

export function skillRpc(method: string, params: JsonValue = {}, modern = true) {
  const metadata = modern ? cached : {};
  const invalid = {error:{code:-32602, message:"Invalid skill or resource parameters"}};
  if (!["skills/list","skills/get","resources/list","resources/read","resources/templates/list"].includes(method)) return null;
  if (!params || typeof params !== "object" || Array.isArray(params)) return invalid;
  if (method === "skills/list" || method === "resources/list" || method === "resources/templates/list") {
    if (params?.cursor !== undefined) return invalid;
    if (method === "skills/list") return {result:{...metadata, skills:entries}};
    if (method === "resources/list") return {result:{...metadata, resources:resourceList}};
    return {result:{...metadata, resourceTemplates:[]}};
  }
  if (method === "skills/get") {
    const skill = bySkill.get(params?.uri);
    return skill ? {result:{...metadata, skill}} : invalid;
  }
  if (method === "resources/read") {
    const file = byUri.get(params?.uri);
    return file ? {result:{...metadata, contents:[file]}} : invalid;
  }
  return null;
}
