import type { Metadata } from "next";
import { AdminStaffPage } from "@/components/admin/staff-page";

export const metadata: Metadata = { title: "Staff and roles" };

export default function Page() {
  return <AdminStaffPage />;
}
