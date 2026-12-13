/* A small Graph API client over fetch (Meta Graph API v27.0, checked 2026-12-13). Every call carries the token and its
   `appsecret_proof` (HMAC-SHA256 of the token with the app secret), so a stolen token alone is not enough to call as
   ContentBee. Tokens are never logged or put in an error message. `fetch` is injected: tests replay recorded
   responses through it. */
import { createHmac } from "node:crypto";

export const GRAPH_VERSION = "v27.0";

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export type GraphConfig = {
  appId: string;
  appSecret: string;
  version?: string;
  fetch?: Fetch;
  /** Graph and upload hosts (tests may point them elsewhere). */
  graphBase?: string;
  uploadBase?: string;
  dialogBase?: string;
};

/** A Graph error as Meta sends it (`error.{message,type,code,error_subcode,error_user_msg}`), plus what the usage
 *  headers say about waiting. */
export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | null,
    readonly subcode: number | null,
    readonly userMessage: string | null,
    message: string,
    /** From X-Business-Use-Case-Usage `estimated_time_to_regain_access` (minutes) when the platform set it. */
    readonly retryAfterMs: number | null,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

type Params = Record<string, string | number | boolean | undefined | null>;

/** The longest wait any usage header asks for (X-Business-Use-Case-Usage, minutes), or null. */
export function waitFromHeaders(h: { get(name: string): string | null }): number | null {
  const raw = h.get("x-business-use-case-usage");
  if (!raw) return null;
  try {
    const usage = JSON.parse(raw) as Record<string, { estimated_time_to_regain_access?: number }[]>;
    let minutes = 0;
    for (const list of Object.values(usage)) for (const u of list ?? []) minutes = Math.max(minutes, Number(u.estimated_time_to_regain_access) || 0);
    return minutes > 0 ? minutes * 60_000 : null;
  } catch {
    return null;
  }
}

export function createGraph(cfg: GraphConfig) {
  const version = cfg.version ?? GRAPH_VERSION;
  const graphBase = cfg.graphBase ?? "https://graph.facebook.com";
  const uploadBase = cfg.uploadBase ?? "https://rupload.facebook.com";
  const dialogBase = cfg.dialogBase ?? "https://www.facebook.com";
  const doFetch: Fetch = cfg.fetch ?? ((url, init) => fetch(url, init) as unknown as ReturnType<Fetch>);
  const proof = (token: string) => createHmac("sha256", cfg.appSecret).update(token).digest("hex");

  const encode = (p: Params) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null) q.set(k, String(v));
    return q;
  };

  async function call<T>(method: "GET" | "POST" | "DELETE", url: string, params: Params, token: string | null, headers: Record<string, string> = {}): Promise<T> {
    const auth: Params = token ? { access_token: token, appsecret_proof: proof(token) } : {};
    const all = encode({ ...params, ...auth });
    const res =
      method === "GET" || method === "DELETE"
        ? await doFetch(`${url}?${all}`, { method, headers })
        : await doFetch(url, { method, headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: all.toString() });
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    const err = (body as { error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } } | null)?.error;
    if (!res.ok || err) {
      throw new GraphError(res.status, err?.code ?? null, err?.error_subcode ?? null, err?.error_user_msg ?? null, err?.message ?? `Graph API answered ${res.status}`, waitFromHeaders(res.headers));
    }
    return body as T;
  }

  const path = (p: string) => `${graphBase}/${version}/${p.replace(/^\//, "")}`;
  return {
    version,
    appId: cfg.appId,
    /** The app's own token (`app-id|app-secret`) for debug_token. Server only. */
    appToken: () => `${cfg.appId}|${cfg.appSecret}`,
    dialogUrl: (params: Params) => `${dialogBase}/${version}/dialog/oauth?${encode(params)}`,
    get: <T>(p: string, params: Params, token: string | null) => call<T>("GET", path(p), params, token),
    post: <T>(p: string, params: Params, token: string | null) => call<T>("POST", path(p), params, token),
    del: <T>(p: string, params: Params, token: string | null) => call<T>("DELETE", path(p), params, token),
    /** The token exchange: the app secret goes in the request, so no appsecret_proof (there is no token yet). */
    exchange: <T>(params: Params) => call<T>("GET", path("oauth/access_token"), { client_id: cfg.appId, client_secret: cfg.appSecret, ...params }, null),
    /** A hosted-file upload to Meta's upload host (Reels, Page video stories): Meta pulls `file_url` itself. */
    uploadFromUrl: <T>(videoId: string, fileUrl: string, token: string) =>
      call<T>("POST", `${uploadBase}/video-upload/${version}/${videoId}`, {}, null, { authorization: `OAuth ${token}`, file_url: fileUrl }),
  };
}

export type Graph = ReturnType<typeof createGraph>;
