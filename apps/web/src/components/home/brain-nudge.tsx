"use client";
/* The compact business brain card on Home (owner 2026-12-24): only while something is missing (tone, products, a connected
   account or Telegram) and this person can add it (nobody can while the workspace is read-only). It can be hidden for a
   week, and goes away by itself once everything is filled. A workspace without posts shows the setup checklist instead,
   which lists the same things. */
import { Plus, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { BrainMark } from "@/components/brand/brain-card";
import { Button } from "@/components/ui/button";
import { Meter } from "@/components/ui/misc";
import { useAccounts, useMe, useMembers, useProducts, useWorkspace, useWriteBlock } from "@/lib/api/hooks";
import { workspaceBrain, type BrainRow } from "@/lib/brain";
import { can } from "@contentbee/shared/rules/roles";

const HIDE_DAYS = 7;
const MAX_LINKS = 3;
const hideKey = (workspaceId: string) => `cb:brain-hidden:${workspaceId}`;

/** Hidden from this browser less than a week ago (blocked storage: never hidden). */
function isHidden(workspaceId: string): boolean {
  try {
    const at = Number(localStorage.getItem(hideKey(workspaceId)));
    return at > 0 && Date.now() - at < HIDE_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

export function BrainNudge() {
  const ws = useWorkspace().data;
  const products = useProducts().data;
  const accounts = useAccounts().data;
  const members = useMembers().data;
  const role = useMe().data?.role;
  const blocked = !!useWriteBlock();
  // all of it, or nothing: a list that didn't load isn't an empty one
  if (blocked || !ws || !products || !accounts || !members) return null;
  const { pct, missing } = workspaceBrain(ws, products, accounts, members);
  const mine = missing.filter((r) => can(role, r.needs)).slice(0, MAX_LINKS);
  if (!mine.length) return null;
  return <NudgeCard key={ws.id} workspaceId={ws.id} pct={pct} rows={mine} />;
}

function NudgeCard({ workspaceId, pct, rows }: { workspaceId: string; pct: number; rows: BrainRow[] }) {
  // (only drawn once the data is there, so never on the server: storage can be read right away)
  const [hidden, setHidden] = useState(() => isHidden(workspaceId));
  if (hidden) return null;
  const hide = () => {
    try {
      localStorage.setItem(hideKey(workspaceId), String(Date.now()));
    } catch {
      // blocked storage: hidden until the page is opened again
    }
    setHidden(true);
  };
  const title = `Your business brain is ${pct}% ready`;
  return (
    <section aria-label={title} className="mb-4 flex items-start gap-3 rounded-xl border border-line bg-surface p-4 shadow-sm md:px-5">
      <BrainMark />
      <div className="min-w-0 flex-1">
        <h2 className="type-card-title">{title}</h2>
        <Meter value={Math.max(pct, 4)} label="Business brain ready" className="mt-2 h-1.5 max-w-[360px]" />
        <div className="mt-3 flex flex-wrap gap-2">
          {rows.map((r) => (
            <Button key={r.id} asChild variant="ghost" size="sm">
              <Link href={r.href}><Plus aria-hidden />{r.add}</Link>
            </Button>
          ))}
        </div>
      </div>
      <Button variant="quiet" size="icon-sm" className="-mt-1 -mr-1.5 shrink-0" onClick={hide} aria-label={`Hide for ${HIDE_DAYS} days`} title={`Hide for ${HIDE_DAYS} days`}>
        <X aria-hidden />
      </Button>
    </section>
  );
}
