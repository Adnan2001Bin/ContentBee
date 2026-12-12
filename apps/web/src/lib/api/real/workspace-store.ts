/* The active workspace for the real API: sent as X-Workspace on every call (api.md §1). It is an id, not a secret, so
   it lives in localStorage and survives a refresh; the server checks membership on every request anyway. */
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
    return memory ?? storage()?.getItem(KEY) ?? undefined;
  },
  set(id: string) {
    memory = id;
    try {
      storage()?.setItem(KEY, id);
    } catch {
      /* private mode: memory still works for this tab */
    }
  },
  clear() {
    memory = undefined;
    try {
      storage()?.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};
