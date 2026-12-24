import type { Metadata } from "next";
import { AdminUsersPage } from "@/components/admin/users-page";

export const metadata: Metadata = { title: "Users" };

export default function Page() {
  return <AdminUsersPage />;
}
