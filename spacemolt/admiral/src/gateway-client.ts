/**
 * Client for the SpaceMolt gateway Worker (spacemolt/gateway, POST /v1/command).
 * The gateway owns the game session, credentials and command policy; this side only
 * forwards commands and never sends allow_irreversible.
 */

export interface GatewayConfig {
  endpoint: string;
  token: string;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Travel and jump answer only after arrival; fetch itself stops waiting for headers at 300 s.
const TRIP_ACTIONS = new Set(["travel", "jump"]);
const TRIP_TIMEOUT_MS = 300_000;
const TIMEOUT_MS = 30_000;
export const timeoutFor = (action: string) => (TRIP_ACTIONS.has(action) ? TRIP_TIMEOUT_MS : TIMEOUT_MS);
const SAFE_CODE = /^[a-z0-9_.:-]{1,80}$/i;
const SESSION_KEYS = new Set(["session", "session_id", "sessionId"]);

/** null when the gateway is not configured; throws on a half or unsafe configuration. */
export function readGatewayConfig(env: Record<string, string | undefined>): GatewayConfig | null {
  const rawUrl = env.ADMIRAL_GATEWAY_URL?.trim() ?? "";
  const token = env.ADMIRAL_GATEWAY_TOKEN?.trim() ?? "";
  if (!rawUrl && !token) return null;
  if (!rawUrl || !token) {
    throw new Error("Set both ADMIRAL_GATEWAY_URL and ADMIRAL_GATEWAY_TOKEN, or neither.");
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("ADMIRAL_GATEWAY_URL is not a valid URL.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
    throw new Error("ADMIRAL_GATEWAY_URL must use https (http is accepted on loopback only).");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("ADMIRAL_GATEWAY_URL must not carry credentials, a query or a fragment.");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return { endpoint: new URL("v1/command", url).href, token };
}

// The game echoes the session in several shapes; its id is a bearer token for the pilot's session.
function withoutSession(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSession);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SESSION_KEYS.has(key))
      .map(([key, entry]) => [key, withoutSession(entry)]),
  );
}

function code(value: unknown): string {
  return typeof value === "string" && SAFE_CODE.test(value) ? value : "";
}

export async function callGateway(
  config: GatewayConfig,
  tool: string,
  action: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const command = `${tool}/${action}`;
  let response: Response;
  let text: string;
  try {
    // The endpoint is the operator's validated setting, not request input.
    response = await fetch(config.endpoint, { // nosemgrep
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify({ tool, action, payload: args }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutFor(action)),
    });
    text = await response.text();
  } catch {
    throw new Error(`Gateway did not answer ${command}; the outcome is unknown, read the state before retrying.`);
  }

  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    // Non-JSON answers are reported by status only.
  }

  if (!response.ok) {
    const reason = [code(body?.error), code(body?.code)].filter(Boolean).join(": ") || `HTTP ${response.status}`;
    const hint =
      response.status === 401 ? " Check ADMIRAL_GATEWAY_TOKEN." :
      response.status === 409 ? " Admiral never sends allow_irreversible." :
      code(body?.code) === "read_repeat_limited" ? " Retry in about 10 s." : "";
    throw new Error(`Gateway refused ${command} (${response.status} ${reason}).${hint}`);
  }
  if (!body) throw new Error(`Gateway returned an unreadable answer to ${command}.`);
  // A top-level id is the session id in some answers; command data lives deeper.
  const { id: _id, ...rest } = body;
  return withoutSession(rest) as Record<string, unknown>;
}
