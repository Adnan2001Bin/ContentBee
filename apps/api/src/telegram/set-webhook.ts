/* The bot's webhook at Telegram (reads TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET from .env; prints neither):
   - `pnpm --filter @contentbee/api telegram:webhook <public https origin>` sets it (for example the API's https origin,
     or a tunnel to a local API). Telegram then sends each update to <origin>/v1/webhooks/telegram with
     TELEGRAM_WEBHOOK_SECRET in X-Telegram-Bot-Api-Secret-Token.
   - `… telegram:webhook --delete` removes it (after a real-bot test); `… telegram:webhook --info` shows where it points
     and how many updates wait (no token in the output). */
import { loadConfig } from "@contentbee/config";
import { HttpBotClient } from "@contentbee/telegram";
import { TELEGRAM_WEBHOOK_PATH } from "./webhook";

async function main() {
  const arg = process.argv[2];
  const config = loadConfig(process.env);
  if (!config.telegram) throw new Error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET in .env first.");
  const client = new HttpBotClient(config.telegram.token);
  if (arg === "--delete") {
    await client.deleteWebhook();
    console.log(`Webhook for @${config.telegram.username} removed.`);
    return;
  }
  if (arg === "--info") {
    const i = await client.webhookInfo();
    console.log(`@${config.telegram.username}: ${i.url || "(no webhook)"} · ${i.pending} waiting${i.lastError ? ` · last error: ${i.lastError}` : ""}`);
    return;
  }
  if (!arg || !/^https:\/\/[^/]+/.test(arg)) throw new Error("Give the public https origin, e.g. https://api.example.com (Telegram only calls https), or --delete / --info.");
  const url = `${arg.replace(/\/$/, "")}${TELEGRAM_WEBHOOK_PATH}`;
  await client.setWebhook(url, config.telegram.webhookSecret);
  console.log(`Webhook for @${config.telegram.username} set to ${url}`);
}

main().catch((e: Error) => {
  // The token is only ever in request URLs, never in messages we print; a Bot API error says what went wrong.
  console.error(e.message);
  process.exit(1);
});
