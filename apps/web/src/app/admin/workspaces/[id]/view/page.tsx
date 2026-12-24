import type { Metadata } from "next";
import { AdminViewAs } from "@/components/admin/view-as";

export const metadata: Metadata = { title: "View as customer" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminViewAs id={decodeURIComponent(id)} />;
}
