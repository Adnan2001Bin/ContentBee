/* The bot webhook (api.md §2.11): POST /v1/webhooks/telegram. Telegram sends the secret we gave it in
   X-Telegram-Bot-Api-Secret-Token; anything else is refused. (A6 fix) The webhook answers fast: it stores each update
   once (`telegram_updates`, the update id is the key) and hands it to the `telegram` queue (queue.ts), whose worker runs
   it and sends the replies, so a slow AI provider never keeps Telegram waiting (Telegram resends an update it got no
   answer for). An update already finished answers 200 again without running; one still waiting is handed over again.
   When the hand-off itself fails (Redis down) it answers 503, so Telegram resends and the stored update runs then.
   Not behind CSRF or a session. Without a bot configured the route answers not_found. */
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { systemRepo, withSystem } from "@contentbee/db";
import { HttpError } from "../errors";
import type { ServiceDeps } from "../services/common";
import type { TgUpdate } from "./handle";
import { InlineTelegramQueue, processUpdate, type TelegramQueue } from "./queue";

export const TELEGRAM_WEBHOOK_PATH = "/v1/webhooks/telegram";

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** `queue`: the `telegram` queue (main.ts, the e2e server). Without one the update runs inside the request (tests). */
export async function telegramWebhookRoutes(app: FastifyInstance, deps: { services: ServiceDeps; queue?: TelegramQueue | null }) {
  const { bot } = deps.services;
  const queue = deps.queue ?? (bot ? new InlineTelegramQueue((id, final) => processUpdate(deps.services, bot, id, { final, log: app.log })) : null);
  app.post(TELEGRAM_WEBHOOK_PATH, { bodyLimit: 256 * 1024, config: { rateLimit: { max: 3000, timeWindow: "1 minute" } } }, async (req) => {
    const { telegram } = deps.services;
    if (!bot || !telegram || !queue) throw new HttpError("not_found", "Not found.");
    const got = req.headers["x-telegram-bot-api-secret-token"];
    if (typeof got !== "string" || !same(got, telegram.webhookSecret)) throw new HttpError("permission_denied", "Wrong secret.");
    const u = req.body as TgUpdate | null;
    if (!u || typeof u.update_id !== "number") return { ok: true };
    const { fresh, row } = await withSystem(deps.services.db, (s) => systemRepo.queueTelegramUpdate(s, u.update_id, u));
    if (!fresh && row.state !== "queued") return { ok: true, duplicate: true };
    try {
      await queue.add(u.update_id);
    } catch (err) {
      req.log.error({ err, updateId: u.update_id }, "telegram: could not queue the update");
      throw new HttpError("network", "Try again in a moment.");
    }
    return fresh ? { ok: true } : { ok: true, duplicate: true };
  });
}
