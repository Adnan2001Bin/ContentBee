"use client";
/* New client workspace (wireframe 20): name, colour, business type, country and currency, optional approver. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkspaceLogo } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import { useCan, useWorkspace } from "@/lib/api/hooks";

const initialsOf = (name: string) => name.trim().split(/s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

export const CLIENT_COLORS = ["#2F7FE0", "#0F9B8E", "#7C5CFA", "#E36B00", "#C2477A", "#2B2A33"];

export function NewClientDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const ws = useWorkspace();
  const allowed = useCan("manage");
  const kinds = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding.get, enabled: open });
  const regions = useQuery({ queryKey: ["regions"], queryFn: api.regions.list, enabled: open });
  const [name, setName] = useState("");
  const [color, setColor] = useState(CLIENT_COLORS[0]);
  const [kind, setKind] = useState("");
  const [country, setCountry] = useState("");
  const [approver, setApprover] = useState("");
  const [err, setErr] = useState("");
  // this workspace's country first; (AD2) the first on offer when its market pack is switched off
  const own = ws.data?.region.country ?? "";
  const chosen = country || (!regions.data || regions.data.some((r) => r.country === own) ? own : (regions.data[0]?.country ?? ""));
  const create = useMutation({
    mutationFn: () => api.clients.create({ name, color, category: kind || kinds.data?.starters[0]?.id || "other", country: chosen, approverEmail: approver }),
    onSuccess: async (w) => {
      onOpenChange(false);
      setName(""); setApprover(""); setErr("");
      await qc.resetQueries();
      toast.success(`${w.name} is ready`, { description: "Now set it up: business, products and accounts." });
      router.push("/onboarding");
    },
    onError: (e) => setErr(e.message),
  });
  const region = regions.data?.find((r) => r.country === chosen);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>New client workspace</DialogTitle>
          <DialogDescription>Each client gets their own workspace. Nothing mixes.</DialogDescription>
        </DialogHeader>
        <form id="new-client" className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setErr(""); create.mutate(); }}>
          <div className="flex items-end gap-3">
            <WorkspaceLogo initials={initialsOf(name || "New client")} color={color} />
            <div className="flex-1">
              <Label htmlFor="nc-name">Client business name</Label>
              <Input id="nc-name" value={name} onChange={(e) => setName(e.target.value)} className="mt-1.5" autoComplete="off" required />
            </div>
          </div>
          <fieldset>
            <legend className="text-sm font-medium">Colour for this client</legend>
            <p className="text-xs text-muted-foreground">Shown in the top bar and switcher.</p>
            <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Colour for this client">
              {CLIENT_COLORS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={`Colour ${c}`} onClick={() => setColor(c)}
                  className={cn("grid size-8 place-items-center rounded-full ring-offset-2 ring-offset-surface transition-shadow", color === c && "ring-2 ring-ink")} style={{ background: c }}>
                  {color === c && <Check className="size-4 text-white" aria-hidden />}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="nc-kind">Type of business</Label>
              <NativeSelect id="nc-kind" className="mt-1.5" value={kind} onChange={(e) => setKind(e.target.value)}>
                {(kinds.data?.starters ?? []).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </NativeSelect>
            </div>
            <div>
              <Label htmlFor="nc-country">Country and currency</Label>
              <NativeSelect id="nc-country" className="mt-1.5" value={chosen} onChange={(e) => setCountry(e.target.value)}>
                {(regions.data ?? []).map((r) => <option key={r.country} value={r.country}>{r.country} · {r.currency}</option>)}
              </NativeSelect>
            </div>
          </div>
          {region && <p className="-mt-2 text-xs text-muted-foreground">Sets currency ({region.currency}), time zone and holidays.</p>}
          <div>
            <Label htmlFor="nc-approver">Client approver <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="nc-approver" type="email" value={approver} onChange={(e) => setApprover(e.target.value)} className="mt-1.5" placeholder="name@client.example" />
            <p className="mt-1 text-xs text-muted-foreground">They approve by link, no login needed.</p>
          </div>
          {err && <p role="alert" className="text-sm text-danger-ink">{err}</p>}
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="new-client" loading={create.isPending} disabled={!allowed || !name.trim()}>Create and set up</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
