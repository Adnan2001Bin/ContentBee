"use client";
/* Set a new password from the emailed link (/reset-password?token=…). The server checks the same rules shown here,
   ends every other session, and the link works once. */
import { useMutation } from "@tanstack/react-query";
import { CircleAlert, CircleCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Logo } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { BRAND } from "@contentbee/shared/brand";
import { PASSWORD_MIN, passwordProblem } from "@contentbee/shared/rules/password";

export function ResetPasswordPage() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const linkBroken = !!params.get("error") || !token;
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const id = useId();
  const reset = useMutation({ mutationFn: () => api.auth.resetPassword({ token, password: pw }) });

  useEffect(() => {
    document.title = `Set a new password · ${BRAND.name}`;
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(pw);
    setErr(problem);
    if (!problem) reset.mutate();
  };

  return (
    <div className="flex min-h-dvh flex-col px-5 py-4 md:px-10 md:py-6">
      <header>
        <Link href="/" aria-label={`${BRAND.name} home`}>
          <Logo />
        </Link>
      </header>
      <main id="main" className="flex flex-1 items-start justify-center py-10 md:items-center">
        <div className="w-full max-w-[400px]">
          <h1 className="font-display text-[30px] leading-[34px] font-bold tracking-[-0.025em]">Set a new password</h1>
          {reset.isSuccess ? (
            <div className="mt-6 flex items-start gap-3 rounded-md bg-ok-tint px-3.5 py-3 text-sm" role="status" data-testid="reset-done">
              <CircleCheck className="mt-0.5 size-[18px] shrink-0 text-ok-ink" aria-hidden />
              <p>
                <b>Your password is changed.</b> You were signed out everywhere else. <Link href="/login" className="font-semibold text-brand-text underline">Log in</Link>
              </p>
            </div>
          ) : linkBroken ? (
            <div className="mt-6 flex items-start gap-3 rounded-md bg-danger-tint px-3.5 py-3 text-sm" role="alert">
              <CircleAlert className="mt-0.5 size-[18px] shrink-0 text-danger-ink" aria-hidden />
              <p>
                <b>This link has expired or was already used.</b> <Link href="/login" className="font-semibold text-brand-text underline">Ask for a new one</Link> from the log-in page.
              </p>
            </div>
          ) : (
            <form className="mt-6 flex flex-col gap-4" noValidate onSubmit={submit}>
              <div className="flex flex-col gap-1.5">
                <label htmlFor={id} className="text-[13px] font-semibold text-ink">
                  New password
                </label>
                <Input id={id} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={!!err || undefined} aria-describedby={`${id}-hint`} className="h-[46px]" />
                <p id={`${id}-hint`} className={err ? "text-[13px] text-danger-ink" : "text-[13px] text-muted-foreground"}>
                  {err ?? `${PASSWORD_MIN} or more characters. A short sentence works well.`}
                </p>
              </div>
              {reset.error && (
                <p role="alert" className="text-sm text-danger-ink" data-testid="reset-error">
                  {reset.error.message}
                </p>
              )}
              <Button type="submit" className="h-12 text-[15px]" loading={reset.isPending}>
                Save new password
              </Button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
