"use client";
/* Log in / Sign up (wireframe 03) through api.auth. In the mock any login works and the password "wrong" shows the error;
   on the real API (B3) it is Better Auth behind /v1/auth. An invite link (?invite=…&email=…) joins that workspace. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Check, CircleAlert, Eye, EyeOff, Mail, MailOpen, MousePointerClick, RotateCw, Send, ShieldCheck, WandSparkles } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Bubble, InlineKeyboard, Phone, SystemLine } from "@/components/telegram/phone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Logo } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { api, ApiError } from "@/lib/api";
import { useSystemSettings } from "@/lib/api/use-system-settings";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";
import { BRAND } from "@contentbee/shared/brand";
import { registry } from "@contentbee/shared/platforms/registry";
import { enabledPlatformNames } from "@contentbee/shared/rules/registry-text";
import { PASSWORD_MIN } from "@contentbee/shared/rules/password";
import { googleErrorText } from "@contentbee/shared/rules/sign-in";
import { PreviewBubble } from "./landing-hero";
import { usePlans } from "./plans";
import { ArtPlaceholder, fmt, isShowcaseEmpty, useShowcase, type Showcase } from "./showcase";
import { LanguageMenu, ThemeToggle } from "./site-shell";

export type AuthMode = "login" | "signup";

const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const strengthOf = (v: string) => Math.min(4, Number(v.length >= 8) + Number(v.length >= 12) + Number(/[0-9]/.test(v)) + Number(/[^A-Za-z0-9]/.test(v)));
const STRENGTH = ["Too short", "Okay", "Good", "Strong", "Very strong"];
const STRENGTH_COLOR = ["var(--danger)", "var(--warn)", "var(--brand)", "var(--ok)"];

export function AuthPage({ initialMode }: { initialMode: AuthMode }) {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setModeState] = useState<AuthMode>(initialMode);
  // (AD1) "code": two-step login is on for this account (staff): the authenticator's code comes after the password
  const [view, setView] = useState<"form" | "sent" | "code">("form");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const invite = params.get("invite") ?? undefined;
  const [name, setName] = useState("");
  const [email, setEmail] = useState(() => params.get("email") ?? "");
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [terms, setTerms] = useState(false);
  const [errs, setErrs] = useState<{ email?: string; pw?: string; terms?: string }>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const ids = useId();

  // Demo convenience only: on the real API nobody is signed in here, so there is no team to read.
  const members = useQuery({ queryKey: ["marketing", "members"], queryFn: api.members.list, enabled: initialMode === "login" && modeForArea("members", readApiModeEnv()) === "mock" });
  const billing = usePlans();
  const planId = params.get("plan");
  const plan = billing.data?.plans.find((p) => p.id === planId);
  const { days } = useSystemSettings().trial;
  const platforms = enabledPlatformNames("disjunction");
  // (G1) "Continue with Google" only where Google sign-in is switched on; a Google sign-in that failed comes back with ?error=
  const options = useQuery({ queryKey: ["auth", "options"], queryFn: api.auth.options, staleTime: 5 * 60_000 });
  const [googleError, setGoogleError] = useState(() => googleErrorText(params.get("error")));

  // Demo convenience: the login form starts with the demo owner's email.
  const prefilled = useRef(false); // set once prefilled, or once the person types
  useEffect(() => {
    if (prefilled.current || mode !== "login" || !members.data?.[0]) return;
    prefilled.current = true;
    setEmail((e) => e || members.data[0].email);
  }, [members.data, mode]);

  useEffect(() => {
    document.title = `${mode === "signup" ? "Sign up" : "Log in"} · ${BRAND.name}`;
  }, [mode]);

  const qc = useQueryClient();
  const done = (r: { name: string; next: string }, kind: AuthMode | "google") => {
    // (A8 re-test 3) another person (or a new account) now: nothing read for the session before may show (the
    // onboarding's Telegram card showed the previous workspace's owner)
    qc.clear();
    toast(kind === "signup" ? (r.next === "/start" ? "Account created. Pick a plan to start your free trial." : "Account created. Let’s set up your shop.") : kind === "google" ? "Signed in with Google (mock)" : `Welcome back, ${r.name.split(" ")[0]}`);
    // Back to the page that sent them to log in (only our own app pages).
    const back = params.get("next");
    // (B11a) a plan picked on the pricing page carries over to the plan page
    const plan = params.get("plan");
    const next = r.next === "/start" && plan && /^[a-z]+$/.test(plan) ? `/start?plan=${plan}` : r.next;
    // (AD1) the admin area sends staff here too
    router.push(kind === "login" && back && /^\/(app|admin)(\/|$)/.test(back) ? back : next);
  };
  const submit = useMutation({
    mutationFn: (): Promise<{ name: string; next: string; twoFactor?: boolean }> =>
      mode === "signup" ? api.auth.signUp({ name, email: email.trim(), password: pw, invite }) : api.auth.logIn({ email: email.trim(), password: pw, invite }),
    onSuccess: (r) => {
      if (r.twoFactor) {
        setCode("");
        setView("code");
        return;
      }
      done(r, mode);
    },
  });
  const twoStep = useMutation({
    mutationFn: () => api.auth.verifyTwoFactor({ code: code.trim(), invite }),
    onSuccess: (r) => done(r, "login"),
  });
  const google = useMutation({
    mutationFn: () => {
      setGoogleError(null);
      return api.auth.google(mode, { invite, plan: planId ?? undefined, next: params.get("next") ?? undefined });
    },
    onSuccess: (r) => done(r, "google"),
  });
  const link = useMutation({
    mutationFn: (to: string) => api.auth.sendLink(to),
    onSuccess: (r) => {
      setSentTo(r.sentTo);
      setView("sent");
    },
  });
  const busy = submit.isPending || google.isPending || link.isPending;
  const failure = submit.error ?? google.error ?? link.error;

  const setMode = (m: AuthMode) => {
    setModeState(m);
    setErrs({});
    setGoogleError(null);
    submit.reset();
    google.reset();
    link.reset();
    const keep = new URLSearchParams();
    if (m === "signup" && planId) keep.set("plan", planId);
    if (invite) {
      keep.set("invite", invite);
      if (params.get("email")) keep.set("email", params.get("email")!);
    }
    const q = keep.toString();
    window.history.replaceState(null, "", `${m === "signup" ? "/signup" : "/login"}${q ? `?${q}` : ""}`);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errs = {};
    if (!emailOk(email.trim())) next.email = "Enter an email like name@shop.com";
    if (!pw) next.pw = mode === "signup" ? "Choose a password" : "Enter your password";
    else if (mode === "signup" && pw.length < PASSWORD_MIN) next.pw = `Use ${PASSWORD_MIN} or more characters`;
    if (mode === "signup" && !terms) next.terms = "Please agree to the Terms to continue";
    setErrs(next);
    if (Object.keys(next).length) {
      if (next.email) emailRef.current?.focus();
      return;
    }
    setGoogleError(null);
    submit.mutate();
  };

  const sendLink = () => {
    if (!emailOk(email.trim())) {
      setErrs({ email: "Enter an email like name@shop.com" });
      emailRef.current?.focus();
      return;
    }
    link.mutate(email.trim());
  };

  const score = strengthOf(pw);
  const credentialError = failure instanceof ApiError && (failure.code === "invalid" || failure.code === "conflict");

  return (
    <div className="grid min-h-dvh items-start xl:grid-cols-2">
      <section className="relative flex min-h-dvh flex-col px-5 py-4 md:px-6 md:py-5 xl:px-10 xl:py-6">
        {busy && (
          <div className="absolute inset-x-0 top-0 h-[3px] overflow-hidden" role="progressbar" aria-label="Working">
            <i className="absolute inset-y-0 w-2/5 animate-[indet_1.1s_ease-in-out_infinite] rounded-[3px] bg-brand" />
          </div>
        )}
        <header className="flex items-center gap-2">
          <Link href="/" aria-label={`${BRAND.name} home`}>
            <Logo />
          </Link>
          <span className="flex-1" />
          <LanguageMenu />
          <ThemeToggle />
        </header>

        <main id="main" className="flex flex-1 items-start justify-center py-7 md:items-center md:py-10">
          <div className="w-full max-w-[400px]">
            {view === "code" ? (
              <form
                className="animate-page-in"
                data-testid="two-step"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  if (code.replace(/\s/g, "").length >= 6) twoStep.mutate();
                }}
              >
                <ShieldCheck className="mb-3 size-9 text-brand-strong" aria-hidden />
                <h1 className="font-display text-[30px] leading-[34px] font-bold tracking-[-0.025em] md:text-4xl md:leading-10">Two-step login</h1>
                <p className="mt-2.5 text-[15px] leading-[22px] text-muted-foreground">Enter the 6-digit code from your authenticator app, or one of your backup codes.</p>
                {twoStep.error && (
                  <div role="alert" className="mt-4 flex items-start gap-3 rounded-md bg-danger-tint px-3.5 py-3 text-sm text-ink" data-testid="two-step-error">
                    <CircleAlert className="mt-0.5 size-[18px] shrink-0 text-danger-ink" aria-hidden />
                    <b>{twoStep.error instanceof Error ? twoStep.error.message : "Something went wrong. Please try again."}</b>
                  </div>
                )}
                <div className="mt-5">
                  <Field id={`${ids}-code`} label="Code">
                    <Input id={`${ids}-code`} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="text" maxLength={24} autoFocus disabled={twoStep.isPending} className="h-[46px] font-mono text-lg tracking-[0.2em]" />
                  </Field>
                </div>
                <Button type="submit" size="lg" className="mt-5 w-full" loading={twoStep.isPending} disabled={code.replace(/\s/g, "").length < 6}>
                  Continue
                </Button>
                <button
                  type="button"
                  className="mt-4 text-sm font-semibold text-brand-text underline-offset-2 hover:underline"
                  onClick={() => {
                    setView("form");
                    twoStep.reset();
                    submit.reset();
                  }}
                >
                  Back to log in
                </button>
              </form>
            ) : view === "sent" ? (
              <div className="animate-page-in text-center" data-testid="link-sent">
                <MailArt />
                <h1 className="mt-2 font-display text-[30px] leading-[34px] font-bold tracking-[-0.025em] md:text-4xl md:leading-10">Check your email</h1>
                <p className="mt-2.5 text-[15px] leading-[22px] text-muted-foreground">
                  We sent a link to <b className="text-ink">{sentTo}</b>. Open it to set a new password.
                </p>
                <div className="mt-6 flex flex-col gap-2">
                  <Button size="lg" className="w-full" onClick={() => toast("Opens your email app (mock)")}>
                    <MailOpen />
                    Open my email
                  </Button>
                  <ResendButton onResend={() => link.mutate(sentTo)} />
                </div>
                <p className="mt-4 text-sm text-muted-foreground">
                  Not there? Check Spam.{" "}
                  <button
                    type="button"
                    className="font-semibold text-brand-text underline-offset-2 hover:underline"
                    onClick={() => {
                      setView("form");
                      link.reset();
                      setTimeout(() => emailRef.current?.focus(), 50);
                    }}
                  >
                    Use a different email
                  </button>
                </p>
                <Button asChild variant="quiet" size="sm" className="mt-4">
                  <Link href={mode === "signup" ? "/start" : "/app"}>
                    <MousePointerClick />
                    Demo: pretend I clicked the link
                  </Link>
                </Button>
              </div>
            ) : (
              <div>
                <h1 className="font-display text-[30px] leading-[34px] font-bold tracking-[-0.025em] md:text-4xl md:leading-10">{mode === "signup" ? "Create your account" : "Welcome back"}</h1>
                <p className="mt-2.5 text-[15px] leading-[22px] text-muted-foreground">
                  {mode === "signup" ? `Start your ${days}-day free trial${plan ? ` on ${plan.name}` : ""}.` : "See what's waiting for you today."}
                </p>

                <Segmented
                  label="Log in or sign up"
                  value={mode}
                  onChange={setMode}
                  size="lg"
                  disabled={busy}
                  className="mt-6 grid w-full grid-cols-2"
                  options={[
                    { value: "login", label: "Log in" },
                    { value: "signup", label: "Sign up" },
                  ]}
                />

                {failure && (
                  <div role="alert" className="mt-4 flex items-start gap-3 rounded-md bg-danger-tint px-3.5 py-3 text-sm text-ink animate-page-in" data-testid="auth-error">
                    <CircleAlert className="mt-0.5 size-[18px] shrink-0 text-danger-ink" aria-hidden />
                    <div>
                      {credentialError && failure.code === "invalid" ? (
                        <>
                          <b>{failure.message}</b> Check for typos, or{" "}
                          <button type="button" className="font-semibold text-brand-text underline" onClick={sendLink}>
                            reset your password
                          </button>
                          .
                        </>
                      ) : credentialError && failure.code === "conflict" ? (
                        <>
                          <b>{failure.message}</b>{" "}
                          <button type="button" className="font-semibold text-brand-text underline" onClick={() => setMode("login")}>
                            Log in instead
                          </button>
                          , or use another email.
                        </>
                      ) : (
                        <b>{failure instanceof Error ? failure.message : "Something went wrong. Please try again."}</b>
                      )}
                    </div>
                  </div>
                )}

                {googleError && !failure && (
                  <div role="alert" className="mt-4 flex items-start gap-3 rounded-md bg-danger-tint px-3.5 py-3 text-sm text-ink animate-page-in" data-testid="google-error">
                    <CircleAlert className="mt-0.5 size-[18px] shrink-0 text-danger-ink" aria-hidden />
                    <b>{googleError}</b>
                  </div>
                )}

                {/* kept in place while the options load (no layout jump); gone when Google sign-in is off */}
                {options.isPending || options.data?.google ? (
                  <>
                    <Button variant="ghost" className="mt-6 h-12 w-full gap-3 bg-surface text-[15px]" loading={google.isPending} disabled={busy || !options.data?.google} onClick={() => google.mutate()}>
                      <GoogleMark />
                      Continue with Google
                    </Button>
                    <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or with email</div>
                  </>
                ) : (
                  <div className="h-6" aria-hidden />
                )}

                <form className="flex flex-col gap-4" noValidate onSubmit={onSubmit} aria-busy={submit.isPending}>
                  {mode === "signup" && (
                    <Field id={`${ids}-name`} label="Your name">
                      <Input id={`${ids}-name`} autoComplete="name" placeholder="Your full name" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} className="h-[46px]" />
                    </Field>
                  )}
                  <Field id={`${ids}-email`} label="Email" error={errs.email}>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                      <Input
                        ref={emailRef}
                        id={`${ids}-email`}
                        type="email"
                        autoComplete="email"
                        placeholder="you@yourshop.com"
                        value={email}
                        onChange={(e) => {
                          prefilled.current = true;
                          setEmail(e.target.value);
                        }}
                        disabled={busy}
                        aria-invalid={!!errs.email || undefined}
                        aria-describedby={errs.email ? `${ids}-email-err` : undefined}
                        className="h-[46px] pl-9"
                      />
                    </div>
                  </Field>
                  <Field
                    id={`${ids}-pw`}
                    label="Password"
                    error={errs.pw}
                    extra={
                      mode === "login" && (
                        <button type="button" className="text-[13px] font-semibold text-brand-text hover:underline" onClick={sendLink}>
                          Forgot password?
                        </button>
                      )
                    }
                  >
                    <div className="relative">
                      <Input
                        id={`${ids}-pw`}
                        type={showPw ? "text" : "password"}
                        autoComplete={mode === "signup" ? "new-password" : "current-password"}
                        placeholder="At least 8 characters"
                        value={pw}
                        onChange={(e) => setPw(e.target.value)}
                        disabled={busy}
                        aria-invalid={!!errs.pw || undefined}
                        aria-describedby={cn(errs.pw && `${ids}-pw-err`, mode === "signup" && `${ids}-pw-help`) || undefined}
                        className="h-[46px] pr-11"
                      />
                      <Button type="button" variant="quiet" size="icon-sm" className="absolute top-1/2 right-1.5 -translate-y-1/2" aria-label={showPw ? "Hide password" : "Show password"} onClick={() => setShowPw((s) => !s)}>
                        {showPw ? <EyeOff /> : <Eye />}
                      </Button>
                    </div>
                    {mode === "signup" && (
                      <>
                        <div className="mt-0.5 grid grid-cols-4 gap-1" aria-hidden>
                          {[0, 1, 2, 3].map((i) => (
                            <i key={i} className="h-1 rounded-full bg-line transition-colors" style={i < score ? { background: STRENGTH_COLOR[Math.max(0, score - 1)] } : undefined} />
                          ))}
                        </div>
                        <span id={`${ids}-pw-help`} className="text-xs text-muted-foreground" aria-live="polite">
                          {pw ? `Password strength: ${STRENGTH[score]}` : `${PASSWORD_MIN} or more characters.`}
                        </span>
                      </>
                    )}
                  </Field>
                  {mode === "signup" && (
                    <div>
                      <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink-2">
                        <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} disabled={busy} className="mt-0.5 size-[18px] accent-brand" aria-invalid={!!errs.terms || undefined} />
                        <span>
                          I agree to the{" "}
                          <a className="font-semibold text-brand-text hover:underline" href="#">
                            Terms
                          </a>{" "}
                          and{" "}
                          <a className="font-semibold text-brand-text hover:underline" href="#">
                            Privacy Policy
                          </a>
                          .
                        </span>
                      </label>
                      {errs.terms && <p className="mt-1 text-xs font-medium text-danger-ink">{errs.terms}</p>}
                    </div>
                  )}
                  <Button type="submit" size="lg" className="mt-1 h-[50px] w-full text-base" loading={submit.isPending} disabled={busy && !submit.isPending}>
                    {mode === "signup" ? "Create account" : "Log in"}
                  </Button>
                  {submit.isPending && (
                    <p className="-mt-1 text-center text-sm text-muted-foreground" aria-live="polite">
                      {mode === "signup" ? "Setting up your workspace…" : "Checking your details…"}
                    </p>
                  )}
                  {mode === "login" && (
                    <Button type="button" variant="quiet" size="sm" className="self-center text-[13px]" onClick={sendLink} disabled={busy}>
                      <WandSparkles />
                      Email me a link to set a new password
                    </Button>
                  )}
                </form>

                <p className="mt-6 text-center text-sm text-muted-foreground">
                  {mode === "login" ? `New to ${BRAND.name}? ` : "Already have an account? "}
                  <button type="button" className="font-semibold text-brand-text hover:underline" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
                    {mode === "login" ? "Create an account" : "Log in"}
                  </button>
                </p>
                <div className="mt-6 flex items-start gap-2.5 rounded-[12px] bg-sunken px-3.5 py-3 text-[12.5px] leading-[18px] text-ink-2">
                  <ShieldCheck className="mt-px size-4 shrink-0 text-ok" aria-hidden />
                  <span>We never ask for your {platforms} password.</span>
                </div>
                {/* (A7.5 browser test) the demo hint only where the demo's sign-in runs (never against the real backend) */}
                {modeForArea("auth", readApiModeEnv()) === "mock" && (
                  <p className="mt-3.5 rounded-[10px] border border-dashed border-line-strong px-2.5 py-2 text-xs text-muted-foreground">
                    <b>Demo:</b> any login works. Password <b>wrong</b> shows the error.
                  </p>
                )}
              </div>
            )}
          </div>
        </main>

        <footer className="flex flex-wrap justify-between gap-3 text-xs text-muted-foreground">
          <span>© 2026 {BRAND.name}</span>
          <span className="flex gap-3">
            <a href="#" className="hover:text-ink">
              Terms
            </a>
            <a href="#" className="hover:text-ink">
              Privacy
            </a>
            <a href="#" className="hover:text-ink">
              Help
            </a>
          </span>
        </footer>
      </section>

      <BrandPanel />
    </div>
  );
}

function Field({ id, label, error, extra, children }: { id: string; label: string; error?: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-[13px] font-semibold text-ink">
          {label}
        </label>
        {extra}
      </div>
      {children}
      {error && (
        <p id={`${id}-err`} className="text-xs font-medium text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

function ResendButton({ onResend }: { onResend: () => void }) {
  const [left, setLeft] = useState(45);
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [left]);
  return (
    <Button
      variant="ghost"
      size="lg"
      className="w-full"
      disabled={left > 0}
      onClick={() => {
        onResend();
        toast("New link sent");
        setLeft(45);
      }}
    >
      {left > 0 ? (
        <>
          Resend link in <span className="tabular-nums">0:{String(left).padStart(2, "0")}</span>
        </>
      ) : (
        <>
          <RotateCw />
          Resend link
        </>
      )}
    </Button>
  );
}

function MailArt() {
  return (
    <div className="relative mx-auto mb-2 size-28" aria-hidden>
      <span className="animate-berrypop absolute inset-0 rounded-full bg-brand-tint-2" />
      <span className="absolute inset-0 grid place-items-center text-brand-text">
        <Mail className="size-11" strokeWidth={1.6} />
      </span>
      <span className="absolute top-3.5 right-2.5 grid size-[22px] place-items-center rounded-full bg-ok text-white shadow-[0_0_0_4px_var(--paper)]">
        <Check className="size-[13px]" strokeWidth={3} />
      </span>
    </div>
  );
}

/** Google's "G" mark, as Google's sign-in branding asks. Shown only on the official sign-in button. */
export function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-5">
      <path fill="#4285F4" d="M22.6 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h6a5.1 5.1 0 0 1-2.2 3.4v2.8h3.6c2-1.9 3.2-4.7 3.2-8.2z" />
      <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.6H2.1v2.9A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.8 14a6.6 6.6 0 0 1 0-4.2V7H2.1a11 11 0 0 0 0 9.9L5.8 14z" />
      <path fill="#EA4335" d="M12 5.4c1.6 0 3 .6 4.2 1.6l3.1-3.1A11 11 0 0 0 2.1 7l3.7 2.9C6.7 7.3 9.1 5.4 12 5.4z" />
    </svg>
  );
}

/* ---------- right brand panel with the looping Telegram approval ---------- */
function BrandPanel() {
  const q = useShowcase();
  const d = q.data && !isShowcaseEmpty(q.data) ? q.data : null;
  return (
    <aside
      aria-hidden
      className="sticky top-3 m-3 hidden h-[calc(100dvh-24px)] min-h-[640px] flex-col overflow-hidden rounded-[28px] bg-brand px-12 pt-12 text-brand-on xl:flex dark:border dark:border-line dark:bg-[color-mix(in_srgb,var(--brand)_16%,var(--surface))] dark:text-ink"
    >
      <div className="berry-bg pointer-events-none absolute inset-0 [--berry-dot:rgb(255_255_255/.07)]" />
      <div className="pointer-events-none absolute -right-[220px] -bottom-[260px] size-[640px] rounded-full bg-[radial-gradient(circle,color-mix(in_srgb,var(--brand-300)_70%,transparent),transparent_65%)] dark:bg-[radial-gradient(circle,color-mix(in_srgb,var(--brand)_30%,transparent),transparent_65%)]" />
      <div className="relative">
        <h2 className="max-w-[460px] font-display text-[40px] leading-[44px] font-bold tracking-[-0.025em]">Marketing that runs itself, with you in charge.</h2>
        <div className="mt-7 flex max-w-[440px] flex-col gap-3.5 text-[15px] font-medium">
          {[
            [CalendarCheck, "A week of posts, planned for you"],
            [Send, "Approve each one on Telegram with one tap"],
          ].map(([I, t]) => {
            const Icon = I as typeof Send;
            return (
              <div key={t as string} className="flex items-center gap-3">
                <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-[color-mix(in_srgb,currentColor_10%,transparent)]">
                  <Icon className="size-4" />
                </span>
                {t as string}
              </div>
            );
          })}
        </div>
      </div>
      <div className="relative mt-10 flex min-h-0 flex-1 items-start justify-center">
        {d ? <LoopingPhone d={d} /> : <ArtPlaceholder className={cn("mt-3 h-[600px] w-[300px] rounded-[40px] border-transparent bg-[rgb(255_255_255/.2)]", q.isPending && "skel")} />}
      </div>
    </aside>
  );
}

function LoopingPhone({ d }: { d: Showcase }) {
  const [stage, setStage] = useState(0); // 0 preview, 1 tapped, 2 "Approve" sent, 3 published, 4 fading out
  const f = fmt(d.workspace);
  const plat = registry.manifest(d.hero.platforms[0]);
  const today = d.clock.wall.slice(0, 10);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const delays = [1800, 300, 1000, 3300, 300];
    const t = window.setTimeout(() => setStage((s) => (s + 1) % 5), delays[stage]);
    return () => window.clearTimeout(t);
  }, [stage]);
  return (
    <div className="mt-3 rotate-[-3deg]">
      <Phone subtitle={`bot · ${d.workspace.name}`}>
        <div className={cn("flex flex-col gap-2 transition-opacity duration-200", stage === 4 && "opacity-0")}>
          <SystemLine>Today</SystemLine>
          <PreviewBubble d={d} />
          {stage < 2 && <InlineKeyboard buttons={[{ label: "✅ Approve", wide: true, hot: true, tapped: stage === 1 }, { label: "✏️ Edit" }, { label: "❌ Reject" }]} />}
          {stage >= 2 && (
            <Bubble from="me" time={`${f.time(`${today}T09:31`)} ✓✓`} className="msg-in">
              ✅ Approve
            </Bubble>
          )}
          {stage >= 3 && (
            <Bubble time={f.time(d.hero.scheduledAt)} className="msg-in">
              ✅ Published on {plat.name} · {f.time(d.hero.scheduledAt)}
            </Bubble>
          )}
        </div>
      </Phone>
    </div>
  );
}
