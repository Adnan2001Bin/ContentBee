import type { Metadata } from "next";
import { AccountsPage } from "@/components/publish/accounts-page";

export const metadata: Metadata = { title: "Connected accounts" };

export default function Page() {
  return <AccountsPage />;
}
