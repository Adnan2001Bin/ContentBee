"use client";
/* (A2) The text engine's caption options for one platform version in one language (decision tx-variants: 3 options, the
   best pre-selected, swap with one tap). Shown in the editor and in approvals; the option in the caption box now is
   marked "In use". */
import { Check, Sparkles } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { optionInUse, optionReason, type CaptionSet } from "@contentbee/shared/rules/captions";

export function CaptionOptions({ set, current, lang, onUse, disabled, label = "Caption options from the AI" }: { set: CaptionSet; current: string; lang: string; onUse: (index: number) => void; disabled?: boolean; label?: string }) {
  const inUse = optionInUse(set, current);
  if (!set.options.length) return null;
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      {set.options.map((o, i) => (
        <div key={i} className={cn("rounded-md border p-3 text-sm", i === inUse ? "border-ink bg-sunken" : "border-line bg-surface")} data-testid="caption-option">
          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
            <b>Option {i + 1}</b>
            {i === set.best && <Badge tone="ai"><Sparkles aria-hidden />Best</Badge>}
            {i === inUse && <Badge tone="ok"><Check aria-hidden />In use</Badge>}
          </div>
          <p lang={lang} dir="auto" className="line-clamp-5 whitespace-pre-line">{o.text}</p>
          <p className="mt-1 text-xs text-muted-foreground">{o.reason.trim() || optionReason(o, i, set.best)}</p>
          {i !== inUse && (
            <Button size="sm" variant="ghost" className="mt-2" disabled={disabled} onClick={() => onUse(i)} aria-label={`Use option ${i + 1}`}>Use this</Button>
          )}
        </div>
      ))}
    </div>
  );
}
