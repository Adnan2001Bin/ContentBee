"use client";
/* Settings → Team & roles and Telegram. A role change saves at once and offers Undo. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, Mail, MoreHorizontal, QrCode, Send, UserMinus, UserPlus } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import { useMe, useRegionFmt } from "@/lib/api/hooks";
import { BRAND } from "@contentbee/shared/brand";
import { inSentence } from "@contentbee/shared/rules/region";
import { ROLES, roleLabel } from "@contentbee/shared/rules/roles";
import type { Member, PlanId, Role } from "@contentbee/shared/types";
import { Section, useSettings } from "./settings-page";

type Assignable = Exclude<Role, "owner">;

function useTeamWrite() {
  const qc = useQueryClient();
  const { track } = useSettings();
  return <T,>(p: Promise<T>) => track(p).finally(() => { void qc.invalidateQueries({ queryKey: ["members"] }); void qc.invalidateQueries({ queryKey: ["audit"] }); void qc.invalidateQueries({ queryKey: ["me"] }); });
}

export function TeamTab({ members, plan }: { members: Member[]; plan: PlanId }) {
  const { locked, go } = useSettings();
  const fmt = useRegionFmt();
  const me = useMe().data;
  const teamWrite = useTeamWrite();
  const billing = useQuery({ queryKey: ["billing"], queryFn: api.billing.get });
  const seats = billing.data?.plans.find((p) => p.id === plan)?.seats ?? members.length;
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const setRole = (m: Member, role: Assignable) =>
    teamWrite(api.members.setRole(m.id, role)).then(({ before }) => {
      setFlash(m.id);
      setTimeout(() => setFlash(null), 1200);
      toast(`${m.name} is now ${roleLabel(role)}`, { duration: 5000, action: { label: "Undo", onClick: () => void teamWrite(api.members.setRole(m.id, before as Assignable)).then(() => toast(`${m.name} is ${roleLabel(before)} again`)) } });
    }, (e: Error) => toast.error(e.message));
  const remove = useMutation({ mutationFn: (m: Member) => teamWrite(api.members.remove(m.id)), onSuccess: (m) => { setRemoving(null); toast(`${m.name} was removed`); }, onError: (e) => toast.error(e.message) });

  return (
    <Section title="Team & roles" id="team" sub="Who can do what." action={<div className="flex items-center gap-3"><span className="text-sm text-muted-foreground"><b className="text-ink tabular-nums">{members.length}</b> of {seats} seats</span><Button size="sm" onClick={() => setInviting(true)} disabled={locked || members.length >= seats}><UserPlus aria-hidden />Invite</Button></div>}>
      <div className="relative -mx-6 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <caption className="sr-only">Team members</caption>
          <thead className="border-y border-line bg-sunken text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-6 py-2 font-semibold">Member</th><th scope="col" className="px-3 py-2 font-semibold">Role</th><th scope="col" className="px-3 py-2 font-semibold">Telegram</th><th scope="col" className="px-3 py-2 font-semibold max-sm:hidden">Last active</th><th className="w-14"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className={cn("border-b border-line transition-colors duration-1000 last:border-0", flash === m.id && "bg-brand-tint")}>
                <th scope="row" className="px-6 py-3 text-left font-normal">
                  <span className="flex items-center gap-2.5"><Avatar name={m.name} initials={m.initials} color={m.color} size="sm" /><span className="min-w-0"><b className="block truncate">{m.name}{m.id === me?.id && <span className="ml-1 text-xs font-normal text-muted-foreground">(you)</span>}</b><span className="block truncate text-xs text-muted-foreground">{m.email}</span></span></span>
                </th>
                <td className="px-3 py-3">
                  {m.role === "owner" ? <Badge tone="brand">Owner</Badge> : (
                    <NativeSelect aria-label={`Role for ${m.name}`} value={m.role} disabled={locked} className="w-36" onChange={(e) => void setRole(m, e.target.value as Assignable)}>
                      {ROLES.filter((r) => r.id !== "owner").map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                    </NativeSelect>
                  )}
                </td>
                <td className="px-3 py-3">{m.telegramLinked ? <span className="flex items-center gap-1 text-ok-ink"><CheckCircle2 className="size-4" aria-hidden />Linked</span> : m.invited ? <span className="text-xs text-muted-foreground">After they join</span> : <Button size="sm" variant="ghost" onClick={() => go("telegram")}><QrCode aria-hidden />Link</Button>}</td>
                <td className="px-3 py-3 max-sm:hidden">{m.invited ? <Badge tone="warn">Invited</Badge> : <span className="text-muted-foreground">{m.lastActiveAt && fmt ? inSentence(fmt.when(m.lastActiveAt)) : "Now"}</span>}</td>
                <td className="pr-4 text-right">
                  {m.role !== "owner" && !locked && (
                    m.invited
                      ? <Button size="sm" variant="quiet" onClick={() => void teamWrite(api.members.resend(m.id)).then((r) => toast(`Invite sent again to ${r.email}`, { icon: <Mail className="size-4" /> }))}>Resend</Button>
                      : (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button size="icon-sm" variant="quiet" aria-label={`More for ${m.name}`}><MoreHorizontal aria-hidden /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent align="end"><DropdownMenuItem variant="destructive" onSelect={() => setRemoving(m)}><UserMinus aria-hidden />Remove from team</DropdownMenuItem></DropdownMenuContent>
                        </DropdownMenu>
                      )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="grid gap-2 text-sm sm:grid-cols-2">
        {ROLES.map((r) => <li key={r.id} className="rounded-md bg-sunken px-3 py-2"><b>{r.label}</b> <span className="text-muted-foreground">· {r.body}</span></li>)}
      </ul>
      <InviteDialog open={inviting} onOpenChange={setInviting} left={seats - members.length} seats={seats} />
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader><DialogTitle>Remove {removing?.name}?</DialogTitle><DialogDescription>They lose access to this workspace and its Telegram approvals. Their past actions stay in the audit log.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="ghost" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" loading={remove.isPending} onClick={() => removing && remove.mutate(removing)}>Remove</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function InviteDialog({ open, onOpenChange, left, seats }: { open: boolean; onOpenChange: (o: boolean) => void; left: number; seats: number }) {
  const teamWrite = useTeamWrite();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Assignable>("approver");
  const [tg, setTg] = useState(true);
  const [err, setErr] = useState("");
  const invite = useMutation({
    mutationFn: () => teamWrite(api.members.invite({ email, role, telegram: tg })),
    onSuccess: (m) => { onOpenChange(false); setEmail(""); setErr(""); toast(`Invite sent to ${m.email}`, { icon: <Mail className="size-4" /> }); },
    onError: (e) => setErr(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader><DialogTitle>Invite a teammate</DialogTitle><DialogDescription>Uses 1 of your {seats} seats ({left} left). They get an email and join when they accept.</DialogDescription></DialogHeader>
        <form id="invite" className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setErr(""); invite.mutate(); }}>
          <div><Label htmlFor="inv-email">Email</Label><Input id="inv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1.5" required autoComplete="off" /></div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Role</legend>
            <div role="radiogroup" aria-label="Role" className="flex flex-col gap-2">
              {ROLES.filter((r) => r.id !== "owner").map((r) => (
                <button key={r.id} type="button" role="radio" aria-checked={role === r.id} onClick={() => setRole(r.id as Assignable)}
                  className={cn("rounded-md border p-3 text-left text-sm transition-colors", role === r.id ? "border-brand-strong bg-brand-tint/40" : "border-line hover:border-line-strong")}>
                  <b className="block">{r.label}</b><span className="text-muted-foreground">{r.body}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <label className="flex items-start gap-2.5 text-sm"><input type="checkbox" checked={tg} onChange={(e) => setTg(e.target.checked)} className="mt-0.5 size-4 accent-brand" />Also send a Telegram link so they can approve from their phone</label>
          {err && <p role="alert" className="text-sm text-danger-ink">{err}</p>}
        </form>
        <DialogFooter><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" form="invite" loading={invite.isPending} disabled={!email.trim()}><Send aria-hidden />Send invite</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Decorative QR-like pattern (not scannable): the real one comes from the bot. */
function FakeQr({ seed }: { seed: number }) {
  let s = seed;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  const cells: string[] = [];
  for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
    const finder = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12);
    if (!finder && rnd() > 0.52) cells.push(`M${x} ${y}h1v1h-1z`);
  }
  const finder = (x: number, y: number) => <g key={`${x}${y}`}><rect x={x} y={y} width={7} height={7} fill="#111" /><rect x={x + 1} y={y + 1} width={5} height={5} fill="#fff" /><rect x={x + 2} y={y + 2} width={3} height={3} fill="#111" /></g>;
  return <svg viewBox="0 0 21 21" shapeRendering="crispEdges" className="size-28 rounded-sm bg-white p-1.5" aria-hidden><path d={cells.join("")} fill="#111" />{finder(0, 0)}{finder(14, 0)}{finder(0, 14)}</svg>;
}

export function TelegramTab({ members }: { members: Member[] }) {
  const { locked } = useSettings();
  const teamWrite = useTeamWrite();
  const linked = members.filter((m) => m.telegramLinked).length;
  const link = (m: Member, on: boolean) => teamWrite(api.members.setTelegram(m.id, on)).then(() => toast(on ? `${m.name} linked Telegram` : `${m.name} unlinked Telegram`, { icon: <Send className="size-4" /> }), (e: Error) => toast.error(e.message));
  const sim = api.telegram.simulator; // the real bot: each person gets their own code on the Telegram page
  const code = (m: Member) => `${BRAND.code}-${String(1000 + ((m.id.split("").reduce((n, ch) => n * 31 + ch.charCodeAt(0), 7) >>> 0) % 9000))}`;
  return (
    <Section title="Telegram" sub="Approve posts from Telegram. Each person links their own." action={<Button size="sm" variant="ghost" asChild><Link href="/app/telegram">{sim ? "Simulator" : "Telegram page"}</Link></Button>}>
      <div className="flex flex-wrap items-center gap-3 rounded-md bg-sunken p-3.5">
        <span className="grid size-9 place-items-center rounded-full bg-info-tint text-info-ink"><Send className="size-4" aria-hidden /></span>
        <span className="min-w-0 flex-1 text-sm"><b className="block">{BRAND.name} bot is ready</b><span className="text-muted-foreground">{linked} of {members.length} people linked</span></span>
        <Badge tone="ok" dot>Working</Badge>
      </div>
      <ul className="flex flex-col gap-3">
        {members.map((m) => (
          <li key={m.id} className="rounded-md border border-line p-4">
            <div className="flex flex-wrap items-center gap-3">
              <Avatar name={m.name} initials={m.initials} color={m.color} />
              <span className="min-w-0 flex-1"><b className="block text-sm">{m.name}</b><span className="text-xs text-muted-foreground">{roleLabel(m.role)} · {m.telegramLinked ? (sim ? `linked as @${m.name.split(" ")[0].toLowerCase()}_demo` : "linked") : m.invited ? "invited, not joined yet" : "not linked yet"}</span></span>
              {m.telegramLinked && <><span className="flex items-center gap-1 text-sm text-ok-ink"><CheckCircle2 className="size-4" aria-hidden />Linked</span><Button size="sm" variant="quiet" disabled={locked} onClick={() => void link(m, false)}>Unlink</Button></>}
            </div>
            {!m.telegramLinked && !sim && !m.invited && (
              <p className="mt-3 text-sm text-muted-foreground">They link it themselves: on the Telegram page, signed in as themselves, they get a code for the bot.</p>
            )}
            {!m.telegramLinked && sim && (
              <div className="mt-4 flex flex-wrap items-start gap-5">
                <FakeQr seed={m.id.charCodeAt(m.id.length - 1) * 77} />
                <div className="flex flex-col gap-2 text-sm">
                  <span className="text-muted-foreground">Or send this code to the bot</span>
                  <span className="flex items-center gap-1 font-mono text-lg font-semibold">{code(m)}<Button size="icon-xs" variant="quiet" aria-label={`Copy code for ${m.name}`} onClick={() => { void navigator.clipboard?.writeText(code(m)).catch(() => {}); toast("Code copied", { icon: <Copy className="size-4" /> }); }}><Copy aria-hidden /></Button></span>
                  <span className="text-xs text-muted-foreground">Works once · ends in 30 min</span>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="ghost" onClick={() => toast(`Link sent to ${m.email}`, { icon: <Mail className="size-4" /> })}><Mail aria-hidden />Email link</Button>
                    {!m.invited && <Button size="sm" variant="quiet" disabled={locked} onClick={() => void link(m, true)}>Simulate linking</Button>}
                  </div>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
