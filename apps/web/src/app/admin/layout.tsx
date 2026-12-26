import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { BRAND } from "@contentbee/shared/brand";

/* (AD1) The admin dashboard: staff only (the API answers 404 to everyone else), its own frame, never indexed. */
export const metadata: Metadata = { title: { default: "Admin", template: `%s · Admin · ${BRAND.name}` }, robots: { index: false, follow: false } };

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <AdminShell>{children}</AdminShell>;
}
