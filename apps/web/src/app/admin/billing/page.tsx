import type { Metadata } from "next";
import { AdminBillingPage } from "@/components/admin/billing-pages";

export const metadata: Metadata = { title: "Billing" };

export default function Page() {
  return <AdminBillingPage />;
}
