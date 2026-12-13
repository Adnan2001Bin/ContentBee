/* The bot webhook (api.md §2.11): POST /v1/webhooks/telegram. Telegram sends the secret we gave it in
   X-Telegram-Bot-Api-Secret-Token; anything else is refused. Each update id is handled once (telegram_updates), and
   the answer is always 200 once the secret matched, so Telegram doesn't resend an update we already decided on.
   Not behind CSRF or a session. Without a bot configured the route answers not_found. */
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { systemRepo, withSystem } from "@contentbee/db";
import { HttpError } from "../errors";
import type { ServiceDeps } from "../services/common";
import { handleUpdate, type TgUpdate } from "./handle";

export const TELEGRAM_WEBHOOK_PATH = "/v1/webhooks/telegram";

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function telegramWebhookRoutes(app: FastifyInstance, deps: { services: ServiceDeps }) {
  app.post(TELEGRAM_WEBHOOK_PATH, { bodyLimit: 256 * 1024, config: { rateLimit: { max: 3000, timeWindow: "1 minute" } } }, async (req) => {
    const { bot, telegram } = deps.services;
    if (!bot || !telegram) throw new HttpError("not_found", "Not found.");
    const got = req.headers["x-telegram-bot-api-secret-token"];
    if (typeof got !== "string" || !same(got, telegram.webhookSecret)) throw new HttpError("permission_denied", "Wrong secret.");
    const u = req.body as TgUpdate | null;
    if (!u || typeof u.update_id !== "number") return { ok: true };
    if (!(await withSystem(deps.services.db, (s) => systemRepo.recordTelegramUpdate(s, u.update_id)))) return { ok: true, duplicate: true };
    try {
      await handleUpdate(deps.services, bot, u, req);
    } catch (err) {
      // Logged for us; the person already got "Something went wrong" where it applies.
      req.log.error({ err, updateId: u.update_id }, "telegram: update failed");
    }
    return { ok: true };
  });
}
