/* Shared mock API helpers: errors, delays, forced scenario states. */
import { BRAND } from "@contentbee/shared/brand";
import { ApiError } from "@contentbee/shared/contract";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { viewAs } from "@/lib/view-as";
import { useScenario } from "../scenario";
import { commit } from "../state";

export { ApiError };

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

/** (AD1) Like the server: while staff view the workspace as the customer, every change is refused. */
function refuseWhileViewing() {
  if (viewAs.get()) throw new ApiError(ADMIN_TEXT.viewAsReadOnly, "permission_denied", { viewAs: "read_only" });
}

/** Write: delay, then the change, then commit. `admin`: an admin-area write (view as customer doesn't refuse it). */
export async function write<T>(change: () => T | Promise<T>, opts: { admin?: boolean } = {}): Promise<T> {
  if (!opts.admin) refuseWhileViewing();
  await wait();
  const out = await change();
  commit();
  return clone(out);
}

/** Writes the scenario panel can force (sign-in, AI actions): forced "loading" never answers and forced "error" fails like a network problem. */
export async function authWrite<T>(change: () => T | Promise<T>, errorMessage = `We couldn't reach ${BRAND.name} right now. Please try again in a moment.`): Promise<T> {
  refuseWhileViewing();
  const forced = useScenario.getState().forced;
  if (forced === "loading") return NEVER();
  await wait();
  if (forced === "error") throw new ApiError(errorMessage);
  const out = await change();
  commit();
  return clone(out);
}

