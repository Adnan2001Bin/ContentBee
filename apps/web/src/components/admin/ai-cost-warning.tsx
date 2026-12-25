/* (AD2) Today's AI cost passed a limit from Settings: shown on the Overview and on the AI page. A warning only; the caps
   that stop the AI are set on the server. */
import Link from "next/link";
import { Alert } from "@/components/ui/misc";
import type { AdminOverview } from "@/lib/api/admin-types";
import { fmtCost, fmtDay } from "./ui";
import { useAllowed } from "./use-admin";

type AiAlert = AdminOverview["aiAlerts"][number];

export function AiCostWarning({ alerts, currency, link = true }: { alerts: readonly AiAlert[]; currency: string; link?: boolean }) {
  const canSeeAi = useAllowed("ai.view");
  const canSeeWorkspaces = useAllowed("workspaces.view");
  if (!alerts.length) return null;
  return (
    <Alert
      tone="warn"
      action={
        link && canSeeAi ? (
          <Link href="/admin/ai" className="text-[13px] font-semibold underline underline-offset-2">
            AI usage and cost
          </Link>
        ) : undefined
      }
    >
      <b>AI cost is over the daily limit ({fmtDay(alerts[0].day)}, UTC).</b>
      <ul className="mt-1 text-[13px]">
        {alerts.map((a) => (
          <li key={`${a.scope}-${a.workspaceId ?? ""}`}>
            {a.workspaceId && canSeeWorkspaces ? (
              <Link href={`/admin/workspaces/${encodeURIComponent(a.workspaceId)}`} className="font-semibold underline underline-offset-2">
                {a.name}
              </Link>
            ) : (
              <b>{a.name}</b>
            )}
            : {fmtCost(a.spentUsd, currency)}, limit {fmtCost(a.limitUsd, currency)}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
