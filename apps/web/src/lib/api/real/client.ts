/* The real HTTP client, built from the shared route contract. Used by the areas that have switched to the real API.
   It sends the session cookie (first-party, same origin) and the active workspace in `X-Workspace`; it never reads or stores a token. */
import { BRAND } from "@contentbee/shared/brand";
import { ApiError, ApiErrorBodySchema, codeForStatus, routeById, type RouteDef } from "@contentbee/shared/contract";

export type CallArgs = {
  /** Values for `:params` in the path. */
  params?: Record<string, string | number>;
  /** Query string for GET and DELETE. */
  query?: Record<string, string | number | boolean | readonly string[] | undefined>;
  /** JSON body for POST, PUT and PATCH. */
  body?: unknown;
  /** Use this workspace instead of the active one (switching checks the new one before it becomes active). */
  workspace?: string;
  /** Extra request headers (`If-Match`, `Idempotency-Key`). */
  headers?: Record<string, string>;
};

export type HttpClientOptions = {
  /** "" for same origin (production), or e.g. http://localhost:4000 in development. */
  baseUrl: string;
  /** The active workspace id, read on every call. */
  workspaceId: () => string | undefined;
  fetch?: typeof fetch;
  /** Called on a 401 so the app can go to the log-in page. */
  onUnauthenticated?: () => void;
  routes?: (id: string) => RouteDef | undefined;
  /** Headers added to every call, read on each one ((AD1) `X-View-As` while staff view a workspace as the customer). */
  headers?: () => Record<string, string>;
};

export function buildUrl(baseUrl: string, route: Pick<RouteDef, "path">, args: CallArgs = {}): string {
  const path = route.path.replace(/:([A-Za-z0-9_]+)/g, (_m, key: string) => {
    const v = args.params?.[key];
    if (v === undefined) throw new Error(`Missing path parameter "${key}" for ${route.path}`);
    return encodeURIComponent(String(v));
  });
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(args.query ?? {})) {
    if (Array.isArray(v)) for (const one of v) qs.append(k, one); // repeated key: the server reads a list
    else if (v !== undefined) qs.set(k, String(v));
  }
  const q = qs.toString();
  return `${baseUrl.replace(/\/$/, "")}${path}${q ? `?${q}` : ""}`;
}

export function createHttpClient(opts: HttpClientOptions) {
  const find = opts.routes ?? routeById;

  return {
    /** Calls a route by its contract id (e.g. "posts.approve") and returns the response parsed with the route's `out` schema. */
    async call<T = unknown>(id: string, args: CallArgs = {}): Promise<T> {
      const route = find(id);
      if (!route) throw new Error(`Unknown route "${id}". Add it to shared/contract before calling it.`);

      const headers: Record<string, string> = { ...(opts.headers?.() ?? {}), ...(args.headers ?? {}), accept: route.file ? "*/*" : "application/json" };
      const ws = args.workspace ?? opts.workspaceId();
      if (ws) headers["x-workspace"] = ws;
      // Every change carries the CSRF header (security.md §4); the browser adds the Origin.
      if (route.method !== "GET") headers["x-cb-csrf"] = "1";
      let body: string | undefined;
      const sendsBody = route.method === "POST" || route.method === "PUT" || route.method === "PATCH";
      // A body route always gets a JSON body ({} when there is nothing to send): an empty body through a proxy can
      // arrive with a JSON content type and be refused as unreadable.
      if (sendsBody || (args.body !== undefined && route.method !== "GET")) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(args.body ?? {});
      }

      let res: Response;
      try {
        res = await (opts.fetch ?? fetch)(buildUrl(opts.baseUrl, route, args), { method: route.method, headers, body, credentials: "include" });
      } catch {
        throw new ApiError(`Can't reach ${BRAND.name}. Check your connection and try again.`, "network");
      }

      if (!res.ok) {
        const parsed = ApiErrorBodySchema.safeParse(await res.json().catch(() => null));
        const code = parsed.success ? parsed.data.error.code : codeForStatus(res.status);
        if (code === "unauthenticated") opts.onUnauthenticated?.();
        throw new ApiError(parsed.success ? parsed.data.error.message : "Something went wrong. Try again.", code, parsed.success ? parsed.data.error.fields : undefined);
      }

      if (res.status === 204) return undefined as T;
      // (B10) A download: the file and the name the server gave it.
      if (route.file) {
        const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "download";
        return { blob: await res.blob(), filename: name } as T;
      }
      return route.out.parse(await res.json()) as T;
    },
  };
}

export type HttpClient = ReturnType<typeof createHttpClient>;
