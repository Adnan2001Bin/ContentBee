"use client";
/* (R0, owner decision 2026-12-22) One tap after a miss: a browser post whose waiting time ended because no browser was
   online (nothing was posted) offers "Post now" (it waits for the browser again, with a fresh waiting time), "Move to
   the next good time" (the best free hour at least 1 h ahead) or "Skip" (off the schedule, kept as a draft). Used by
   the Queue's failed card and the post sheet; Telegram offers the same three. Words from the browser texts. */
import { useMutation } from "@tanstack/react-query";
import { CalendarClock, Play, SkipForward } from "lucide-react";
import { toast } from "sonner";
import { GuardedButton } from "@/components/billing/write-guard";
import { api } from "@/lib/api";
import { useRegionFmt, useWorkspace } from "@/lib/api/hooks";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";
import type { ContentItem, PublishJob } from "@contentbee/shared/types";

type Choice = "post_now" | "next_time" | "skip";

/** The post's failed jobs, when every one of them missed its time for want of a browser (else none). */
export function missedOf(p: Pick<ContentItem, "id" | "status">, jobs: PublishJob[]): PublishJob[] {
  if (p.status !== "failed") return [];
  const failed = jobs.filter((j) => j.postId === p.id && j.state === "failed");
  return failed.length && failed.every((j) => j.browserMissed) ? failed : [];
}

export function MissedChoices({ p, onDone }: { p: ContentItem; onDone: () => void }) {
  const ws = useWorkspace();
  const fmt = useRegionFmt();
  const t = browserTexts(ws.data?.languages.default).missed;
  const choose = useMutation({
    mutationFn: (choice: Choice) => api.publishing.missed(p.id, choice),
    onSuccess: (r, choice) => {
      onDone();
      const said = choice === "post_now" ? t.postNowDone : choice === "next_time" ? t.movedDone : t.skippedDone;
      toast(fill(said, { title: r.post.title, time: fmt ? fmt.when(r.post.scheduledAt) : r.post.scheduledAt }));
    },
    onError: (e) => toast.error(e.message),
  });
  const busy = (c: Choice) => choose.isPending && choose.variables === c;
  return (
    <div className="flex w-full flex-col gap-2 rounded-md border border-line bg-warn-tint/40 p-3" data-testid="missed-choices">
      <p className="text-sm font-semibold">{t.title}</p>
      <p className="text-sm text-muted-foreground">{t.help}</p>
      <div className="flex flex-wrap gap-2">
        <GuardedButton size="sm" onClick={() => choose.mutate("post_now")} loading={busy("post_now")} disabled={choose.isPending}><Play aria-hidden />{t.postNow}</GuardedButton>
        <GuardedButton size="sm" variant="ghost" onClick={() => choose.mutate("next_time")} loading={busy("next_time")} disabled={choose.isPending}><CalendarClock aria-hidden />{t.nextTime}</GuardedButton>
        <GuardedButton size="sm" variant="quiet" onClick={() => choose.mutate("skip")} loading={busy("skip")} disabled={choose.isPending}><SkipForward aria-hidden />{t.skip}</GuardedButton>
      </div>
    </div>
  );
}
