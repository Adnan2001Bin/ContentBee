"use client";
/* Business brain · Profile: about the business, where to find it, hours and delivery. (BT1) The questions are those of
   what the business sells; a kind without stock has no delivery or orders to set. */
import { Check, ChevronDown, Globe, MapPin, Phone } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { kindOf } from "@/lib/kind";
import { hoursText } from "@contentbee/shared/rules/brand-kit";
import { useClock } from "@/lib/api/hooks";
import { formatTimeZoneName } from "@contentbee/shared/rules/format";
import type { OpeningHours, Workspace } from "@contentbee/shared/types";
import type { SaveFn } from "./brand-page";
import { Field, IconInput, Textarea, TileCard } from "./fields";

export const DELIVERY_OPTIONS = ["Local delivery", "Ships nationwide", "Ships abroad", "Store pickup"];

export function ProfileTab({ ws, types, save }: { ws: Workspace; types: { id: string; label: string }[]; save: SaveFn }) {
  const id = useId();
  const clock = useClock();
  const [f, setF] = useState(() => ({
    name: ws.name, category: ws.category, about: ws.about, audience: ws.audience, city: ws.city, phone: ws.phone, website: ws.website,
    openingHours: ws.openingHours, delivery: ws.delivery, ordersByInbox: ws.ordersByInbox,
  }));
  const { words, product: item } = kindOf(f.category);
  const nameError = !f.name.trim() ? "Your business needs a name." : null;
  const siteError = f.website.trim() && !/^[^\s/]+\.[^\s]{2,}/.test(f.website.trim().replace(/^https?:\/\//, "")) ? "That doesn't look like a website address." : null;

  const change = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => {
    const next = { ...f, [k]: v };
    setF(next);
    if (k === "name" && !String(v).trim()) return; // never save an empty name
    if (k === "website" && siteErrorFor(String(v))) return;
    const patch: Partial<Workspace> = { [k]: v };
    if (k === "name") patch.initials = String(v).trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
    if (k === "openingHours") patch.hours = hoursText(v as OpeningHours[]);
    save(patch);
  };
  const setHours = (i: number, patch: Partial<OpeningHours>) => change("openingHours", f.openingHours.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const complete = !!(f.name.trim() && f.about.trim() && f.audience.trim());
  const typeList = types.some((t) => t.id === f.category) ? types : [{ id: f.category, label: f.category }, ...types];

  return (
    <div className="grid gap-4 @4xl:grid-cols-12">
      <TileCard title="About the business" className="@4xl:col-span-7" action={complete ? <Badge tone="ok" dot>Complete</Badge> : <Badge tone="warn" dot>Missing info</Badge>}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Business name" htmlFor={`${id}-name`} error={nameError}>
            <Input id={`${id}-name`} value={f.name} aria-invalid={!!nameError || undefined} onChange={(e) => change("name", e.target.value)} />
          </Field>
          <Field label="Category" htmlFor={`${id}-cat`}>
            <NativeSelect id={`${id}-cat`} value={f.category} onChange={(e) => change("category", e.target.value)}>
              {typeList.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </NativeSelect>
          </Field>
          <Field label={words.setup.special} htmlFor={`${id}-about`} className="md:col-span-2" hint="Plain words are best. The AI quotes this when it writes.">
            <Textarea id={`${id}-about`} rows={3} value={f.about} onChange={(e) => change("about", e.target.value)} />
          </Field>
          <Field label={words.setup.buyers} htmlFor={`${id}-aud`} className="md:col-span-2">
            <Textarea id={`${id}-aud`} rows={2} className="min-h-[72px]" value={f.audience} onChange={(e) => change("audience", e.target.value)} />
          </Field>
        </div>
      </TileCard>

      <TileCard title="Where to find you" className="@4xl:col-span-5">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="City" htmlFor={`${id}-city`}>
            <Input id={`${id}-city`} value={f.city} onChange={(e) => change("city", e.target.value)} autoComplete="address-level2" />
          </Field>
          <Field label="Phone" htmlFor={`${id}-phone`}>
            <IconInput icon={<Phone />}><Input id={`${id}-phone`} type="tel" value={f.phone} onChange={(e) => change("phone", e.target.value)} autoComplete="tel" /></IconInput>
          </Field>
          <Field label="Region" htmlFor={`${id}-region`} className="md:col-span-2" hint={<>Change it in <Link href="/app/settings?tab=region" className="underline">Settings</Link>.</>}>
            <IconInput icon={<MapPin />}>
              <Input id={`${id}-region`} readOnly value={`${ws.region.country} · ${ws.region.currency} · ${formatTimeZoneName(clock.data ? new Date(clock.data.iso) : new Date(), ws.region)}`} className="bg-sunken" />
            </IconInput>
          </Field>
          <Field label="Website" htmlFor={`${id}-web`} className="md:col-span-2" error={siteError}>
            <IconInput icon={<Globe />}><Input id={`${id}-web`} value={f.website} aria-invalid={!!siteError || undefined} onChange={(e) => change("website", e.target.value)} inputMode="url" /></IconInput>
          </Field>
        </div>
        <details className="group mt-5 border-t border-line pt-4">
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-ink-2 [&::-webkit-details-marker]:hidden">
            {words.hours}
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="mt-3 flex flex-col gap-2">
            {f.openingHours.map((r, i) => (
              <div key={r.label} className="grid grid-cols-[72px_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 text-sm">
                <span>{r.label}</span>
                <Input type="time" aria-label={`${r.label} opens`} value={r.open} disabled={!r.isOpen} onChange={(e) => setHours(i, { open: e.target.value })} className="h-9 tabular-nums" />
                <Input type="time" aria-label={`${r.label} closes`} value={r.close} disabled={!r.isOpen} onChange={(e) => setHours(i, { close: e.target.value })} className="h-9 tabular-nums" />
                <Switch checked={r.isOpen} onCheckedChange={(v) => setHours(i, { isOpen: v })} aria-label={`Open on ${r.label}`} />
              </div>
            ))}
          </div>
          {item.stock && (
            <>
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Delivery">
                {DELIVERY_OPTIONS.map((o) => {
                  const on = f.delivery.includes(o);
                  return (
                    <Chip key={o} selected={on} onClick={() => change("delivery", on ? f.delivery.filter((x) => x !== o) : [...f.delivery, o])}>
                      {on && <Check aria-hidden />}
                      {o}
                    </Chip>
                  );
                })}
              </div>
              <label className="mt-3 flex items-center justify-between gap-3 text-sm font-semibold">
                Orders by page inbox
                <Switch checked={f.ordersByInbox} onCheckedChange={(v) => change("ordersByInbox", v)} />
              </label>
            </>
          )}
        </details>
      </TileCard>
    </div>
  );
}

function siteErrorFor(v: string) {
  return v.trim() && !/^[^\s/]+\.[^\s]{2,}/.test(v.trim().replace(/^https?:\/\//, ""));
}
