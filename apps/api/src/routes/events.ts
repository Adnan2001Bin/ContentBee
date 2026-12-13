/* GET /v1/events: the live-update stream of one workspace (server-sent events; architecture.md §4, jobs.md §7).
   Same checks as every workspace route (session → active membership), with the workspace from X-Workspace or `?w=`
   (EventSource can't send headers). Events carry ids only; the page refetches through the normal routes, so a viewer
   learns nothing a viewer can't read. On reconnect the browser refetches everything (no replay is needed). */
import type { FastifyInstance } from "fastify";
import type { Db } from "@contentbee/db";
import type { EventBus } from "@contentbee/engine";
import { EVENTS_PATH } from "@contentbee/shared/contract";
import type { Auth } from "../auth/better-auth";
import { HttpError } from "../errors";
import { membership, sessionUser } from "../plugins/contract";

export const HEARTBEAT_MS = 25_000;

export async function eventRoutes(app: FastifyInstance, deps: { db: Db; auth: Auth; events: EventBus; heartbeatMs?: number }) {
  app.get(EVENTS_PATH, async (req, reply) => {
    const user = await sessionUser(deps.auth, req);
    if (!user) throw new HttpError("unauthenticated", "Please log in again.");
    const header = req.headers["x-workspace"];
    const q = (req.query as { w?: unknown } | undefined)?.w;
    const workspaceId = typeof header === "string" ? header : typeof q === "string" ? q : undefined;
    if (!workspaceId) throw new HttpError("permission_denied", "Choose a workspace first.");
    if (!(await membership(deps.db, workspaceId, user.id))) throw new HttpError("permission_denied", "You're not a member of this workspace.");

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      // no-transform: proxies and compression (the Next dev proxy, Caddy) must pass each event through at once
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no", // proxies must not buffer the stream
      "x-content-type-options": "nosniff",
      "x-request-id": req.id,
    });
    let n = 0;
    const send = (event: string, data: unknown) => res.write(`id: ${++n}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.write("retry: 5000\n\n");
    send("ready", { workspaceId });

    const stop = await deps.events.subscribe(workspaceId, (ev) => send(ev.type, ev));
    // A heartbeat keeps proxies from closing an idle stream, and re-checks the membership (a removed member's stream ends).
    const beat = setInterval(() => {
      void membership(deps.db, workspaceId, user.id).then(
        (m) => (m ? res.write(": ping\n\n") : res.end()),
        () => res.write(": ping\n\n"),
      );
    }, deps.heartbeatMs ?? HEARTBEAT_MS);
    const close = () => {
      clearInterval(beat);
      void stop();
    };
    req.raw.on("close", close);
    res.on("close", close);
  });
}
