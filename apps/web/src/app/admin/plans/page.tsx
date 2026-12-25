import type { Metadata } from "next";
import { AdminPlansPage } from "@/components/admin/plans-page";

export const metadata: Metadata = { title: "Plans and pricing" };

export default function Page() {
  return <AdminPlansPage />;
}
