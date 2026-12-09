import type { Metadata } from "next";
import { ApprovalsPage } from "@/components/approve/approvals-page";

export const metadata: Metadata = { title: "Approvals" };

export default function Page() {
  return <ApprovalsPage />;
}
