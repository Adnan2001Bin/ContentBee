"use client";
/* (AD2) System health: the background job queues (waiting, running, set for later, failed, stuck), a queue's failed or
   stuck jobs with their error's first line, a week of publishing per platform (names from the registry), the browsers the
   extension is connected in, and error counts from the product's own records. Staff who may manage it can run a failed
   job again or remove it, each with a reason. Jobs show ids only, never what customers wrote. */
import { RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import type { AdminJob, AdminQueue, AdminSystem, JobList } from "@/lib/api/admin-types";
import { JOB_REF_LABELS, queueLabel, STUCK_RUNNING_MS, STUCK_WAITING_MS, SYSTEM_QUEUES } from "@contentbee/shared/rules/system-queues";
import { Allowed } from "./admin-shell";
import { ReasonDialog } from "./reason-dialog";
import { AdminHeader, DataTable, fmtDateTime, fmtNumber, Pager, Section, SkeletonRows } from "./ui";
import { allowed, useAdminChange, useAdminJobs, useAdminMe, useAdminSystem } from "./use-admin";
import { platformName } from "./workspaces-page";

export function AdminSystemPage() {
  return (
    <Allowed permission="system.view">
      <System />
    </Allowed>
  );
}

type OpenList = { queue: string; list: JobList };

function System() {
  const q = useAdminSystem();
  const [open, setOpen] = useState<OpenList | null>(null);
  return (
    <>
      <AdminHeader
        title="System health"
        sub={q.data ? `As of ${fmtDateTime(q.data.at)}` : "Background work, publishing and the browser extension."}
        actions={
          <Button variant="ghost" onClick={() => void q.refetch()} loading={q.isFetching && !q.isPending}>
            <RefreshCw aria-hidden />
            Refresh
          </Button>
        }
      />
      {q.isPending ? (
        <SkeletonRows rows={10} />
      ) : q.isError ? (
        <ErrorState body={q.error.message} onRetry={() => q.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          <Queues s={q.data} onOpen={setOpen} />
          {open && <Jobs key={`${open.queue}-${open.list}`} {...open} onClose={() => setOpen(null)} />}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Publishing p={q.data.publishing} />
            <div className="flex flex-col gap-4">
              <Extension e={q.data.extension} />
              <Errors list={q.data.errors} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const minutes = (ms: number) => Math.round(ms / 60_000);

function Queues({ s, onOpen }: { s: AdminSystem; onOpen: (o: OpenList) => void }) {
  if (!s.queues) return <Alert tone="warn">{s.queuesNote ?? "The job queues can't be read right now."}</Alert>;
  const count = (q: AdminQueue, list: JobList) =>
    q[list] > 0 ? (
      <Button size="sm" variant="danger-ghost" onClick={() => onOpen({ queue: q.name, list })} aria-label={`Show ${q[list]} ${list} in ${q.label}`}>
        {fmtNumber(q[list])}
      </Button>
    ) : (
      <span className="px-3 text-muted-foreground">0</span>
    );
  return (
    <div>
      <DataTable label="Background work" head={["Queue", "Waiting", "Running", "Set for later", "Failed", "Stuck", "Oldest waiting since"]} minWidth={860}>
        {s.queues.map((q) => (
          <tr key={q.name}>
            <td>
              <b>{q.label}</b>
              <div className="text-xs text-muted-foreground">{SYSTEM_QUEUES.find((x) => x.name === q.name)?.what}</div>
            </td>
            <td className="tabular-nums">{fmtNumber(q.waiting)}</td>
            <td className="tabular-nums">{fmtNumber(q.active)}</td>
            <td className="tabular-nums">{fmtNumber(q.delayed)}</td>
            <td className="tabular-nums">{count(q, "failed")}</td>
            <td className="tabular-nums">{count(q, "stuck")}</td>
            <td className="whitespace-nowrap">{q.oldestWaitingAt ? fmtDateTime(q.oldestWaitingAt) : <span className="text-muted-foreground">—</span>}</td>
          </tr>
        ))}
      </DataTable>
      <p className="mt-2 text-xs text-muted-foreground">
        Stuck: ready to run for more than {minutes(STUCK_WAITING_MS)} minutes, or running for more than {minutes(STUCK_RUNNING_MS)}.
      </p>
    </div>
  );
}

/* ---------- one queue's jobs ---------- */

function Jobs({ queue, list, onClose }: OpenList & { onClose: () => void }) {
  const me = useAdminMe().data;
  const [page, setPage] = useState(1);
  const [act, setAct] = useState<{ job: AdminJob; what: "retry" | "remove" } | null>(null);
  const q = useAdminJobs({ queue, list, page });
  const manage = allowed(me, "system.manage") && list === "failed";
  const seeWorkspaces = allowed(me, "workspaces.view");
  return (
    <Section
      title={`${list === "failed" ? "Failed" : "Stuck"} jobs: ${queueLabel(queue)}`}
      aside={
        <Button size="icon-sm" variant="quiet" onClick={onClose} aria-label="Close the list">
          <X aria-hidden />
        </Button>
      }
    >
      {list === "stuck" && <p className="mb-3 text-[13px] text-muted-foreground">These are still in the queue, so they can&apos;t be run again from here. If the list keeps growing, no worker is taking them.</p>}
      {q.isPending ? (
        <SkeletonRows rows={3} />
      ) : q.isError ? (
        <ErrorState body={q.error.message} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <p role="status" className="text-[13px] text-muted-foreground">None any more.</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {q.data.items.map((j) => (
              <li key={j.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-[13px] first:pt-0 last:pb-0" data-testid={`job-${j.id}`}>
                <div className="min-w-0 flex-[1_1_20rem]">
                  <p className="break-words">{j.reason}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {j.name} · {list === "failed" ? "failed" : "since"} {fmtDateTime(j.at ?? j.createdAt)} · {fmtNumber(j.attempts)} {j.attempts === 1 ? "try" : "tries"} · job <code className="break-all">{j.id}</code>
                  </p>
                  {Object.keys(j.refs).length > 0 && (
                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      {Object.entries(j.refs).map(([k, v]) => (
                        <span key={k}>
                          {JOB_REF_LABELS[k] ?? k}:{" "}
                          {k === "workspaceId" && seeWorkspaces ? (
                            <Link href={`/admin/workspaces/${encodeURIComponent(v)}`} className="underline underline-offset-2">
                              {v}
                            </Link>
                          ) : (
                            <code className="break-all">{v}</code>
                          )}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
                {manage && (
                  <span className="flex gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => setAct({ job: j, what: "retry" })}>
                      <RotateCcw aria-hidden />
                      Run again
                    </Button>
                    <Button size="sm" variant="danger-ghost" onClick={() => setAct({ job: j, what: "remove" })}>
                      <Trash2 aria-hidden />
                      Remove
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
      {act && <JobDialog {...act} onClose={() => setAct(null)} />}
    </Section>
  );
}

function JobDialog({ job, what, onClose }: { job: AdminJob; what: "retry" | "remove"; onClose: () => void }) {
  const retry = what === "retry";
  const go = useAdminChange((reason: string) => (retry ? api.admin.retryJob : api.admin.removeJob)({ queue: job.queue, job: job.id, reason }), { done: retry ? "It runs again now." : "Removed.", onDone: onClose });
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={retry ? "Run this job again?" : "Remove this job?"}
      body={
        <>
          <p className="mb-2 break-words">
            {queueLabel(job.queue)}: {job.reason}
          </p>
          <p>{retry ? "Work that already finished isn't repeated: a post that went out isn't posted twice." : "It leaves the list and never runs again. What it was for stays as it is now."}</p>
        </>
      }
      action={retry ? "Run again" : "Remove job"}
      danger={!retry}
      busy={go.isPending}
      error={go.error}
      onSubmit={(r) => go.mutate(r)}
    />
  );
}

/* ---------- publishing, extension, errors ---------- */

const th = "px-4 py-2 font-semibold";
const td = "px-4 py-2 tabular-nums";

function Publishing({ p }: { p: AdminSystem["publishing"] }) {
  return (
    <Section title={`Publishing, ${p.days} days`} pad={false}>
      <table className="w-full text-left text-[13px]">
        <caption className="sr-only">Posts published and failed by platform, {p.days} days</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={th}>Platform</th>
            <th scope="col" className={th}>Published</th>
            <th scope="col" className={th}>Failed</th>
          </tr>
        </thead>
        <tbody>
          {p.platforms.map((x) => (
            <tr key={x.platform} className="border-t border-line">
              <th scope="row" className="px-4 py-2 font-medium">{platformName(x.platform)}</th>
              <td className={td}>{fmtNumber(x.published)}</td>
              <td className={td}>
                {fmtNumber(x.failed)}
                {x.failed > 0 && <span className="ml-1.5 text-xs text-muted-foreground">({Math.round((x.failed / (x.failed + x.published)) * 100)}%)</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-line px-4 py-3 text-[13px]">
        <h3 className="mb-1.5 font-semibold">Why posts failed</h3>
        {p.reasons.length === 0 ? (
          <p className="text-muted-foreground">No post failed.</p>
        ) : (
          <ul className="grid gap-1.5">
            {p.reasons.map((r) => (
              <li key={r.note} className="flex justify-between gap-3">
                <span className="min-w-0 break-words">{r.note || "No reason given."}</span>
                <b className="tabular-nums">{fmtNumber(r.n)}</b>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

function Extension({ e }: { e: AdminSystem["extension"] }) {
  return (
    <Section title="Browser extension" pad={false}>
      <p className="px-4 py-3 text-[13px]">
        <b className="tabular-nums">{fmtNumber(e.connected)}</b> of {fmtNumber(e.paired)} paired {e.paired === 1 ? "browser is" : "browsers are"} connected now. <span className="text-muted-foreground">Versions before {e.minVersion} must update.</span>
      </p>
      {e.versions.length > 0 && (
        <table className="w-full border-t border-line text-left text-[13px]">
          <caption className="sr-only">Extension versions</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={th}>Version</th>
              <th scope="col" className={th}>Paired</th>
              <th scope="col" className={th}>Connected now</th>
            </tr>
          </thead>
          <tbody>
            {e.versions.map((v) => (
              <tr key={v.version} className="border-t border-line">
                <th scope="row" className="px-4 py-2 font-medium">
                  <span className="flex flex-wrap items-center gap-2">
                    {v.version || "Unknown"}
                    {v.outdated && <Badge tone="warn">Too old</Badge>}
                  </span>
                </th>
                <td className={td}>{fmtNumber(v.paired)}</td>
                <td className={td}>{fmtNumber(v.connected)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

const ERROR_LABELS: Record<AdminSystem["errors"][number]["id"], string> = {
  failed_posts: "Posts that failed",
  ai_runs: "AI jobs that failed",
  telegram: "Telegram messages that weren't handled",
  billing_events: "Payment messages that weren't handled",
};

function Errors({ list }: { list: AdminSystem["errors"] }) {
  return (
    <Section title="Errors" pad={false}>
      <table className="w-full text-left text-[13px]">
        <caption className="sr-only">Error counts</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={th}>What</th>
            <th scope="col" className={th}>24 hours</th>
            <th scope="col" className={th}>7 days</th>
          </tr>
        </thead>
        <tbody>
          {list.map((e) => (
            <tr key={e.id} className="border-t border-line">
              <th scope="row" className="px-4 py-2 font-medium">{ERROR_LABELS[e.id]}</th>
              <td className={td}>{fmtNumber(e.d1)}</td>
              <td className={td}>{fmtNumber(e.d7)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}
