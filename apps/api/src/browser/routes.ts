/* (X1) The extension's own endpoints (not the app's session routes): pairing with a one-time code, the media files of
   a job, and the socket. No cookies are used here: pairing proves itself with the code, the rest with the device
   token (Authorization: Bearer). They are outside CSRF (no session) and rate limited per IP. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import websocket from "@fastify/websocket";
import { uuidv7 } from "@contentbee/config";
import { auditRepo, browserRepo, systemRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { sha256 } from "@contentbee/engine";
import { BRAND } from "@contentbee/shared/brand";
import { normalisePairCode, PairInput, PROTOCOL_VERSION, versionAtLeast } from "@contentbee/shared/rules/browser-protocol";
import { can } from "@contentbee/shared/rules/roles";
import type { Role } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { ServiceDeps } from "../services/common";
import { newDeviceToken, PREV_TOKEN_GRACE_MS, type BrowserGateway } from "./gateway";

export const EXTENSION_PREFIX = "/v1/extension";
/** Pairing tries per IP (wrong codes included) in 10 minutes. */
export const PAIR_LIMIT = 10;

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (typeof h !== "string" || !h.startsWith("Bearer ")) return null;
  const t = h.slice(7).trim();
  return /^[A-Za-z0-9_-]{20,200}$/.test(t) ? t : null;
}

export async function extensionRoutes(app: FastifyInstance, deps: { services: ServiceDeps; gateway: BrowserGateway; minVersion: string; pairLimit?: number }) {
  const { services: d, gateway } = deps;
  await app.register(websocket, { options: { maxPayload: 256 * 1024 } });

  await app.register(async (scope) => {
    scope.get(`${EXTENSION_PREFIX}/socket`, { websocket: true }, (socket) => gateway.attach(socket));

    /** Pairing: the code from Settings → Accounts. A browser already paired (its token) gains the workspace; a new one
     *  gets a device and its token (shown to the extension once; only its hash is kept). */
    scope.post(`${EXTENSION_PREFIX}/pair`, { config: { rateLimit: { max: deps.pairLimit ?? PAIR_LIMIT, timeWindow: "10 minutes" } } }, async (req) => {
      const parsed = PairInput.safeParse(req.body);
      if (!parsed.success) throw new HttpError("invalid", `Type the code from ${BRAND.name} and a name for this browser.`);
      const b = parsed.data;
      if (b.v !== PROTOCOL_VERSION || !versionAtLeast(b.extVersion, deps.minVersion)) throw new HttpError("invalid", `Please update the ${BRAND.name} extension (version ${deps.minVersion} or newer).`, { extension: "update_required" });
      const code = normalisePairCode(b.code);
      const now = d.clock.now();
      const taken = code ? await withSystem(d.db, (s) => browserRepo.takePairCode(s, sha256(code), now)) : null;
      if (!taken) throw new HttpError("invalid", `That code didn't work. A code lasts 10 minutes and works once: show a new one in ${BRAND.name} (Settings → Accounts).`, { code: "invalid" });
      const member = await withSystem(d.db, (s) => browserRepo.memberOf(s, taken.workspaceId, taken.memberId));
      if (!member || member.status !== "active" || !can(member.role as Role, "manage")) throw new HttpError("permission_denied", "The person who made this code can't connect browsers any more.");

      const existing = bearer(req);
      const known = existing ? await withSystem(d.db, (s) => browserRepo.deviceByToken(s, sha256(existing), now, PREV_TOKEN_GRACE_MS)) : null;
      let deviceId: string;
      let token: string | undefined;
      if (known) deviceId = known.device.id;
      else {
        deviceId = uuidv7();
        token = newDeviceToken();
        await withSystem(d.db, (s) => browserRepo.createDevice(s, { id: deviceId, name: b.deviceName, browser: b.browser, extVersion: b.extVersion, tokenHash: sha256(token!), createdByUserId: member.userId, now }));
      }
      await withSystem(d.db, (s) => browserRepo.linkDevice(s, { workspaceId: taken.workspaceId, deviceId, memberId: taken.memberId }));
      const workspace = await withWorkspace(d.db, taken.workspaceId, async (s) => {
        const w = await workspacesRepo.getCurrent(s);
        await auditRepo.append(s, { actorMemberId: taken.memberId, actorLabel: `Browser: ${b.deviceName}`, via: "system", action: "browser.pair", targetType: "browser_device", targetId: deviceId, detail: { what: `Connected a browser: ${b.deviceName} (${b.browser}, extension ${b.extVersion})` } });
        return { id: taken.workspaceId, name: w?.name ?? "" };
      });
      await gateway.refresh(deviceId);
      return { deviceId, ...(token ? { token } : {}), workspace };
    });

    /** A job's file: the device token and a short-lived signed link token (the same links platforms pull from), for a
     *  workspace this browser serves. The bytes come from our storage through the API (one origin for the extension). */
    scope.get<{ Params: { token: string } }>(`${EXTENSION_PREFIX}/media/:token`, async (req, reply) => {
      const t = bearer(req);
      const now = d.clock.now();
      const device = t ? await withSystem(d.db, (s) => browserRepo.deviceByToken(s, sha256(t), now, PREV_TOKEN_GRACE_MS)) : null;
      if (!device) throw new HttpError("unauthenticated", `This browser isn't connected to ${BRAND.name}.`);
      const link = req.params.token;
      if (!/^[A-Za-z0-9_-]{20,100}$/.test(link)) throw new HttpError("not_found", "This link has expired.");
      const hit = await withSystem(d.db, (s) => systemRepo.mediaLinkByTokenHash(s, sha256(link), now));
      if (!hit) throw new HttpError("not_found", "This link has expired.");
      const serves = await withSystem(d.db, (s) => browserRepo.deviceWorkspaces(s, device.device.id));
      if (!serves.some((w) => w.workspaceId === hit.workspaceId)) throw new HttpError("not_found", "This link has expired.");
      const body = await d.store.get(hit.storageKey);
      if (!body) throw new HttpError("not_found", "This link has expired.");
      return reply.header("content-type", hit.mime).header("cache-control", "private, no-store").send(body);
    });
  });
}
