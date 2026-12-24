"use client";
/* (B11a fix 2) Every main button for a change (Create, Generate next week, Approve, Pause, Save, New campaign, Add
   product, ...) says the same thing while changes are off: the workspace is read-only (its plan ended), has no card yet
   or is suspended, or staff view it as the customer (AD1). It looks off and gives the reason, with "Resubscribe" for an
   owner. Nothing is sent; the server refuses these writes anyway. The signal is useWriteBlock (lib/api/hooks.ts). */
import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isValidElement, useCallback, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan, useStopped, useWorkspace, useWriteBlock } from "@/lib/api/hooks";
import { stoppedPostsText } from "@contentbee/shared/rules/workspace-state";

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

/** What stands next to posts instead of the time they go out, while nothing goes out here ("Nothing goes out until you
 *  resubscribe."). Null: posts go out as planned (also in view as customer: it's the workspace's state, not the viewer's). */
export function useHalt(): string | null {
  const stopped = useStopped();
  const owner = useCan("manage");
  return stopped && stoppedPostsText(stopped, owner);
}

/** `guard(fn)` runs `fn` unless changes are refused here; then it shows why (one toast, not a pile of them). */
export function useWriteGuard() {
  const block = useWriteBlock();
  const fix = useFix();
  const router = useRouter();
  const tell = useCallback(() => {
    if (!block) return;
    // `action` is always given: a message that is still open keeps its old button otherwise
    toast.error(block, { id: TOAST_ID, action: fix ? { label: fix.label, onClick: () => router.push(fix.href) } : undefined });
  }, [block, fix, router]);
  const guard = useCallback(
    <A extends unknown[]>(fn: (...a: A) => void) =>
      (...a: A) => {
        if (block) return tell();
        fn(...a);
      },
    [block, tell],
  );
  return { block, fix, guard, tell };
}

/** A button for a change. While changes are refused here it looks off and says why: in a tooltip, and as a message on a
 *  click or tap. It isn't really `disabled`, so the reason is also there for the keyboard and on a phone. With `asChild`
 *  the link inside isn't followed either. */
export function GuardedButton({ asChild, children, className, ...props }: ButtonProps) {
  const { block, tell } = useWriteGuard();
  if (!block) return <Button {...props} asChild={asChild} className={className}>{children}</Button>;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button {...props} type="button" onClick={tell} disabled={false} loading={false} aria-disabled="true" className={cn(className, "cursor-not-allowed hover:shadow-none active:scale-100 aria-disabled:pointer-events-auto")}>
            {asChild && isValidElement<{ children?: ReactNode }>(children) ? children.props.children : children}
          </Button>
        </TooltipTrigger>
        <TooltipContent collisionPadding={8}>{block}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Fields that save as you type (the Business brain, the approval rules): all of them off while changes are refused here.
 *  Links inside keep working. The banner above every page says why. */
export function GuardedFields({ children }: { children: ReactNode }) {
  const block = useWriteBlock();
  return <fieldset disabled={!!block} className="contents disabled:[&_button]:cursor-not-allowed disabled:[&_button:not(:has(img))]:opacity-45 disabled:[&_textarea]:opacity-50">{children}</fieldset>;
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
