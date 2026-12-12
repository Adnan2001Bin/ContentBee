/* Which areas of `api` use the real backend (specs/backend/architecture.md §8).
   NEXT_PUBLIC_API_MODE = mock | real  (default mock): the default for every area.
   NEXT_PUBLIC_API_REAL_AREAS = "auth,workspace,…": areas that are real even when the mode is mock (used while areas switch one by one). */

export type ApiMode = "mock" | "real";

export type ApiModeEnv = { mode?: string; realAreas?: string };

/** Anything but "real" is mock, so a typo can never switch a deployment to a backend that is not there. */
export function parseApiMode(value: string | undefined): ApiMode {
  return value?.trim().toLowerCase() === "real" ? "real" : "mock";
}

export function parseRealAreas(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean);
}

export function modeForArea(area: string, env: ApiModeEnv): ApiMode {
  if (parseApiMode(env.mode) === "real") return "real";
  return parseRealAreas(env.realAreas).includes(area) ? "real" : "mock";
}

/** Next only inlines `process.env.NEXT_PUBLIC_*` when it is written out in full, so read them here, not in a loop. */
export function readApiModeEnv(): ApiModeEnv {
  return { mode: process.env.NEXT_PUBLIC_API_MODE, realAreas: process.env.NEXT_PUBLIC_API_REAL_AREAS };
}

/** The demo build keeps the scenario panel and the demo-only controls (accounts.demo, telegram.trigger, session.signInAs…). */
export function isDemo(): boolean {
  return process.env.NEXT_PUBLIC_DEMO === "1";
}
