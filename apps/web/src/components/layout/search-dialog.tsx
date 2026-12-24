"use client";
import { CornerDownLeft, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useKind } from "@/lib/kind";
import { ALL_NAV } from "./nav";

/* Ctrl K search. F3: jump to pages. Posts and products join the results as their pages are built. */
export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const { many } = useKind().words;
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const results = useMemo(() => ALL_NAV.filter((n) => n.label.toLowerCase().includes(q.trim().toLowerCase())), [q]);

  const go = (href: string) => {
    onOpenChange(false);
    setQ("");
    router.push(href);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[14vh] max-w-[560px] translate-y-0 gap-0 p-0 sm:max-w-[560px]">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search className="size-[18px] text-faint" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
              if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
              if (e.key === "Enter" && results[active]) go(results[active].href);
            }}
            placeholder={`Search posts, ${many}, pages…`}
            aria-label="Search"
            className="h-[52px] flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul role="listbox" aria-label="Results" className="max-h-[360px] overflow-y-auto p-1.5">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing found for “{q}”.</li>}
          {results.map((r, i) => {
            const Icon = r.icon;
            return (
              <li key={r.href} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(r.href)}
                  className="flex w-full items-center gap-2.5 rounded-sm px-3 py-2.5 text-left text-sm text-ink-2 aria-[selected=true]:bg-sunken data-[active=true]:bg-sunken data-[active=true]:text-ink"
                  data-active={i === active}
                >
                  <Icon className="size-[18px]" aria-hidden />
                  <span className="flex-1">{r.label}</span>
                  {i === active && <CornerDownLeft className="size-4 text-faint" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
