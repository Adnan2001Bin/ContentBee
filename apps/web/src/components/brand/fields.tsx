/* Small form pieces shared by the Business brain tabs and the admin pages. */
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

export function Field({ label, htmlFor, hint, error, children, className }: { label: ReactNode; htmlFor?: string; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {htmlFor ? <label htmlFor={htmlFor} className="text-sm font-semibold">{label}</label> : <span className="text-sm font-semibold">{label}</span>}
      {children}
      {/* `<htmlFor>-error` / `<htmlFor>-hint`: what the control's aria-describedby may point at */}
      {error ? <span id={htmlFor && `${htmlFor}-error`} className="text-xs text-danger-ink" role="alert">{error}</span> : hint ? <span id={htmlFor && `${htmlFor}-hint`} className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "min-h-[96px] w-full resize-y rounded-sm border border-line-strong bg-surface px-3 py-2.5 text-[15px] leading-relaxed text-ink outline-none transition-[border-color,box-shadow] duration-(--d-fast) placeholder:text-muted-foreground focus-visible:border-brand-600 focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand-500)_22%,transparent)] aria-invalid:border-danger",
        className
      )}
      {...props}
    />
  );
}

export function IconInput({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="relative [&>input]:pl-9">
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground [&_svg]:size-4" aria-hidden>{icon}</span>
      {children}
    </div>
  );
}

export function TileCard({ title, sub, action, className, children }: { title: string; sub?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-line bg-surface p-5 shadow-sm md:p-6", className)} aria-label={title}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="type-section-title">{title}</h2>
          {sub && <p className="type-micro mt-0.5 text-muted-foreground">{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
