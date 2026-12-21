/* CSRF (specs/backend/security.md §4): a change (POST/PUT/PATCH/DELETE) under /v1 needs `X-CB-CSRF: 1` and an Origin
   equal to the app's origin. SameSite=Lax cookies already stop most cross-site posts; this closes the rest. A plain HTML
   form cannot send a custom header, and a cross-site fetch with one triggers a CORS preflight that we never answer.
   Webhooks (from B8/B9) are signature-checked instead and are listed in EXEMPT. */
import type { FastifyInstance } from "fastify";
import { HttpError } from "../errors";

const CHANGES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// (X1) The extension's endpoints use a pairing code or a device token, never the session cookie.
const EXEMPT = [/^\/v1\/webhooks\//, /^\/v1\/extension\//];

export async function csrfGuard(app: FastifyInstance, opts: { appOrigin: string }) {
  const origin = new URL(opts.appOrigin).origin;
  app.addHook("onRequest", async (req) => {
    if (!CHANGES.has(req.method)) return;
    const path = req.url.split("?")[0];
    if (!path.startsWith("/v1/") || EXEMPT.some((re) => re.test(path))) return;
    if (req.headers["x-cb-csrf"] !== "1") throw new HttpError("permission_denied", "This request was blocked for your safety. Reload the page and try again.");
    if (req.headers.origin !== origin) throw new HttpError("permission_denied", "This request came from another site and was blocked.");
  });
}
