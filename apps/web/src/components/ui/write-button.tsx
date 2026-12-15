"use client";
/* "Write it" / "Write again" for the text engine (A2): while it writes, the button stays disabled and says
   "Writing… 40%" (the job's progress) instead of a bare spinner, so a 15–20 s wait reads as work, not a hang, and a
   second click can't start another job. */
import { Loader2, Sparkles } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { writingLabel } from "@/lib/writing";
import { Button } from "./button";

export function WriteButton({ writing, pct, children, disabled, ...props }: Omit<ComponentProps<typeof Button>, "loading"> & { writing: boolean; pct: number; children: ReactNode }) {
  return (
    <Button {...props} disabled={disabled || writing} aria-busy={writing || undefined}>
      {writing ? (
        <>
          <Loader2 className="animate-spin" aria-hidden />
          {writingLabel(pct)}
        </>
      ) : (
        <>
          <Sparkles aria-hidden />
          {children}
        </>
      )}
    </Button>
  );
}
