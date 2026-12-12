/* Shared mock API helpers: errors, delays, forced scenario states. */
import { useScenario } from "../scenario";
import { commit } from "../state";

export class ApiError extends Error {
  constructor(
    message: string,
    public code: "network" | "not_found" | "invalid" | "permission_denied" | "conflict" = "network",
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** "shell" data (workspace, counts, notifications) is never forced, so the app frame keeps working. */
type Scope = "shell" | "page";

export const clone = <T,>(v: T): T => structuredClone(v);

/* Public, static content (the marketing illustrations) ships with the page in the real product,
   so it skips the fake network delay. Only reads *started* inside `instant()` are affected. */
let instantDepth = 0;
export function instant<T>(start: () => Promise<T>): Promise<T> {
  instantDepth++;
  try {
    return start();
  } finally {
    instantDepth--;
  }
}

async function wait(): Promise<void> {
  if (instantDepth > 0) return;
  const [min, max] = useScenario.getState().delay;
  const ms = max <= 0 ? 0 : min + Math.random() * (max - min);
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
}

const NEVER = () => new Promise<never>(() => {});
const LOAD_ERROR = "We couldn't load this right now. Your data is safe. Please try again.";

/** Read: applies delay + forced state. `empty` is what an empty workspace returns. */
export async function read<T>(scope: Scope, get: () => T, empty: () => T): Promise<T> {
  const forced = scope === "page" ? useScenario.getState().forced : "default";
  if (forced === "loading") return NEVER();
  await wait();
  if (forced === "error") throw new ApiError(LOAD_ERROR);
  return clone(forced === "empty" ? empty() : get());
}

/** Write: delay, then the change, then commit. */
export async function write<T>(change: () => T | Promise<T>): Promise<T> {
  await wait();
  const out = await change();
  commit();
  return clone(out);
}

/** Writes the scenario panel can force (sign-in, AI actions): forced "loading" never answers and forced "error" fails like a network problem. */
export async function authWrite<T>(change: () => T | Promise<T>, errorMessage = "We couldn't reach ContentBee right now. Please try again in a moment."): Promise<T> {
  const forced = useScenario.getState().forced;
  if (forced === "loading") return NEVER();
  await wait();
  if (forced === "error") throw new ApiError(errorMessage);
  const out = await change();
  commit();
  return clone(out);
}

