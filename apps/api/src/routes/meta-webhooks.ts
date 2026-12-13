/* Meta's app callbacks (security.md §7, api.md "webhooks"): the data-deletion request and the deauthorize callback.
   Meta POSTs a form with `signed_request`, signed with the app secret (HMAC-SHA256); anything unsigned or signed with
   another key is refused. Every account that login connected (any workspace) is disconnected and its tokens wiped; a
   deletion also wipes the profile copy and the numbers we pulled. A platform_data_requests row keeps a hash of the Meta user id
   and the confirmation code; Meta shows the person `url` and `confirmation_code`, and the status page reads it back.
   Not behind CSRF (they come from Meta) and not behind a session. Without a Meta app configured they answer not_found. */
import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uuidv7 } from "@contentbee/config";
import { systemRepo, withSystem } from "@contentbee/db";
import { forgetPlatformUser } from "@contentbee/engine";
import { META_PLATFORMS, verifySignedRequest } from "@contentbee/platforms-server";
import { HttpError } from "../errors";
import type { ServiceDeps } from "../services/common";

export const META_DELETION_PATH = "/v1/webhooks/meta/data-deletion";
export const META_DEAUTHORIZE_PATH = "/v1/webhooks/meta/deauthorize";
export const DATA_DELETION_STATUS_PATH = "/v1/public/data-deletion/:code";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function metaWebhookRoutes(app: FastifyInstance, deps: { services: ServiceDeps; appSecret: string | null }) {
  await app.register(async (scope) => {
    // Meta posts an HTML form (application/x-www-form-urlencoded); only these routes read that type.
    scope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 8 * 1024 }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    });

    const handle = (kind: "deletion" | "deauthorize") => async (req: { body: unknown }) => {
      if (!deps.appSecret) throw new HttpError("not_found", "Not found.");
      const engine = deps.services.engine;
      if (!engine) throw new Error("meta webhooks need the engine");
      const raw = (req.body as { signed_request?: unknown } | null)?.signed_request;
      const signed = typeof raw === "string" ? verifySignedRequest(raw, deps.appSecret) : null;
      if (!signed) throw new HttpError("permission_denied", "The signed request isn't valid.");
      const code = randomBytes(9).toString("hex").toUpperCase();
      const id = uuidv7();
      await withSystem(deps.services.db, (s) => systemRepo.addDataRequest(s, { id, platform: "meta", kind, platformUserHash: sha256(signed.userId), confirmationCode: code }));
      const n = await forgetPlatformUser(engine, META_PLATFORMS, signed.userId, kind);
      await withSystem(deps.services.db, (s) => systemRepo.finishDataRequest(s, id, n, deps.services.clock.now()));
      return kind === "deletion" ? { url: `${deps.services.appOrigin}/data-deletion?code=${code}`, confirmation_code: code } : { ok: true };
    };
    scope.post(META_DELETION_PATH, handle("deletion"));
    scope.post(META_DEAUTHORIZE_PATH, handle("deauthorize"));

    // The status page Meta links to: only the state and dates, never which accounts.
    scope.get(DATA_DELETION_STATUS_PATH, async (req) => {
      const code = (req.params as { code: string }).code;
      if (!/^[A-F0-9]{18}$/.test(code)) throw new HttpError("not_found", "We don't know that confirmation code.");
      const r = await withSystem(deps.services.db, (s) => systemRepo.dataRequestByCode(s, code));
      if (!r || r.kind !== "deletion") throw new HttpError("not_found", "We don't know that confirmation code.");
      return { code, status: r.status, receivedAt: r.receivedAt.toISOString(), completedAt: r.completedAt?.toISOString() ?? null };
    });
  });
}
