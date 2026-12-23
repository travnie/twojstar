import {mcpTools} from "./contracts.ts";
import type {JsonValue} from "./contracts.ts";
import {files} from "./.cache/skills.js";

const origin = "https://spacemolt.bartek.lol";
const endpoint = origin + "/mcp";
const guide = "https://github.com/travnie/twojstar/tree/main/spacemolt/gateway";
const icon = files.find(file => file.uri === "skill://spacemolt/assets/icon.svg")?.text;

export const MCP_IDENTITY = {
  name:"gremlin-spacemolt-gateway", title:"Gremlin-5 · SpaceMolt",
  description:"Gremlin-5 game state and commands. Bearer required. Actions can change game state.",
  websiteUrl:guide,
  ...(icon ? {icons:[{src:origin + "/icon.svg", mimeType:"image/svg+xml", sizes:["any"]}]} : {}),
};

interface OperationPost {
  operationId: string;
  summary: string;
  security: JsonValue;
  "x-openai-isConsequential"?: boolean;
  requestBody?: JsonValue;
  parameters?: JsonValue;
  responses: Record<string, JsonValue>;
}

const json = (schema: JsonValue) => ({"application/json":{schema}});
const operation = (operationId: string, summary: string, request?: JsonValue | null, consequential = false): {post: OperationPost} => ({
  post:{
    operationId, summary, security:[{bearerAuth:[]}],
    ...(consequential ? {"x-openai-isConsequential":true} : {}),
    ...(request ? {requestBody:{required:true, content:json(request)}} : {}),
    responses:{
      200:{description:"Gateway response", content:json({})},
      400:{description:"Invalid request"}, 401:{description:"Bearer token required"},
      ...(operationId === "sendGameCommand" ? {
        403:{description:"Action forbidden by gateway policy"},
        409:{description:"Action needs explicit approval, exceeds the purchase limit or lacks a cost estimate"},
      } : {}),
      ...(operationId === "callGatewayMcp" ? {404:{description:"Unknown MCP method"}} : {422:{description:"Game rejection"}}),
      502:{description:"Upstream unavailable"}, 503:{description:"Bridge unavailable"},
    },
  },
});

function openapi(version: string) {
  // mcpTools() hardcodes spacemolt_command, so the find cannot miss.
  const command = mcpTools().find(tool => tool.name === "spacemolt_command")!;
  const message = {
    type:"object", required:["jsonrpc","method"], properties:{
      jsonrpc:{const:"2.0"}, method:{type:"string"}, params:{type:"object"}, id:{type:["string","integer"]},
    },
  };
  const rpc = operation("callGatewayMcp", "Send an MCP request or legacy JSON-RPC batch", {
    oneOf:[message,{type:"array",minItems:1,items:message,description:"Legacy protocol only"}],
  }, true);
  rpc.post.parameters = ["Mcp-Protocol-Version","Mcp-Method","Mcp-Name"].map(name => ({name,in:"header",schema:{type:"string"}}));
  rpc.post.responses[202] = {description:"Notification accepted"};
  return {
    openapi:"3.1.0", info:{title:MCP_IDENTITY.title,description:MCP_IDENTITY.description,version},
    externalDocs:{url:guide}, servers:[{url:origin}],
    components:{securitySchemes:{bearerAuth:{type:"http",scheme:"bearer"}}},
    paths:{
      "/health":{get:{operationId:"gatewayHealth",summary:"Check gateway readiness",responses:{
        200:{description:"Ready"},503:{description:"Unavailable"},
      }}},
      "/mcp":rpc,
      "/v1/state":operation("getGatewayState","Read current game state"),
      "/v1/ensure-docked":operation("ensureDocked","Attempt to dock in the current system",null,true),
      "/v1/command":operation("sendGameCommand","Send an authenticated game command",command.inputSchema,true),
    },
  };
}

export function discoveryDocuments(version: string, supportedProtocolVersions: string[]) {
  const card = {
    ...MCP_IDENTITY, version, name:"lol.bartek/gremlin-spacemolt-gateway",
    $schema:"https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    repository:{source:"github",url:"https://github.com/travnie/twojstar",subfolder:"spacemolt/gateway"},
    remotes:[{type:"streamable-http",url:endpoint,supportedProtocolVersions,
      headers:[{name:"Authorization",description:"Bearer token for the gateway",isRequired:true,isSecret:true}]}],
  };
  const catalog = {
    specVersion:"0.9",host:{identifier:"spacemolt.bartek.lol",displayName:card.title,documentationUrl:guide},
    entries:[{identifier:"urn:air:bartek.lol:mcp:spacemolt",displayName:card.title,
      type:"application/mcp-server-card+json",url:endpoint + "/server-card"}],
  };
  const links = {linkset:[{
    anchor:origin + "/v1/state", "service-desc":[{href:origin + "/openapi.json",type:"application/json"}],
    "service-doc":[{href:guide,type:"text/html"}],status:[{href:origin + "/health",type:"application/json"}],
  }]};
  const docs = new Map<string, [string, unknown]>([
    ["/icon.svg",["image/svg+xml",icon]],
    ["/mcp/server-card",["application/mcp-server-card+json",card]],
    ["/.well-known/mcp/server-card.json",["application/mcp-server-card+json",card]],
    ["/.well-known/ai-catalog.json",["application/ai-catalog+json",catalog]],
    ["/.well-known/api-catalog",['application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',links]],
    ["/openapi.json",["application/json",openapi(version)]],
    ["/robots.txt",["text/plain","User-agent: *\nAllow: /.well-known/\nAllow: /openapi.json\nAllow: /mcp/server-card\nAllow: /icon.svg\nAllow: /llms.txt\nDisallow: /\n"]],
    ["/llms.txt",["text/plain","# " + card.title + "\n\n" + card.description + "\n\n- [MCP card](" + endpoint + "/server-card)\n- [OpenAPI](" + origin + "/openapi.json)\n"]],
  ]);
  return (path: string, method: string): Response | null => {
    const doc = docs.get(path);
    if (!doc || !["GET","HEAD"].includes(method)) return null;
    const [type,data] = doc;
    if (data === undefined || data === "") return new Response(null,{status:404});
    return new Response(method === "HEAD" ? null : typeof data === "string" ? data : JSON.stringify(data), {headers:{
      "content-type":type + "; charset=utf-8","cache-control":"public, max-age=300","access-control-allow-origin":"*",
      "x-content-type-options":"nosniff","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; sandbox",
      link:'</.well-known/api-catalog>; rel="api-catalog"',
    }});
  };
}
