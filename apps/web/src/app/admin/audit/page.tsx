import type { Metadata } from "next";
import { AdminAuditPage } from "@/components/admin/audit-page";

export const metadata: Metadata = { title: "Audit log" };

export default function Page() {
  return <AdminAuditPage />;
}
