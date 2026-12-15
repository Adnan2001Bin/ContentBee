"use client";
/* "Writing… 40%" while the text engine writes a post (A2: one model call, often 15–20 s). The job reports a few steps
   (5, 20, 80); between them the bar creeps on by time so it never looks stuck, and it stays below 100 until the post
   is back. */
import { useCallback, useEffect, useState } from "react";

/** The share shown: the job's last report, or the time-based creep towards 90% over `expectedMs`, whichever is more. */
export function writingPct(reported: number, elapsedMs: number, expectedMs = 18_000): number {
  const byTime = Math.round(Math.min(90, (Math.max(0, elapsedMs) / expectedMs) * 90));
  return Math.max(5, Math.min(95, Math.max(reported, byTime)));
}

/** The label of a "Write it" button while it works. */
export const writingLabel = (pct: number) => `Writing… ${pct}%`;

/** Progress for one write: `begin()` when it starts (onMutate), `report(pct)` from the job, `end()` when it settles. */
export function useWritingProgress(expectedMs = 18_000) {
  const [started, setStarted] = useState(0);
  const [active, setActive] = useState(false);
  const [reported, setReported] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  const begin = useCallback(() => {
    const t = Date.now();
    setStarted(t);
    setReported(0);
    setNow(t);
    setActive(true);
  }, []);
  const report = useCallback((pct: number) => setReported((x) => Math.max(x, pct)), []);
  const end = useCallback(() => setActive(false), []);
  return { active, pct: active ? writingPct(reported, now - started, expectedMs) : 0, begin, report, end };
}
