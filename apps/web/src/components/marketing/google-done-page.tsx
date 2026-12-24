"use client";
/* (G1) Back from Google, signed in: open the invited workspace if there was one, then go where an email sign-up or log-in
   would (a new owner → /start to pick a plan (with the plan picked on the pricing page), onboarding, or the app / the app
   page they came from). Failed sign-ins never land here: they go back to the login page with ?error=. */
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { isPlanId, safeAppPath } from "@contentbee/shared/rules/sign-in";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function GoogleDonePage() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const ws = params.get("ws");
    const plan = params.get("plan");
    const back = safeAppPath(params.get("next"));
    const isNew = params.get("new") === "1";
    api.auth.googleDone({ workspace: ws && UUID.test(ws) ? ws : undefined }).then(
      (r) => {
        // another person (or a new account) now: nothing read for an earlier session may show
        qc.clear();
        toast(isNew ? (r.next === "/start" ? "Account created with Google. Pick a plan to start your free trial." : "Account created with Google.") : `Welcome back, ${r.name.split(" ")[0]}`);
        router.replace(r.next === "/start" && isPlanId(plan) ? `/start?plan=${plan}` : r.next === "/app" && back ? back : r.next);
      },
      () => setFailed(true),
    );
  }, [params, qc, router]);

  return (
    <main id="main" className="grid min-h-dvh place-items-center px-5">
      <div className="flex max-w-[360px] flex-col items-center gap-4 text-center">
        <Logo />
        {failed ? (
          <div role="alert" className="flex flex-col items-center gap-3">
            <p className="text-[15px] font-semibold">We couldn&apos;t finish signing you in with Google.</p>
            <p className="text-sm text-muted-foreground">Nothing was changed. Try again, or use your email and a password.</p>
            <Button asChild><Link href="/login">Back to log in</Link></Button>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2 text-[15px] text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Signing you in…
          </p>
        )}
      </div>
    </main>
  );
}
