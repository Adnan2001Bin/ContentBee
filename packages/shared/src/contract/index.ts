/* The route contract: one table of every endpoint, shared by the mock, the API and the tests
   (specs/backend/architecture.md §5). Each area adds its routes in the chunk that switches it to the real API (B3: auth,
   session, members, workspace, clients; B4: products, settings, notifications, audit, regions, plans, onboarding; B5: media; B6: clock, posts, campaigns, research, automation, video; B7: accounts, publishing; B9: telegram; B10: analytics; A1: ai; B11a: billing; AD2: system).

   - `apps/api` registers routes from this table, so no endpoint exists without a role and schemas.
   - The web real client is built from it: `api.<area>.<fn>(…)` becomes the HTTP call, parsed with `out`.
   - Tests use it for the role matrix, mock parity and API contract checks. */
import type { Role } from "../types";
import type { Action } from "../rules/roles";
import { b3Routes, b4Routes, b5Routes, b6Routes, b7Routes, b9Routes, b10Routes, a1Routes, b11Routes, ad2Routes } from "./routes";
import type { RouteAccess, RouteDef } from "./define";

export * from "./errors";
export * from "./define";
export * from "./schemas";
export * from "./routes";
export * from "./events";
export * from "./admin";

/** Every endpoint. */
export const routes: readonly RouteDef[] = [...b3Routes, ...b4Routes, ...b5Routes, ...b6Routes, ...b7Routes, ...b9Routes, ...b10Routes, ...a1Routes, ...b11Routes, ...ad2Routes];

export const routeById = (id: string) => routes.find((r) => r.id === id);
export const routeAreas = () => [...new Set(routes.map((r) => r.area))];

/** Roles that satisfy an access rule (used by the role-matrix test). */
export function rolesFor(access: RouteAccess, can: (role: Role, action: Action) => boolean, all: readonly Role[]): Role[] {
  if (access === "public" || access === "member") return [...all];
  return all.filter((r) => can(r, access));
}

/** Validates a route table: unique ids, unique method + path, every route has a role rule. Used by the contract test. */
export function checkRoutes(table: readonly RouteDef[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const sigs = new Set<string>();
  for (const r of table) {
    if (ids.has(r.id)) problems.push(`duplicate id ${r.id}`);
    ids.add(r.id);
    const sig = `${r.method} ${r.path}`;
    if (sigs.has(sig)) problems.push(`duplicate route ${sig}`);
    sigs.add(sig);
    if (!r.access) problems.push(`${r.id}: no access rule`);
    if (!r.path.startsWith("/v1/")) problems.push(`${r.id}: path must start with /v1/`);
    if (r.errors.length === 0 && r.access !== "public") problems.push(`${r.id}: list the error codes it can return`);
  }
  return problems;
}
