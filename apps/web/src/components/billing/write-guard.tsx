"use client";
/* (B11a fix 2) Every create and plan entry (New post, Create, Generate next week, New campaign, Add product, Run
   research again) says the same thing while the workspace is read-only (the plan ended) or has no card yet: the
   server's sentence, with "Resubscribe" for an owner. Nothing is sent; the server refuses these writes anyway. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/misc";
import { useCan, useWorkspace, useWriteBlock } from "@/lib/api/hooks";

const TOAST_ID = "write-block";

/** Where the owner fixes it: the Resubscribe dialog after the plan ended, the plan page before the first card. */
function useFix(): { label: string; href: string } | null {
  const ws = useWorkspace().data;
  const state = ws?.access?.state;
  const owner = useCan("manage");
  // (AD1) a suspended workspace has no fix here: ContentBee support restores it
  if (!owner || ws?.suspended) return null;
  return state === "checkout" ? { label: "Choose a plan", href: "/start" } : { label: "Resubscribe", href: "/app/billing?resubscribe=1" };
}

/** `guard(fn)` runs `fn` unless changes are refused here; then it shows why (one toast, not a pile of them). */
export function useWriteGuard() {
  const block = useWriteBlock();
  const fix = useFix();
  const router = useRouter();
  const tell = useCallback(() => {
    if (!block) return;
    toast.error(block, { id: TOAST_ID, ...(fix ? { action: { label: fix.label, onClick: () => router.push(fix.href) } } : {}) });
  }, [block, fix, router]);
  const guard = useCallback(
    <A extends unknown[]>(fn: (...a: A) => void) =>
      (...a: A) => {
        if (block) return tell();
        fn(...a);
      },
    [block, tell],
  );
  return { block, guard, tell };
}

/** The same sentence as a note at the top of a create page (New post). */
export function WriteBlockNote() {
  const block = useWriteBlock();
  const fix = useFix();
  if (!block) return null;
  return (
    <Alert tone="warn" icon={<Lock aria-hidden />}>
      <span>{block}</span>
      {fix && <> <Link href={fix.href} className="font-semibold underline underline-offset-2">{fix.label}</Link></>}
    </Alert>
  );
}
