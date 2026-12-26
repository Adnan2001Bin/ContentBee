"use client";
/* (G1) Settings → Your login: how this person logs in (about them, not the workspace, so every role can use it).
   A password and/or Google. A Google-only person sets a password through the reset email (the same link as "Forgot
   password?"); Google can be removed only while a password exists, so nobody is ever locked out. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Mail } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { GoogleMark } from "@/components/marketing/auth-page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { Section } from "./settings-page";
import { BRAND } from "@contentbee/shared/brand";

export function LoginTab() {
  const qc = useQueryClient();
  const logins = useQuery({ queryKey: ["auth", "logins"], queryFn: api.auth.logins });
  const [confirm, setConfirm] = useState(false);
  const setPassword = useMutation({
    mutationFn: (email: string) => api.auth.sendLink(email),
    onSuccess: (r) => toast("Check your email", { description: `We sent a link to ${r.sentTo}. Open it to set your password.` }),
    onError: (e) => toast.error(e.message),
  });
  const unlink = useMutation({
    mutationFn: api.auth.unlinkGoogle,
    onSuccess: (r) => {
      qc.setQueryData(["auth", "logins"], r);
      setConfirm(false);
      toast("Google removed from your login", { description: "Log in with your email and password from now on." });
    },
    onError: (e) => toast.error(e.message),
  });

  const sub = `How you log in to ${BRAND.name}. This is about you, not the workspace.`;
  if (logins.isError) return <Section title="Your login" sub={sub}><ErrorState title="We couldn't load your login" body="Nothing was changed." onRetry={() => void logins.refetch()} /></Section>;
  if (!logins.data) return <Section title="Your login" sub={sub}><Skeleton className="h-28" /></Section>;
  const l = logins.data;

  return (
    <Section title="Your login" sub={sub}>
      <p className="flex items-center gap-2 text-sm"><Mail className="size-4 text-muted-foreground" aria-hidden />Email <b className="font-semibold">{l.email}</b></p>
      <ul aria-label="Ways to log in" className="flex flex-col divide-y divide-line rounded-md border border-line">
        <li className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="login-password">
          <KeyRound className="size-5 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Password</p>
            <p className="text-xs text-muted-foreground">{l.password ? "Log in with your email and password." : "No password yet. We email you a link to set one (the same link as “Forgot password?”)."}</p>
          </div>
          {l.password ? <Badge tone="ok" dot>Set</Badge> : <Button size="sm" variant="ghost" loading={setPassword.isPending} onClick={() => setPassword.mutate(l.email)}>Set a password</Button>}
        </li>
        {(l.google || l.googleOn) && (
          <li className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="login-google">
            <GoogleMark />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Google</p>
              <p className="text-xs text-muted-foreground">
                {l.google ? "Signed in with Google: “Continue with Google” on the login page logs you in." : "Not linked. Log out, then use “Continue with Google” with this email to add it."}
              </p>
            </div>
            {l.google ? (
              <>
                <Badge tone="ok" dot>Signed in with Google</Badge>
                <Button size="sm" variant="ghost" disabled={!l.password} title={l.password ? undefined : "Set a password first, so you can still log in."} onClick={() => setConfirm(true)}>Remove Google</Button>
                {!l.password && <p className="w-full text-xs text-muted-foreground">To remove Google, set a password first, so you can still log in.</p>}
              </>
            ) : (
              <Badge tone="neutral">Not linked</Badge>
            )}
          </li>
        )}
      </ul>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Remove Google from your login?</DialogTitle>
            <DialogDescription>You&apos;ll log in with {l.email} and your password. You can add Google again later by continuing with Google on the login page.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            <Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate()}>Remove Google</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
