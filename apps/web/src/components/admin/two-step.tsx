"use client";
/* (AD1) Two-step login for staff (Better Auth's TOTP on the real API): set up once (QR code or the key by hand, ten
   one-time backup codes), then a code from the authenticator app at sign-in and again every 12 hours in the admin area.
   Staff can't use the admin area before this is done. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, KeyRound, ShieldCheck, Smartphone } from "lucide-react";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { encode } from "uqr";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { AdminMe, TwoFactorSetup } from "@/lib/api/admin-types";
import { aqk, errorText } from "./use-admin";
import { BRAND } from "@contentbee/shared/brand";

/** A QR code drawn as one SVG path: dark modules on white, whatever the theme (phones scan it from the screen). */
export function QrCode({ value, label, size = 184 }: { value: string; label: string; size?: number }) {
  const qr = useMemo(() => encode(value, { ecc: "M", border: 2 }), [value]);
  const d = useMemo(() => qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join(""), [qr]);
  return (
    <svg viewBox={`0 0 ${qr.size} ${qr.size}`} width={size} height={size} role="img" aria-label={label} shapeRendering="crispEdges" className="rounded-md border border-line">
      <rect width={qr.size} height={qr.size} fill="white" />
      <path d={d} fill="black" />
    </svg>
  );
}

const groups = (key: string) => key.replace(/(.{4})/g, "$1 ").trim();

function CodeField({ id, value, onChange, label, hint, autoFocus }: { id: string; value: string; onChange: (v: string) => void; label: string; hint: string; autoFocus?: boolean }) {
  return (
    <label className="grid gap-1.5" htmlFor={id}>
      <span className="text-[13px] font-semibold">{label}</span>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} inputMode="text" autoComplete="one-time-code" maxLength={24} placeholder="123456" className="h-11 max-w-60 font-mono text-lg tracking-[0.2em]" autoFocus={autoFocus} aria-describedby={`${id}-hint`} />
      <span id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</span>
    </label>
  );
}

export function TwoStepFrame({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[560px] px-4 py-10 md:py-16">
      <div className="rounded-xl border border-line bg-surface p-6 shadow-sm md:p-8">{children}</div>
    </div>
  );
}

export function TwoFactorSetupScreen({ me }: { me: AdminMe }) {
  const qc = useQueryClient();
  const ids = useId();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [saved, setSaved] = useState(false);
  const start = useMutation({ mutationFn: () => api.admin.twoFactorSetup(me.twoFactor.needsPassword ? { password } : {}), onSuccess: setSetup });
  const confirm = useMutation({
    mutationFn: () => api.admin.twoFactorConfirm(code.trim()),
    onSuccess: (next) => {
      qc.setQueryData(aqk.me, next);
      toast.success("Two-step login is on.");
    },
  });
  const copyCodes = async () => {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.backupCodes.join("\n"));
      toast.success("Backup codes copied.");
    } catch {
      toast.error("Couldn't copy. Select the codes and copy them yourself.");
    }
  };
  const downloadCodes = () => {
    if (!setup) return;
    const url = URL.createObjectURL(new Blob([`${BRAND.name} backup codes for ${me.user.email}\nEach code works once.\n\n${setup.backupCodes.join("\n")}\n`], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${BRAND.slug}-backup-codes.txt` });
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!setup)
    return (
      <TwoStepFrame>
        <ShieldCheck className="mb-3 size-9 text-brand-strong" aria-hidden />
        <h1 className="type-page-title">Set up two-step login</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Staff accounts need a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy and others) at every sign-in and again every 12 hours here. It takes a minute.
        </p>
        <form
          className="mt-5 grid gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            start.mutate();
          }}
        >
          {me.twoFactor.needsPassword && (
            <label className="grid gap-1.5" htmlFor={`${ids}-pw`}>
              <span className="text-[13px] font-semibold">Your password</span>
              <Input id={`${ids}-pw`} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-10 max-w-80" />
            </label>
          )}
          {start.error ? <p role="alert" className="text-[13px] text-danger-ink">{errorText(start.error)}</p> : null}
          <div>
            <Button type="submit" loading={start.isPending} disabled={me.twoFactor.needsPassword && !password}>
              <Smartphone aria-hidden />
              Start setup
            </Button>
          </div>
        </form>
      </TwoStepFrame>
    );

  return (
    <TwoStepFrame>
      <h1 className="type-page-title">Scan this with your authenticator app</h1>
      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start">
        <QrCode value={setup.totpUri} label="QR code for your authenticator app" />
        <div className="min-w-0 text-sm">
          <p className="text-muted-foreground">Can&apos;t scan? Add an account by hand with this key (time-based, 6 digits):</p>
          <p className="mt-2 font-mono text-[15px] font-semibold tracking-wider break-all" data-testid="totp-secret">
            {groups(setup.secret)}
          </p>
        </div>
      </div>
      <section className="mt-6 rounded-lg bg-sunken p-4" aria-label="Backup codes">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold">
          <KeyRound className="size-4" aria-hidden />
          Backup codes
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">If you lose your phone, each code lets you in once. Keep them somewhere safe: they aren&apos;t shown again.</p>
        <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[13px] sm:grid-cols-3" data-testid="backup-codes">
          {setup.backupCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={copyCodes}>
            <Copy aria-hidden />
            Copy
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={downloadCodes}>
            <Download aria-hidden />
            Download
          </Button>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-4 accent-brand" />
          I saved my backup codes
        </label>
      </section>
      <form
        className="mt-6 grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          confirm.mutate();
        }}
      >
        <CodeField id={`${ids}-code`} value={code} onChange={setCode} label="Code from the app" hint={`The 6 digits the app shows for ${BRAND.name} now.`} />
        {confirm.error ? <p role="alert" className="text-[13px] text-danger-ink">{errorText(confirm.error)}</p> : null}
        <div>
          <Button type="submit" loading={confirm.isPending} disabled={!saved || code.replace(/\s/g, "").length < 6}>
            Turn on two-step login
          </Button>
        </div>
      </form>
    </TwoStepFrame>
  );
}

export function TwoFactorVerifyScreen() {
  const qc = useQueryClient();
  const ids = useId();
  const [code, setCode] = useState("");
  const verify = useMutation({
    mutationFn: () => api.admin.twoFactorVerify(code.trim()),
    onSuccess: (next) => {
      qc.setQueryData(aqk.me, next);
      void qc.invalidateQueries({ queryKey: aqk.all });
    },
  });
  return (
    <TwoStepFrame>
      <ShieldCheck className="mb-3 size-9 text-brand-strong" aria-hidden />
      <h1 className="type-page-title">Enter your two-step code</h1>
      <p className="mt-2 text-sm text-muted-foreground">The admin area asks for a code from your authenticator app at sign-in and again every 12 hours.</p>
      <form
        className="mt-5 grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          verify.mutate();
        }}
      >
        <CodeField id={`${ids}-code`} value={code} onChange={setCode} label="Code" hint="6 digits from the app, or one of your backup codes (XXXXX-XXXXX)." autoFocus />
        {verify.error ? <p role="alert" className="text-[13px] text-danger-ink">{errorText(verify.error)}</p> : null}
        <div>
          <Button type="submit" loading={verify.isPending} disabled={code.replace(/\s/g, "").length < 6}>
            Continue
          </Button>
        </div>
      </form>
    </TwoStepFrame>
  );
}
