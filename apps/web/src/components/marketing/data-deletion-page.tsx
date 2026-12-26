"use client";
/* The status of a data-deletion request a platform sent us (Meta links people here with ?code=…; security.md §7).
   It shows only the state and dates, never which accounts. */
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Logo } from "@/components/ui/misc";
import { BRAND } from "@contentbee/shared/brand";

type Status = { code: string; status: "received" | "done"; receivedAt: string; completedAt: string | null };

export function DataDeletionPage() {
  const code = useSearchParams().get("code") ?? "";
  const valid = /^[A-F0-9]{18}$/.test(code);
  const q = useQuery({
    queryKey: ["data-deletion", code],
    enabled: valid,
    retry: false,
    queryFn: async (): Promise<Status> => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL ?? ""}/v1/public/data-deletion/${code}`);
      if (!res.ok) throw new Error(res.status === 404 ? "unknown" : "unavailable");
      return (await res.json()) as Status;
    },
  });
  const date = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" }).format(new Date(iso));

  return (
    <div className="flex min-h-dvh flex-col px-5 py-4 md:px-10 md:py-6">
      <header>
        <Link href="/" aria-label={`${BRAND.name} home`}>
          <Logo />
        </Link>
      </header>
      <main id="main" className="flex flex-1 items-start justify-center py-10 md:items-center">
        <div className="w-full max-w-[460px]">
          <h1 className="font-display text-[30px] leading-[34px] font-bold tracking-[-0.025em]">Data deletion request</h1>
          {valid && <p className="mt-2 text-sm text-muted-foreground">Confirmation code <b className="font-mono text-ink">{code}</b></p>}
          {!valid || q.error?.message === "unknown" ? (
            <Note tone="danger" icon={<CircleAlert className="mt-0.5 size-[18px] shrink-0 text-danger-ink" aria-hidden />}>
              <b>We don&apos;t know this confirmation code.</b> Check the link you were given, or write to us and we&apos;ll help.
            </Note>
          ) : q.isError ? (
            <Note tone="danger" icon={<CircleAlert className="mt-0.5 size-[18px] shrink-0 text-danger-ink" aria-hidden />}>
              <b>We couldn&apos;t look this up right now.</b> Please try again in a few minutes.
            </Note>
          ) : !q.data ? (
            <p className="mt-6 text-sm text-muted-foreground" role="status">Looking up your request…</p>
          ) : q.data.status === "done" ? (
            <Note tone="ok" icon={<CircleCheck className="mt-0.5 size-[18px] shrink-0 text-ok-ink" aria-hidden />}>
              <b>Done.</b> We disconnected the accounts this login connected and deleted their access and the data we read from them
              {q.data.completedAt ? ` on ${date(q.data.completedAt)}` : ""}. Posts a business wrote in {BRAND.name} stay with that business.
            </Note>
          ) : (
            <Note tone="wait" icon={<Clock className="mt-0.5 size-[18px] shrink-0 text-muted-foreground" aria-hidden />}>
              <b>Received {date(q.data.receivedAt)}.</b> We are deleting the data now.
            </Note>
          )}
        </div>
      </main>
    </div>
  );
}

function Note({ tone, icon, children }: { tone: "ok" | "danger" | "wait"; icon: React.ReactNode; children: React.ReactNode }) {
  const bg = tone === "ok" ? "bg-ok-tint" : tone === "danger" ? "bg-danger-tint" : "bg-sunken";
  return (
    <div className={`mt-6 flex items-start gap-3 rounded-md ${bg} px-3.5 py-3 text-sm`} role={tone === "danger" ? "alert" : "status"}>
      {icon}
      <p>{children}</p>
    </div>
  );
}
