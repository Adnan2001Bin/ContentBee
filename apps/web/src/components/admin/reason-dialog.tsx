"use client";
/* (AD1) Every admin change asks why: the reason goes into the admin audit log with who, what and when. The dialog
   keeps the button off until there is a reason (3+ characters, like the server) and shows the server's refusal in place.
   `confirm`: a dangerous change also asks to type a word (the person's email before deleting their account). */
import { useId, useState, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/brand/fields";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { errorText } from "./use-admin";

export type ReasonDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body?: ReactNode;
  action: string;
  danger?: boolean;
  busy?: boolean;
  error?: unknown;
  /** Asks to type this exact text (case-insensitive) before the button turns on. */
  confirm?: { label: string; text: string };
  onSubmit: (reason: string, confirmText: string) => void;
  children?: ReactNode;
  /** The extra fields (children) are filled in well enough to send. */
  canSubmit?: boolean;
  /** A wider dialog (the role editor). */
  wide?: boolean;
};

export function ReasonDialog({ open, onOpenChange, title, body, action, danger, busy, error, confirm, onSubmit, children, canSubmit = true, wide }: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const id = useId();
  const ready = canSubmit && reason.trim().length >= 3 && (!confirm || typed.trim().toLowerCase() === confirm.text.toLowerCase());
  const change = (o: boolean) => {
    if (!o) {
      setReason("");
      setTyped("");
    }
    onOpenChange(o);
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className={wide ? "max-h-[92dvh] overflow-y-auto sm:max-w-2xl" : "max-h-[92dvh] overflow-y-auto sm:max-w-md"}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) onSubmit(reason.trim(), typed.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {body && <DialogDescription asChild><div className="text-sm text-muted-foreground">{body}</div></DialogDescription>}
          </DialogHeader>
          {children}
          <label className="grid gap-1.5" htmlFor={`${id}-reason`}>
            <span className="text-[13px] font-semibold">Reason</span>
            <Textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} placeholder="For example: ticket number, what the customer asked" aria-describedby={`${id}-hint`} className="min-h-[76px] text-sm" autoFocus={!children} />
            <span id={`${id}-hint`} className="text-xs text-muted-foreground">{ADMIN_TEXT.reason}</span>
          </label>
          {confirm && (
            <label className="grid gap-1.5" htmlFor={`${id}-confirm`}>
              <span className="text-[13px] font-semibold">{confirm.label}</span>
              <Input id={`${id}-confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="h-10 text-sm" />
            </label>
          )}
          {error ? (
            <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-tint px-3 py-2 text-[13px] text-ink">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger-ink" aria-hidden />
              {errorText(error)}
            </p>
          ) : null}
          <DialogFooter className="mx-0 mb-0 rounded-none border-0 bg-transparent p-0">
            <Button type="button" variant="ghost" onClick={() => change(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={danger ? "danger" : "primary"} disabled={!ready} loading={busy}>
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
