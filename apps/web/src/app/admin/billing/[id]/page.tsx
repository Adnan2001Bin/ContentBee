import type { Metadata } from "next";
import { AdminSubscriptionPage } from "@/components/admin/billing-pages";

export const metadata: Metadata = { title: "Customer billing" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminSubscriptionPage id={decodeURIComponent(id)} />;
}
