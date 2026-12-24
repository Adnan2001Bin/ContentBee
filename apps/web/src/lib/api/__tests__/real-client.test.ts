import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError, defineRoute } from "@contentbee/shared/contract";
import { composeApi } from "../compose";
import { buildUrl, createHttpClient } from "../real/client";
import { modeForArea, parseApiMode, parseRealAreas } from "../real/mode";
import { api } from "..";
import { realApi } from "../real";
import { activeWorkspace } from "../real/workspace-store";
import { mockApi } from "@/mocks/api";

const approve = defineRoute({
  id: "posts.approve",
  area: "posts",
  method: "POST",
  path: "/v1/posts/:id/approve",
  access: "approve",
  in: z.object({ via: z.string().optional() }),
  out: z.object({ id: z.string(), status: z.string() }),
  errors: ["conflict", "not_found"],
});
const list = defineRoute({ id: "posts.list", area: "posts", method: "GET", path: "/v1/posts", access: "member", out: z.array(z.object({ id: z.string() })), errors: ["invalid"] });
const table = [approve, list];
const routes = (id: string) => table.find((r) => r.id === id);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("API mode", () => {
  it("defaults to mock, and a typo never switches to real", () => {
    expect(parseApiMode(undefined)).toBe("mock");
    expect(parseApiMode("realy")).toBe("mock");
    expect(parseApiMode(" REAL ")).toBe("real");
  });

  it("reads the per-area override list", () => {
    expect(parseRealAreas(" auth, workspace ,,")).toEqual(["auth", "workspace"]);
    expect(parseRealAreas(undefined)).toEqual([]);
  });

  it("is mock unless the mode is real or the area is listed", () => {
    expect(modeForArea("posts", {})).toBe("mock");
    expect(modeForArea("posts", { mode: "real" })).toBe("real");
    expect(modeForArea("auth", { realAreas: "auth,workspace" })).toBe("real");
    expect(modeForArea("posts", { realAreas: "auth,workspace" })).toBe("mock");
  });
});

describe("composeApi", () => {
  const mock = { auth: { login: () => "mock" }, posts: { list: () => "mock" } };

  it("uses the mock everywhere by default and keeps the same objects", () => {
    const out = composeApi(mock, {}, {});
    expect(out.auth).toBe(mock.auth);
    expect(out.posts).toBe(mock.posts);
  });

  it("swaps only the listed areas for their real implementation", () => {
    const real = { auth: { login: () => "real" } };
    const out = composeApi(mock, real, { realAreas: "auth" });
    expect(out.auth.login()).toBe("real");
    expect(out.posts.list()).toBe("mock");
  });

  it("fails at start-up when an area listed as real is not implemented", () => {
    expect(() => composeApi(mock, {}, { realAreas: "auth" })).toThrow(/auth.*no real implementation/);
  });

  it("(A5 fix) full real mode keeps an unimplemented area on the mock, with a note, instead of crashing", () => {
    const note = vi.fn();
    const out = composeApi(mock, { auth: { login: () => "real" } }, { mode: "real" }, note);
    expect(out.auth.login()).toBe("real");
    expect(out.posts).toBe(mock.posts);
    expect(note).toHaveBeenCalledWith(expect.stringMatching(/posts has no real implementation yet/));
    // The app's real API with the whole mock: only the areas without a real client stay on the mock (the public faq and
    // marketing texts); billing has its real client since B11a.
    const all = vi.fn();
    const app = composeApi(mockApi, realApi, { mode: "real" }, all);
    for (const area of Object.keys(mockApi)) expect(app[area as keyof typeof app]).toBe((realApi as Record<string, unknown>)[area] ?? mockApi[area as keyof typeof mockApi]);
    expect(all).toHaveBeenCalledWith(expect.not.stringMatching(/billing/));
  });

  it("the app's api is the mock, area for area, unless the build lists real areas", () => {
    for (const area of Object.keys(mockApi)) expect(api[area as keyof typeof api]).toBe(mockApi[area as keyof typeof mockApi]);
  });

  it("B3: auth, session, members, workspace and clients are real, with every mock function", () => {
    const composed = composeApi(mockApi, realApi, { realAreas: "auth,session,members,workspace,clients" });
    for (const area of ["auth", "session", "members", "workspace", "clients"] as const) {
      expect(composed[area]).toBe(realApi[area]);
      expect(Object.keys(realApi[area]!).sort()).toEqual(Object.keys(mockApi[area]).sort());
    }
    expect(composed.posts).toBe(mockApi.posts);
  });

  it("B4 and B5 areas are real with every mock function", () => {
    for (const area of ["products", "settings", "notifications", "audit", "regions", "plans", "onboarding", "media"] as const) {
      expect(Object.keys(realApi[area]!).sort(), area).toEqual(Object.keys(mockApi[area]).sort());
    }
  });

  it("B6 areas are real with every mock function", () => {
    for (const area of ["clock", "posts", "campaigns", "research", "automation", "video"] as const) {
      expect(Object.keys(realApi[area]!).sort(), area).toEqual(Object.keys(mockApi[area]).sort());
    }
  });

  it("B9: telegram is real with every mock function; the simulator's buttons say to use Telegram", async () => {
    expect(Object.keys(realApi.telegram!).sort()).toEqual(Object.keys(mockApi.telegram).sort());
    expect(realApi.telegram!.simulator).toBe(false);
    expect(mockApi.telegram.simulator).toBe(true);
    await expect(realApi.telegram!.press("x", 0)).rejects.toMatchObject({ code: "invalid" });
    await expect(realApi.telegram!.reply("hi")).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("real products (A3)", () => {
  it("sends the colour word the AI read with the product (A3 browser test: it was dropped)", async () => {
    activeWorkspace.set("11111111-1111-4111-8111-111111111111");
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return json(404, {});
    }));
    const input = { name: "Tee", category: "Top", price: 25, sizes: "S-L", color: "#3669B2", colorName: "mid blue", shape: "top", tags: [], confirmedTags: [] };
    await realApi.products!.create(input as unknown as Parameters<NonNullable<typeof realApi.products>["create"]>[0]).catch(() => {});
    await realApi.products!.update("p1", { colorName: "navy" }).catch(() => {});
    expect(bodies[0]).toMatchObject({ color: "#3669B2", colorName: "mid blue" });
    expect(bodies[1]).toEqual({ colorName: "navy" });
    vi.unstubAllGlobals();
  });
});

describe("real media upload (B5)", () => {
  it("starts, PUTs the file straight to storage with the signed headers, then completes", async () => {
    activeWorkspace.set("11111111-1111-4111-8111-111111111111");
    const asset = { id: "m1", kind: "image", status: "ready", name: "a.jpg", mime: "image/jpeg", bytes: 3, width: 1, height: 1, src: "/v1/media/m1/file?w=w", thumb: "/v1/media/m1/file?w=w&v=thumb", rejectReason: null, createdAt: "2026-04-06T10:00:00.000Z" };
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/v1/media/uploads")) return json(200, { media: { ...asset, status: "pending" }, upload: { url: "https://storage.test/put?sig=1", method: "PUT", headers: { "content-type": "image/jpeg" }, expiresAt: "2026-04-06T10:10:00.000Z" } });
      if (url.startsWith("https://storage.test/")) return new Response(null, { status: 200 });
      if (url.endsWith("/v1/media/m1/complete")) return json(200, asset);
      return json(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" });
    const out = await realApi.media!.upload(file, "image");
    expect(out).toMatchObject({ id: "m1", status: "ready" });
    expect(calls.map((c) => c.url.replace(/^https?:\/\/[^/]*(?=\/v1)/, ""))).toEqual(["/v1/media/uploads", "https://storage.test/put?sig=1", "/v1/media/m1/complete"]);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ kind: "image", name: "a.jpg", mime: "image/jpeg", bytes: 3 });
    expect(calls[1].init).toMatchObject({ method: "PUT", headers: { "content-type": "image/jpeg" }, body: file });
    // the storage PUT never carries our cookies or headers
    expect(calls[1].init.credentials).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("checks type and size before uploading, and reports a failed PUT", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(realApi.media!.upload(new File(["x"], "a.gif", { type: "image/gif" }), "image")).rejects.toThrow(/JPG, PNG or WebP/);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/uploads") ? json(200, { media: { id: "m2", kind: "image", status: "pending", name: "a", mime: "image/png", bytes: 1, width: null, height: null, src: "", thumb: "", rejectReason: null, createdAt: "" }, upload: { url: "https://storage.test/x", method: "PUT", headers: {}, expiresAt: "" } }) : new Response(null, { status: 403 }))));
    await expect(realApi.media!.upload(new File(["x"], "a.png", { type: "image/png" }), "image")).rejects.toMatchObject({ code: "network" });
    vi.unstubAllGlobals();
  });
});

describe("real HTTP client", () => {
  it("builds urls with encoded path parameters and a query string", () => {
    expect(buildUrl("", approve, { params: { id: "a/b c" } })).toBe("/v1/posts/a%2Fb%20c/approve");
    expect(buildUrl("http://x:4000/", list, { query: { status: "review", empty: undefined, n: 2 } })).toBe("http://x:4000/v1/posts?status=review&n=2");
    expect(() => buildUrl("", approve)).toThrow(/Missing path parameter/);
  });

  it("sends the workspace and cookies, posts JSON and parses the answer", async () => {
    const f = vi.fn(async () => json(200, { id: "p1", status: "approved" }));
    const client = createHttpClient({ baseUrl: "", workspaceId: () => "ws-1", fetch: f as unknown as typeof fetch, routes });
    const out = await client.call("posts.approve", { params: { id: "p1" }, body: { via: "web" } });
    expect(out).toEqual({ id: "p1", status: "approved" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/posts/p1/approve");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers).toMatchObject({ "x-workspace": "ws-1", "content-type": "application/json", "x-cb-csrf": "1" });
    expect(init.body).toBe('{"via":"web"}');
  });

  it("turns an error body into an ApiError with the same code and message", async () => {
    const client = createHttpClient({
      baseUrl: "",
      workspaceId: () => undefined,
      fetch: (async () => json(409, { error: { code: "conflict", message: "Someone changed this post." } })) as unknown as typeof fetch,
      routes,
    });
    await expect(client.call("posts.approve", { params: { id: "p1" } })).rejects.toMatchObject({ name: "ApiError", code: "conflict", message: "Someone changed this post." });
  });

  it("keeps field errors for forms", async () => {
    const client = createHttpClient({
      baseUrl: "",
      workspaceId: () => undefined,
      fetch: (async () => json(422, { error: { code: "invalid", message: "Some values are not valid.", fields: { name: "Required" } } })) as unknown as typeof fetch,
      routes,
    });
    const err = (await client.call("posts.list").catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.fields).toEqual({ name: "Required" });
  });

  it("calls onUnauthenticated on a 401", async () => {
    const onUnauthenticated = vi.fn();
    const client = createHttpClient({
      baseUrl: "",
      workspaceId: () => undefined,
      onUnauthenticated,
      fetch: (async () => json(401, { error: { code: "unauthenticated", message: "Log in again." } })) as unknown as typeof fetch,
      routes,
    });
    await expect(client.call("posts.list")).rejects.toMatchObject({ code: "unauthenticated" });
    expect(onUnauthenticated).toHaveBeenCalledOnce();
  });

  it("maps a status with no body to a code, and a dead network to 'network'", async () => {
    const noBody = createHttpClient({ baseUrl: "", workspaceId: () => undefined, fetch: (async () => new Response("oops", { status: 429 })) as unknown as typeof fetch, routes });
    await expect(noBody.call("posts.list")).rejects.toMatchObject({ code: "rate_limited" });
    const down = createHttpClient({ baseUrl: "", workspaceId: () => undefined, fetch: (async () => { throw new TypeError("failed"); }) as unknown as typeof fetch, routes });
    await expect(down.call("posts.list")).rejects.toMatchObject({ code: "network" });
  });

  it("refuses a response that does not match the contract", async () => {
    const client = createHttpClient({ baseUrl: "", workspaceId: () => undefined, fetch: (async () => json(200, [{ id: 5 }])) as unknown as typeof fetch, routes });
    await expect(client.call("posts.list")).rejects.toThrow();
  });

  it("refuses an unknown route id", async () => {
    const client = createHttpClient({ baseUrl: "", workspaceId: () => undefined, routes });
    await expect(client.call("nope.nothing")).rejects.toThrow(/Unknown route/);
  });
});
