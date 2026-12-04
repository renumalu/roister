// Neon access through the Lovable connector gateway. Server-only.
const GATEWAY_URL = "https://connector-gateway.lovable.dev/neon";

function gatewayHeaders(): Record<string, string> {
  const LOVABLE_API_KEY = process.env["LOVABLE_API_KEY"];
  const NEON_API_KEY = process.env["NEON_API_KEY"];
  if (!LOVABLE_API_KEY || !NEON_API_KEY) throw new Error("Missing LOVABLE_API_KEY or NEON_API_KEY");
  return {
    Authorization: `Bearer ${LOVABLE_API_KEY}`,
    "X-Connection-Api-Key": NEON_API_KEY,
    "Content-Type": "application/json",
  };
}

export type Statement = { query: string; params?: unknown[] };
export type Row = Record<string, unknown>;
export type NeonResult = { rows: Row[]; rowCount: number | null; command: string };
export type NeonBatchResult = { results: NeonResult[] };
type NeonResponse = { status: number; retryAfter: string | null; text: string; json: any; elapsedMs: number };
type NeonErrorKind = "stale_connection" | "endpoint_blocked" | "maybe_committed" | "too_large" | "rate_limited" | "unavailable" | "input" | "statement" | "rejected";
export type NeonError = Error & { status: number; code?: string; body: string; kind: NeonErrorKind };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toBody = (q: string | Statement[], params: unknown[]) => (typeof q === "string" ? { query: q, params } : { queries: q });

async function neonFetch(body: unknown, headers: Record<string, string>, signal?: AbortSignal): Promise<NeonResponse> {
  const base = gatewayHeaders();
  const started = Date.now();
  try {
    const res = await fetch(`${GATEWAY_URL}/sql`, { method: "POST", headers: { ...base, ...headers }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = {}; }
    return { status: res.status, retryAfter: res.headers.get("Retry-After"), text, json, elapsedMs: Date.now() - started };
  } catch (err: any) {
    return { status: 0, retryAfter: null, text: "", json: { message: String(err?.name ?? err) }, elapsedMs: Date.now() - started };
  }
}

const isStale = (json: any) =>
  json?.code === "28P01" || json?.code === "28000" ||
  /^(password authentication failed|Control plane request failed: endpoint cannot be found)/.test(json?.message ?? "");
const isEndpointBlocked = (json: any) =>
  /^(The endpoint has been disabled|Control plane request failed: endpoint is)/.test(json?.message ?? "");

function neonFailure(r: NeonResponse, write: boolean): NeonError {
  const { status, json, elapsedMs } = r;
  let kind: NeonErrorKind;
  if (isStale(json)) kind = "stale_connection";
  else if (isEndpointBlocked(json)) kind = "endpoint_blocked";
  else if (status === 413 || status === 507) kind = "too_large";
  else if (status === 429) kind = "rate_limited";
  else if (status === 0 || status === 502) {
    const slow = /^(TimeoutError|AbortError)/.test(json?.message ?? "") || elapsedMs >= 25_000;
    kind = write ? "maybe_committed" : slow ? "statement" : "unavailable";
  } else if (json?.code === "42P01") kind = "statement";
  else if (/^2[23]/.test(json?.code ?? "")) kind = "input";
  else if (/^Control plane request failed/.test(json?.message ?? "")) kind = "unavailable";
  else if (status === 400) kind = "statement";
  else if (status >= 500) kind = "unavailable";
  else kind = "rejected";
  const code = json?.code || json?.type;
  return Object.assign(new Error(`Neon ${status}${code ? ` ${code}` : ""}: ${json?.message ?? r.text.slice(0, 300)} [${kind}]`), { status, code, body: r.text, kind });
}

export function neonUserError(err: unknown): { status: number; message: string } {
  switch ((err as Partial<NeonError>)?.kind) {
    case "stale_connection": return { status: 503, message: "The database connection configured for this app no longer works. The app owner has to replace it in Lovable connector settings." };
    case "endpoint_blocked": return { status: 503, message: "The database behind this app is not available right now. The app owner should check its endpoint and plan in Neon." };
    case "maybe_committed": return { status: 503, message: "The change may have been saved. Refresh to check before trying again." };
    case "too_large": return { status: 413, message: "This request or its result is too large for one call." };
    case "rate_limited": return { status: 429, message: "The database is busy. Try again in a moment." };
    case "unavailable": return { status: 503, message: "The database is temporarily unavailable. Try again in a moment." };
    case "input": return { status: 400, message: "The database rejected these values." };
    default: return { status: 500, message: "The database request could not be completed." };
  }
}

export async function neonQuery<T = NeonResult>(query: string | Statement[], params: unknown[] = [], headers: Record<string, string> = {}): Promise<T> {
  const deadline = Date.now() + 30_000;
  const left = () => Math.max(0, deadline - Date.now());
  let retried429 = false;
  for (let attempt = 1; ; attempt++) {
    const r = await neonFetch(toBody(query, params), headers, AbortSignal.timeout(Math.max(1, left())));
    if (r.status >= 200 && r.status < 300) return r.json as T;
    if (isStale(r.json) || isEndpointBlocked(r.json)) throw neonFailure(r, false);
    if (r.status === 429 && !retried429) {
      retried429 = true;
      const seconds = Math.min(Math.max(Number(r.retryAfter) || 1, 1), 15);
      await sleep(Math.min(seconds * 1000, left()));
      continue;
    }
    const backoff = 500 * 2 ** (attempt - 1);
    if ((r.status === 500 || r.status === 503) && attempt < 3 && backoff < left()) { await sleep(backoff); continue; }
    throw neonFailure(r, false);
  }
}

export async function neonExecute<T = NeonResult>(query: string | Statement[], params: unknown[] = [], headers: Record<string, string> = {}): Promise<T> {
  const r = await neonFetch(toBody(query, params), headers);
  if (r.status >= 200 && r.status < 300) return r.json as T;
  throw neonFailure(r, true);
}

/** Runs a DB call and converts failures into a user-safe Error. */
export async function safe<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (err) {
    if ((err as Partial<NeonError>)?.kind) { console.error(err); throw new Error(neonUserError(err).message); }
    throw err;
  }
}
