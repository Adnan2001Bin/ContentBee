import type { Metadata } from "next";
import { TelegramPage } from "@/components/approve/telegram-page";

export const metadata: Metadata = { title: "Telegram preview" };

export default function Page() {
  return <TelegramPage />;
}
