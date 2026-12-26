"use client";
/* (A9) The learning loop on the Analytics page: the lessons ContentBee learned from the team's edits and rejections
   (each with its evidence and Undo / Bring it back), the weekly report's lines in the app (the same lines as the PDF
   and Telegram), and an insight's explanation (labelled: the AI's words, checked by code, or code's own). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenCheck, FileText, PenLine, RefreshCw, Sparkles, ThumbsDown, Undo2 } from "lucide-react";
import { cn } from "cn";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useKind } from "@/lib/kind";
import { BRAND } from "@contentbee/shared/brand";
import type { RegionFmt } from "@contentbee/shared/rules/region";
import type { InsightExplanation, Lesson } from "@contentbee/shared/types";

/** Who wrote an explanation or a lesson, in words. */
export const byText = (by: "ai" | "rules") => (by === "ai" ? "Written by the AI, checked by code" : "Written by code from your numbers");

/** An insight's explanation (the cards and the Why? drawer). */
export function Explanation({ e, compact = false }: { e: InsightExplanation | null | undefined; compact?: boolean }) {
  if (!e?.text) return null;
  return (
    <div className={cn(compact ? "mt-1.5 text-xs text-ink-2" : "rounded-md border border-line p-3.5")} data-testid="insight-explanation">
      {!compact && <b className="flex items-center gap-1.5"><Sparkles className="size-4 text-ai-ink" aria-hidden />What this means</b>}
      <p className={cn(!compact && "mt-1")}>{e.text}</p>
      <span className="mt-1 block text-[11px] text-muted-foreground">{byText(e.by)}</span>
    </div>
  );
}

/** "Refresh": runs the learning loop now (the AI's job, or code's rules when the AI is off). */
export function useLearn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.analytics.learn(),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["analytics"] });
      void qc.invalidateQueries({ queryKey: ["audit"] });
      toast(r.added ? `Learned ${r.added === 1 ? "1 new lesson" : `${r.added} new lessons`}` : "Up to date", { description: r.explained ? `${r.explained === 1 ? "1 insight" : `${r.explained} insights`} explained` : undefined, icon: <RefreshCw className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
}

const AREA: Record<Exclude<Lesson["area"], "product">, string> = { caption: "Captions", topic: "Topics", timing: "Timing", format: "Formats", image: "Images", offer: "Prices and offers" };

export function LessonsCard({ lessons, fmt }: { lessons: Lesson[]; fmt: RegionFmt }) {
  const qc = useQueryClient();
  const { name } = useKind().words;
  const [open, setOpen] = useState<string | null>(null);
  const undo = useMutation({
    mutationFn: (a: { id: string; undone: boolean }) => api.analytics.undoLesson(a.id, a.undone),
    onSuccess: (l) => {
      void qc.invalidateQueries({ queryKey: ["analytics"] });
      void qc.invalidateQueries({ queryKey: ["audit"] });
      toast(l.undone ? `Undone: ${l.text}` : `Back in use: ${l.text}`, { icon: <Undo2 className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  const shown = lessons.find((l) => l.id === open) ?? null;
  return (
    <Card pad="lg" role="region" aria-labelledby="lessons-h" className="flex flex-col gap-3">
      <div>
        <h2 id="lessons-h" className="text-[17px] font-semibold">What {BRAND.name} learned from your team</h2>
        <p className="text-sm text-muted-foreground">From your edits of the AI&apos;s captions and the posts you sent back. Undo one and the next plan and captions stop following it.</p>
      </div>
      {lessons.length ? (
        <ul className="flex flex-col gap-2.5" aria-label="Lessons">
          {lessons.map((l) => (
            <li key={l.id} className={cn("rounded-md border border-line p-3", l.undone && "bg-sunken")} data-testid="lesson">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5"><Badge tone={l.undone ? "neutral" : "ai"}>{l.area === "product" ? name : AREA[l.area]}</Badge>{l.undone && <Badge tone="neutral">Undone</Badge>}</span>
                <span className="flex gap-1">
                  <Button size="sm" variant="quiet" onClick={() => setOpen(l.id)} aria-label={`Evidence: ${l.text}`}>Evidence</Button>
                  <Button size="sm" variant="quiet" loading={undo.isPending && undo.variables?.id === l.id} onClick={() => undo.mutate({ id: l.id, undone: !l.undone })} aria-label={`${l.undone ? "Bring back" : "Undo"}: ${l.text}`}><Undo2 aria-hidden />{l.undone ? "Bring it back" : "Undo"}</Button>
                </span>
              </div>
              <b className={cn("mt-1.5 block text-sm", l.undone && "text-muted-foreground line-through")}>{l.text}</b>
              <span className="mt-1 block text-xs text-muted-foreground">{l.summary} · {byText(l.by)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing yet. When your team edits the AI&apos;s captions or sends posts back for the same reason twice, {BRAND.name} learns from it here.</p>
      )}
      <Sheet open={!!shown} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent side="right" className="w-full gap-0 p-0 data-[side=right]:sm:max-w-[460px]">
          {shown && (
            <>
              <SheetHeader className="border-b border-line p-5">
                <span className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Evidence</span>
                <SheetTitle className="text-lg">{shown.text}</SheetTitle>
                <SheetDescription>{shown.summary}. {byText(shown.by)}.</SheetDescription>
              </SheetHeader>
              <ol className="flex flex-1 flex-col gap-3 overflow-y-auto p-5 text-sm">
                {shown.evidence.map((e, i) => (
                  <li key={i} className="rounded-md bg-sunken p-3.5">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">{e.kind === "edit" ? <PenLine className="size-3.5" aria-hidden /> : <ThumbsDown className="size-3.5" aria-hidden />}{fmt.when(e.at)}</div>
                    <b className="mt-1 block">{e.title}</b>
                    <p className="mt-0.5">{e.detail}</p>
                    {e.before && e.after && (
                      <div className="mt-2 grid gap-2">
                        <div><span className="text-xs font-semibold text-muted-foreground">The AI wrote</span><p className="mt-0.5 whitespace-pre-line line-through decoration-ink-3/50">{e.before}</p></div>
                        <div><span className="text-xs font-semibold text-muted-foreground">Your team changed it to</span><p className="mt-0.5 whitespace-pre-line">{e.after}</p></div>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
              <SheetFooter className="flex-row justify-end gap-2 border-t border-line p-4">
                <Button variant={shown.undone ? "ink" : "ghost"} loading={undo.isPending} onClick={() => undo.mutate({ id: shown.id, undone: !shown.undone })}><Undo2 aria-hidden />{shown.undone ? "Bring it back" : "Undo this lesson"}</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </Card>
  );
}

/** The weekly report's lines in the app (the PDF and Telegram say the same). */
export function WeeklyReportCard({ onPdf, pdfBusy }: { onPdf: () => void; pdfBusy: boolean }) {
  const q = useQuery({ queryKey: ["analytics", "weekly-report"], queryFn: api.analytics.weeklyReport });
  return (
    <Card pad="lg" role="region" aria-labelledby="weekly-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 id="weekly-h" className="text-[17px] font-semibold">Weekly report</h2><p className="text-sm text-muted-foreground">{q.data?.title ?? "Your last 7 days"}</p></div>
        <Button size="sm" variant="ghost" disabled={pdfBusy} onClick={onPdf}><FileText aria-hidden />PDF</Button>
      </div>
      {q.isLoading ? <Skeleton className="h-28" /> : q.data?.lines.length ? (
        <ul className="flex flex-col gap-1.5 text-sm" aria-label="Weekly report" data-testid="weekly-report">
          {q.data.lines.map((l) => <li key={l}>{l}</li>)}
        </ul>
      ) : <p className="flex items-center gap-2 text-sm text-muted-foreground"><BookOpenCheck className="size-4" aria-hidden />The first report comes after your first full week.</p>}
    </Card>
  );
}
