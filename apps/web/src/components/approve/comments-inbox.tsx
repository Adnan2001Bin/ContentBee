"use client";
/* (R4) Approvals → Comments: new comments on the workspace's own posts (read by the browser extension), each with an
   AI-suggested reply in the brand's voice, or a flag (spam, abusive, or a question ContentBee can't answer) that waits
   for a person. Approve (as suggested or edited), or Skip. A reply goes out ONLY after a person approves it: the
   browser types it under that one comment, then checks it shows. Texts from @contentbee/shared/rules/comments. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, MessageCircle, SkipForward } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/brand/fields";
import { api } from "@/lib/api";
import { useCan, useRegionFmt, useWorkspace } from "@/lib/api/hooks";
import type { CommentView } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import { commentTexts, OPEN_STATUSES } from "@contentbee/shared/rules/comments";

type Show = "open" | "all";
const isOpen = (c: CommentView) => (OPEN_STATUSES as readonly string[]).includes(c.status);
const STATUS: Record<CommentView["status"], { label: string; tone: "ok" | "info" | "warn" | "danger" | "slate" | "ai" }> = {
  new: { label: "New", tone: "info" },
  suggested: { label: "Reply suggested", tone: "ai" },
  flagged: { label: "Needs you", tone: "warn" },
  approved: { label: "Approved", tone: "info" },
  posting: { label: "Going out", tone: "info" },
  replied: { label: "Replied", tone: "ok" },
  failed: { label: "Didn't go out", tone: "danger" },
  skipped: { label: "Skipped", tone: "slate" },
};

/** The number of comments waiting for a person (the tab's count). */
export function useOpenComments(): number {
  const q = useQuery({ queryKey: ["comments"], queryFn: () => api.comments.list() });
  return (q.data?.comments ?? []).filter(isOpen).length;
}

export function CommentsInbox() {
  const q = useQuery({ queryKey: ["comments"], queryFn: () => api.comments.list() });
  const ws = useWorkspace();
  const t = commentTexts(ws.data?.languages.default);
  const [show, setShow] = useState<Show>("open");
  if (q.isError) return <Card pad="lg"><ErrorState title="Comments didn't load" body="Try again in a moment." onRetry={() => void q.refetch()} /></Card>;
  if (!q.data) return <div role="status" aria-busy="true" aria-label="Loading comments"><Skeleton className="h-[320px]" /></div>;
  const all = q.data.comments;
  const list = show === "open" ? all.filter(isOpen) : all;
  return (
    <div className="flex flex-col gap-4" role="region" aria-label={t.title}>
      {!q.data.on && (
        <Alert tone="info" icon={<MessageCircle />}>
          {t.off} <Link href="/app/settings?tab=trends" className="font-semibold underline">Open Settings</Link>
        </Alert>
      )}
      <p className="text-sm text-muted-foreground">{t.never}</p>
      <Segmented label="Show" size="sm" value={show} onChange={setShow} className="w-fit" options={[
        { value: "open", label: `Waiting (${all.filter(isOpen).length})` },
        { value: "all", label: "All" },
      ]} />
      {list.length ? (
        <ul className="flex flex-col gap-3" aria-label="Comments">
          {list.map((c) => <CommentCard key={c.id} c={c} />)}
        </ul>
      ) : (
        <Card pad="lg"><EmptyState title={show === "open" ? "No comments waiting" : "No comments yet"} body={t.empty} /></Card>
      )}
    </div>
  );
}

function CommentCard({ c }: { c: CommentView }) {
  const qc = useQueryClient();
  const fmt = useRegionFmt();
  const ws = useWorkspace();
  const t = commentTexts(ws.data?.languages.default);
  const canApprove = useCan("approve");
  const [text, setText] = useState(c.reply ?? c.suggestion ?? "");
  const done = () => void qc.invalidateQueries({ queryKey: ["comments"] });
  const approve = useMutation({
    mutationFn: () => api.comments.approve(c.id, text.trim() !== (c.suggestion ?? "") || c.status !== "suggested" ? { text: text.trim() } : {}),
    onSuccess: (r) => {
      done();
      toast(r.comment.status === "replied" ? `Replied to ${c.author}` : `Approved: the reply goes out from your browser`, { icon: <Check className="size-4" /> });
    },
    onError: (e) => toast.error(e.message),
  });
  const skip = useMutation({ mutationFn: () => api.comments.skip(c.id), onSuccess: () => { done(); toast(t.skipped); }, onError: (e) => toast.error(e.message) });
  const st = STATUS[c.status];
  const pn = registry.has(c.platform) ? registry.manifest(c.platform).name : c.platform;
  const open = isOpen(c);
  return (
    <li>
      <Card className="flex flex-col gap-3" data-testid="comment-card">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <PlatformIcon id={c.platform} />
            <b className="truncate">{c.author}</b>
            <span className="truncate text-muted-foreground">on “{c.postTitle || pn}”</span>
          </span>
          <span className="flex items-center gap-2">
            {fmt && <span className="text-xs text-muted-foreground">{fmt.when(c.at)}</span>}
            <Badge tone={st.tone}>{st.label}</Badge>
          </span>
        </div>
        <blockquote className="rounded-md bg-sunken px-3 py-2 text-[15px]">{c.text}</blockquote>
        {c.flag && open && <p className="text-sm text-warn-ink" role="note">{t.flagged[c.flag].replace("{platform}", pn)}</p>}
        {c.error && <p className="text-sm text-danger-ink" role="alert">{c.error}</p>}
        {open ? (
          <>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {c.suggestion ? `${t.suggestion}${c.by === "ai" ? " (AI)" : ""}` : "Your reply"}
              <Textarea value={text} rows={2} maxLength={600} onChange={(e) => setText(e.target.value.replace(/[\r\n]+/g, " "))} disabled={!canApprove} aria-label={`Reply to ${c.author}`} />
            </label>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" disabled={!canApprove || skip.isPending} onClick={() => skip.mutate()}><SkipForward aria-hidden />Skip</Button>
              <Button disabled={!canApprove || !text.trim() || approve.isPending} loading={approve.isPending} onClick={() => approve.mutate()}><Check aria-hidden />{text.trim() !== (c.suggestion ?? "") ? "Approve edited reply" : "Approve"}</Button>
            </div>
          </>
        ) : (
          c.reply && <p className="text-sm"><span className="text-muted-foreground">Your reply: </span>“{c.reply}”</p>
        )}
      </Card>
    </li>
  );
}
