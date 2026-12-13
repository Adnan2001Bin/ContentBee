/* Registers the bot's webhook with Telegram: `pnpm --filter @contentbee/api telegram:webhook <public origin>`
   (for example the API's https origin, or a tunnel to a local API). Telegram then sends each update to
   <origin>/v1/webhooks/telegram with TELEGRAM_WEBHOOK_SECRET in X-Telegram-Bot-Api-Secret-Token.
   Reads TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET from .env; prints neither. */
import { loadConfig } from "@contentbee/config";
import { HttpBotClient } from "@contentbee/telegram";
import { TELEGRAM_WEBHOOK_PATH } from "./webhook";

async function main() {
  const origin = process.argv[2];
  if (!origin || !/^https:\/\/[^/]+/.test(origin)) throw new Error("Give the public https origin, e.g. https://api.example.com (Telegram only calls https).");
  const config = loadConfig(process.env);
  if (!config.telegram) throw new Error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET in .env first.");
  const url = `${origin.replace(/\/$/, "")}${TELEGRAM_WEBHOOK_PATH}`;
  await new HttpBotClient(config.telegram.token).setWebhook(url, config.telegram.webhookSecret);
  console.log(`Webhook for @${config.telegram.username} set to ${url}`);
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
