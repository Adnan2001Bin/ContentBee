"use client";
/* "AI is working" step list: done steps get a tick, the active one pulses. `useSteps` ticks through them. */
import { Check } from "lucide-react";
import { cn } from "cn";
import { useEffect, useState } from "react";

export function AiSteps({ steps, current, className }: { steps: string[]; current: number; className?: string }) {
  return (
    <ol className={cn("flex flex-col gap-2 text-sm", className)} aria-label="Progress">
      {steps.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s} className={cn("flex items-center gap-2.5 transition-colors duration-(--d-base)", done ? "text-ink" : active ? "font-semibold text-ink" : "text-muted-foreground")} aria-current={active ? "step" : undefined}>
            <span className={cn("grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px]", done ? "border-ok bg-ok text-white" : active ? "animate-pulse border-brand bg-brand-tint" : "border-line-strong")}>
              {done && <Check className="size-2.5" strokeWidth={3} aria-hidden />}
            </span>
            {s}
            {done && <span className="sr-only">(done)</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** Ticks from 0 to `count` every `ms` while `running`; resets to 0 when it stops. */
export function useSteps(count: number, ms: number, running: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setN((x) => Math.min(count, x + 1)), ms);
    return () => {
      clearInterval(t);
      setN(0);
    };
  }, [count, ms, running]);
  return running ? n : 0;
}
