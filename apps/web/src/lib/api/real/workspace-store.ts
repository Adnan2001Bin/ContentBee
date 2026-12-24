/* The active workspace for the real API: sent as X-Workspace on every call (api.md §1). It is an id, not a secret, so
   it lives in localStorage and survives a refresh; the server checks membership on every request anyway.
   (AD1) While staff view a workspace as the customer (lib/view-as.ts), that workspace is the active one for every call
   and the staff member's own choice is kept as it was (not overwritten, not cleared). */
import { viewAs } from "@/lib/view-as";

const KEY = "cb:workspace";
let memory: string | undefined;

const storage = (): Storage | null => {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
};

export const activeWorkspace = {
  get(): string | undefined {
    return viewAs.get() ?? memory ?? storage()?.getItem(KEY) ?? undefined;
  },
  set(id: string) {
    if (viewAs.get()) return;
    memory = id;
    try {
      storage()?.setItem(KEY, id);
    } catch {
      /* private mode: memory still works for this tab */
    }
  },
  clear() {
    if (viewAs.get()) return;
    memory = undefined;
    try {
      storage()?.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};
