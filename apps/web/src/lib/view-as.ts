/* (AD1) View as customer: staff open a workspace's main screens (home, calendar, approvals) read-only from the admin
   area. While it is on, the real API sends every call to that workspace with X-View-As: 1 (the server allows only those
   screens' reads and refuses every change), the staff member's own active workspace is left alone, and the mock refuses
   every change the same way. Ends when the admin frame closes. */
let viewing: string | null = null;
const listeners = new Set<() => void>();

export const viewAs = {
  /** The workspace being viewed, or null. */
  get: (): string | null => viewing,
  start(workspaceId: string) {
    viewing = workspaceId;
    listeners.forEach((l) => l());
  },
  end() {
    viewing = null;
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
