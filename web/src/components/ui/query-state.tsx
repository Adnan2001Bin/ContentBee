"use client";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { EmptyState, ErrorState } from "./states";

/* Renders the loading / error / empty / default state of one query, so every page handles all four the same way. */
export function QueryState<T>({
  query,
  loading,
  empty,
  isEmpty = (d: T) => Array.isArray(d) && d.length === 0,
  errorTitle,
  children,
}: {
  query: UseQueryResult<T>;
  loading: ReactNode;
  empty: { title: string; body?: string; action?: ReactNode } | ReactNode;
  isEmpty?: (data: T) => boolean;
  errorTitle?: string;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <div aria-busy="true" aria-live="polite">{loading}</div>;
  if (query.isError)
    return <ErrorState title={errorTitle} body={query.error instanceof Error ? query.error.message : undefined} onRetry={() => query.refetch()} />;
  if (isEmpty(query.data)) {
    if (empty && typeof empty === "object" && "title" in (empty as object)) {
      const e = empty as { title: string; body?: string; action?: ReactNode };
      return <EmptyState title={e.title} body={e.body} action={e.action} />;
    }
    return <>{empty}</>;
  }
  return <>{children(query.data)}</>;
}
