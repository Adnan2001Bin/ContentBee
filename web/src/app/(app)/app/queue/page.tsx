import type { Metadata } from "next";
import { QueuePage } from "@/components/publish/queue-page";

export const metadata: Metadata = { title: "Publishing queue" };

export default function Page() {
  return <QueuePage />;
}
