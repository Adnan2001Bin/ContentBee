/* (G1) A fake Google OAuth server for tests: no real Google call ever leaves a test.
   - `fakeGoogleConsent(authorizeUrl, profile)` is what the person's browser does at Google: it checks the authorization
     request (our client id, the callback URL, the code flow with PKCE S256, the scopes openid/email/profile) and answers
     the callback URL with a code for that profile, or `error=access_denied` when they cancel. The code carries the
     profile and the PKCE challenge (stateless), so a Playwright test (the browser side) and the API process (the token
     side) can play the two halves in different processes.
   - `FakeGoogle.install()` routes the API's server-side calls to Google's token endpoint and certs to this fake (every
     other fetch passes through). The token endpoint checks the client id and secret, the redirect URI, the code (once
     only) and the PKCE verifier, then answers an RS256-signed ID token with the profile's claims.
   Never used in production (the e2e server refuses NODE_ENV=production). */
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";

export type GoogleProfile = { sub: string; email: string; email_verified: boolean; name?: string; picture?: string };

/** The fake OAuth client the tests configure (never a real one). */
export const FAKE_GOOGLE_CLIENT = { clientId: "000000000000-fakeclientfortests0000000000000.apps.googleusercontent.com", clientSecret: "fake-google-client-secret-for-tests" };

const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const CERTS = "https://www.googleapis.com/oauth2/v3/certs";

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

type CodeBody = { p: GoogleProfile; c: string; r: string; cid: string; s: string; n?: string; j: string };

/** The browser at Google's consent screen: the callback URL Google would send it back to. Throws when the request is
 *  not one Google would accept from us (wrong client, missing PKCE, other scopes). */
export function fakeGoogleConsent(authorizeUrl: string, profile: GoogleProfile | "cancel", clientId = FAKE_GOOGLE_CLIENT.clientId): string {
  const u = new URL(authorizeUrl);
  if (`${u.origin}${u.pathname}` !== AUTHORIZE) throw new Error(`fake Google: not the authorization endpoint: ${u.origin}${u.pathname}`);
  const q = u.searchParams;
  const redirect = q.get("redirect_uri") ?? "";
  const state = q.get("state") ?? "";
  if (q.get("client_id") !== clientId) throw new Error("fake Google: unknown client_id");
  if (!/\/v1\/auth\/callback\/google$/.test(redirect)) throw new Error(`fake Google: unexpected redirect_uri ${redirect}`);
  if (q.get("response_type") !== "code") throw new Error("fake Google: only the code flow");
  if (q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) throw new Error("fake Google: PKCE S256 required");
  const scopes = new Set((q.get("scope") ?? "").split(/\s+/).filter(Boolean));
  if ([...scopes].sort().join(" ") !== "email openid profile") throw new Error(`fake Google: unexpected scopes ${[...scopes].join(" ")}`);
  if (!state) throw new Error("fake Google: no state");
  const back = new URL(redirect);
  if (profile === "cancel") {
    back.searchParams.set("error", "access_denied");
    back.searchParams.set("state", state);
    return back.toString();
  }
  const body: CodeBody = { p: profile, c: q.get("code_challenge")!, r: redirect, cid: clientId, s: state, j: randomUUID(), ...(q.get("nonce") ? { n: q.get("nonce")! } : {}) };
  back.searchParams.set("state", state);
  back.searchParams.set("code", `fake.${b64url(JSON.stringify(body))}`);
  back.searchParams.set("scope", "email profile openid");
  return back.toString();
}

export class FakeGoogle {
  private readonly key: { privateKey: KeyObject; publicKey: KeyObject };
  private readonly kid = `fake-${randomUUID().slice(0, 8)}`;
  private readonly used = new Set<string>();
  /** Every token request the API made (grant type, whether a verifier came, the result). */
  readonly tokenCalls: { ok: boolean; reason?: string; email?: string }[] = [];

  constructor(readonly client: { clientId: string; clientSecret: string } = FAKE_GOOGLE_CLIENT) {
    this.key = generateKeyPairSync("rsa", { modulusLength: 2048 });
  }

  consent(authorizeUrl: string, profile: GoogleProfile | "cancel"): string {
    return fakeGoogleConsent(authorizeUrl, profile, this.client.clientId);
  }

  /** Routes Google's token endpoint and certs to this fake; returns the function that puts the real fetch back. */
  install(): () => void {
    const real = globalThis.fetch;
    const fake = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(TOKEN)) return this.token(input, init);
      if (url.startsWith(CERTS)) return Response.json({ keys: [{ ...this.key.publicKey.export({ format: "jwk" }), kid: this.kid, alg: "RS256", use: "sig" }] });
      if (/^https:\/\/([a-z0-9-]+\.)*(google\.com|googleapis\.com)\//.test(url)) throw new Error(`fake Google: a real Google call was attempted (${new URL(url).host})`);
      return real(input, init);
    };
    globalThis.fetch = fake as typeof fetch;
    return () => {
      if (globalThis.fetch === fake) globalThis.fetch = real;
    };
  }

  private async token(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const req = new Request(input, init);
    const form = new URLSearchParams(await req.text());
    const fail = (reason: string, status = 400) => {
      this.tokenCalls.push({ ok: false, reason });
      return Response.json({ error: "invalid_grant", error_description: reason }, { status });
    };
    // the client authenticates with HTTP Basic or in the body
    let id = form.get("client_id");
    let secret = form.get("client_secret");
    const basic = req.headers.get("authorization");
    if (basic?.startsWith("Basic ")) [id, secret] = Buffer.from(basic.slice(6), "base64").toString().split(":").map(decodeURIComponent);
    if (id !== this.client.clientId || secret !== this.client.clientSecret) return fail("invalid_client", 401);
    if (form.get("grant_type") !== "authorization_code") return fail("unsupported_grant_type");
    const code = form.get("code") ?? "";
    if (!code.startsWith("fake.")) return fail("bad code");
    let body: CodeBody;
    try {
      body = JSON.parse(Buffer.from(code.slice(5), "base64url").toString()) as CodeBody;
    } catch {
      return fail("bad code");
    }
    if (this.used.has(body.j)) return fail("code already used");
    this.used.add(body.j);
    if (body.cid !== this.client.clientId) return fail("code for another client");
    if (form.get("redirect_uri") !== body.r) return fail("redirect_uri mismatch");
    const verifier = form.get("code_verifier") ?? "";
    if (b64url(createHash("sha256").update(verifier).digest()) !== body.c) return fail("PKCE verifier mismatch");
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: "https://accounts.google.com", aud: this.client.clientId, azp: this.client.clientId, iat: now, exp: now + 3600, ...body.p, ...(body.n ? { nonce: body.n } : {}) };
    const head = b64url(JSON.stringify({ alg: "RS256", kid: this.kid, typ: "JWT" }));
    const payload = b64url(JSON.stringify(claims));
    const signature = b64url(sign("RSA-SHA256", Buffer.from(`${head}.${payload}`), this.key.privateKey));
    this.tokenCalls.push({ ok: true, email: body.p.email });
    return Response.json({ access_token: `fake-access-${randomUUID()}`, expires_in: 3599, token_type: "Bearer", scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile", id_token: `${head}.${payload}.${signature}` });
  }
}
