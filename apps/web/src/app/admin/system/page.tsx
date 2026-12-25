import type { Metadata } from "next";
import { AdminSystemPage } from "@/components/admin/system-page";

export const metadata: Metadata = { title: "System health" };

export default function Page() {
  return <AdminSystemPage />;
}
