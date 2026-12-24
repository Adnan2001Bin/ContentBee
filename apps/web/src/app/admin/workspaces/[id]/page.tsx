import type { Metadata } from "next";
import { AdminWorkspacePage } from "@/components/admin/workspaces-page";

export const metadata: Metadata = { title: "Workspace" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminWorkspacePage id={decodeURIComponent(id)} />;
}
