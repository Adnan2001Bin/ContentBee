"use client";
/* (R4) The reach playbook's choices for a post: what it tried (format, first line, carousel, hashtag mix, time, the
   week's experiment), why (short, with its evidence) and how sure (VERIFIED from own results, ESTIMATED from the
   browser's reads or few posts, DEFAULT without evidence). Never a promise of reach. */
import { Rocket } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { NOT_PROMISED, playbookSummary, type PostPlaybook } from "@contentbee/shared/rules/playbook";

const LABEL = { verified: { text: "VERIFIED", tone: "ok" }, estimated: { text: "ESTIMATED", tone: "warn" }, default: { text: "DEFAULT", tone: "neutral" } } as const;

export function PlaybookChoices({ playbook, className }: { playbook: PostPlaybook | null | undefined; className?: string }) {
  const summary = playbookSummary(playbook);
  if (!playbook || !summary) return null;
  return (
    <details className={className} data-testid="playbook">
      <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-ai-ink">
        <Rocket className="size-4 shrink-0" aria-hidden />
        {summary}
      </summary>
      <ul className="mt-2 flex flex-col gap-1.5 text-sm">
        {playbook.choices.map((c, i) => (
          <li key={`${c.kind}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <Badge tone={LABEL[c.label].tone}>{LABEL[c.label].text}</Badge>
            <span><b>{c.what}</b> · <span className="text-muted-foreground">{c.why}</span></span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-muted-foreground">{NOT_PROMISED}</p>
    </details>
  );
}
