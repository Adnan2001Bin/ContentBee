/* (AD2) The admin System health page: the job queues, a week of publishing per platform (from the registry), the paired
   extensions, and error counts from the records the product already keeps. Retry and Remove act on failed jobs only,
   each with a reason and an audit row written first. */
import type { z } from "zod";
import { adminBusinessRepo, withSystem } from "@contentbee/db";
import type { AdminJobsPageSchema, AdminSystemSchema } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import { deviceOutdated } from "@contentbee/shared/rules/browser-route";
import { queueLabel } from "@contentbee/shared/rules/system-queues";
import { HttpError } from "../errors";
import { DEFAULT_BROWSER_CONFIG } from "../services/browser";
import { audited } from "./audit";
import type { AdminDeps, StaffCtx } from "./gate";
import { NO_QUEUES_TEXT, QUEUES_DOWN_TEXT, QueuesDown } from "./queues";
import { PAGE } from "./services";

type System = z.infer<typeof AdminSystemSchema>;
export const HEALTH_DAYS = 7;

export async function system(d: AdminDeps): Promise<System> {
  const now = d.clock.now();
  // extensions say hello in real time, whatever the app's clock says
  const real = (d.services.engine?.leaseClock ?? d.clock).now();
  const queues = d.queues
    ? await d.queues.queues().then(
        (list) => ({ list, note: null }),
        (e: unknown) => {
          if (!(e instanceof QueuesDown)) throw e;
          return { list: null, note: QUEUES_DOWN_TEXT };
        },
      )
    : { list: null, note: NO_QUEUES_TEXT };
  const { health, versions, errors } = await withSystem(d.db, async (s) => ({
    health: await adminBusinessRepo.publishHealth(s, new Date(now.getTime() - HEALTH_DAYS * 864e5)),
    versions: await adminBusinessRepo.extensionVersions(s, real),
    errors: await adminBusinessRepo.errorCounts(s, now),
  }));
  // every platform customers can use (0 included), then anything else the records name
  const known = registry.enabled().map((m) => m.id as string);
  const byId = new Map(health.platforms.map((p) => [p.platform, p]));
  const minVersion = d.services.engine?.browser?.config.minExtensionVersion ?? DEFAULT_BROWSER_CONFIG.minExtensionVersion;
  return {
    at: now.toISOString(),
    queues: queues.list,
    queuesNote: queues.note,
    publishing: {
      days: HEALTH_DAYS,
      platforms: [...known, ...health.platforms.map((p) => p.platform).filter((p) => !known.includes(p))].map((platform) => byId.get(platform) ?? { platform, published: 0, failed: 0 }),
      reasons: health.reasons,
    },
    extension: {
      connected: versions.reduce((n, v) => n + v.connected, 0),
      paired: versions.reduce((n, v) => n + v.paired, 0),
      minVersion,
      versions: versions
        .map((v) => ({ ...v, outdated: deviceOutdated(v.version, minVersion) }))
        .sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true })),
    },
    errors: [
      { id: "failed_posts", ...errors.failed_posts },
      { id: "ai_runs", ...errors.ai_runs },
      { id: "telegram", ...errors.telegram },
      { id: "billing_events", ...errors.billing_events },
    ],
  };
}

function queuesOf(d: AdminDeps) {
  if (!d.queues) throw new HttpError("conflict", NO_QUEUES_TEXT);
  return d.queues;
}

export async function jobs(d: AdminDeps, q: { queue: string; list: "failed" | "stuck"; page: number }): Promise<z.infer<typeof AdminJobsPageSchema>> {
  const r = await queuesOf(d).jobs(q.queue, q.list, q.page, PAGE);
  return { items: r.items, page: q.page, pageSize: PAGE, total: r.total };
}

async function act(d: AdminDeps, c: StaffCtx, b: { queue: string; job: string; reason: string }, action: "job.retried" | "job.removed") {
  const queues = queuesOf(d);
  const job = await queues.failed(b.queue, b.job);
  await audited(
    d, c,
    { permission: "system.manage", action, targetType: "job", targetId: job.id, targetLabel: `${queueLabel(b.queue)}: ${job.name}`, reason: b.reason, detail: { queue: b.queue, job: job.id, attempts: job.attempts, error: job.reason, ...job.refs } },
    () => (action === "job.retried" ? queues.retry(b.queue, b.job) : queues.remove(b.queue, b.job)),
  );
  return { done: true as const };
}
export const retryJob = (d: AdminDeps, c: StaffCtx, b: { queue: string; job: string; reason: string }) => act(d, c, b, "job.retried");
export const removeJob = (d: AdminDeps, c: StaffCtx, b: { queue: string; job: string; reason: string }) => act(d, c, b, "job.removed");
