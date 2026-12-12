import type { Metadata } from "next";
import { CalendarPage } from "@/components/planning/calendar-page";

export const metadata: Metadata = { title: "Content calendar" };

export default function Page() {
  return <CalendarPage />;
}
