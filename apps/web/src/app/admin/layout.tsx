import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";

/* (AD1) The admin dashboard: staff only (the API answers 404 to everyone else), its own frame, never indexed. */
export const metadata: Metadata = { title: { default: "Admin", template: "%s · Admin · ContentBee" }, robots: { index: false, follow: false } };

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <AdminShell>{children}</AdminShell>;
}
