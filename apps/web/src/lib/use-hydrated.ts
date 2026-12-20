"use client";
/* (CI e2e) false during the server render and the first client render (hydration), true after: parts that depend on
   client-only data (a cached session, the role) render only then, so the server's HTML always matches. */
import { useSyncExternalStore } from "react";

const noop = () => () => {};

export function useHydrated(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}
