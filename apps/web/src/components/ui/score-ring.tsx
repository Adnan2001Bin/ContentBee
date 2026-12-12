import { Check, X } from "lucide-react";
import { cn } from "cn";
import { PUBLISH_STEPS } from "@contentbee/shared/types";

/** Quality score ring (0–100): green from 90, amber from 80, red below. */
export function ScoreRing({ score, size = "md", className }: { score: number; size?: "sm" | "md" | "lg"; className?: string }) {
  const c = score >= 90 ? "var(--ok)" : score >= 80 ? "var(--warn)" : "var(--danger)";
  return (
    <span
      role="img"
      aria-label={`Quality score ${score} out of 100`}
      className={cn("score-ring", size !== "md" && size, className)}
      style={{ ["--p" as string]: score, ["--c" as string]: c }}
    >
      <span aria-hidden>{score}</span>
    </span>
  );
}

/** The six publish steps with done / active / failed nodes. */
export function PublishTracker({ step, state = "publishing", className }: { step: number; state?: "publishing" | "published" | "failed"; className?: string }) {
  return (
    <ol className={cn("tracker", className)} aria-label="Publishing steps">
      {PUBLISH_STEPS.map((s, i) => {
        const cls = i < step || state === "published" ? "done" : i === step ? (state === "failed" ? "failed" : "active") : "";
        return (
          <li key={s} className={cn("step", cls)} aria-current={cls === "active" ? "step" : undefined}>
            <span className="node">{cls === "done" ? <Check /> : cls === "failed" ? <X /> : null}</span>
            <span>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}
