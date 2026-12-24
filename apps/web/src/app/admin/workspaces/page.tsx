import type { Metadata } from "next";
import { AdminWorkspacesPage } from "@/components/admin/workspaces-page";

export const metadata: Metadata = { title: "Workspaces" };

export default function Page() {
  return <AdminWorkspacesPage />;
}
