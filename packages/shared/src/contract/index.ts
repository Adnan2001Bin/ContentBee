/* The route contract: one table of every endpoint, shared by the mock, the API and the tests
   (specs/backend/architecture.md §5). It is EMPTY in B1; each area adds its routes in the chunk that switches it to the real API.

   - `apps/api` registers routes from this table, so no endpoint exists without a role and schemas.
   - The web real client is built from it: `api.<area>.<fn>(…)` becomes the HTTP call, parsed with `out`.
   - Tests use it for the role matrix, mock parity and API contract checks. */
import type { z } from "zod";
import type { Role } from "../types";
import type { Action } from "../rules/roles";
import type { ApiErrorCode } from "./errors";

export * from "./errors";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Who may call a route: anyone ("public"), any member of the active workspace ("member"), or members whose role allows an action. */
export type RouteAccess = "public" | "member" | Action;

export type RouteDef<
  Id extends string = string,
  In extends z.ZodType = z.ZodType,
  Out extends z.ZodType = z.ZodType,
> = {
  /** `<area>.<function>`, the same name as the mock API function, e.g. "posts.approve". */
  id: Id;
  /** The first part of the id. Also the unit the web app switches from mock to real. */
  area: string;
  method: HttpMethod;
  /** Express-style path with `:params`, always under `/v1`. */
  path: `/v1/${string}`;
  access: RouteAccess;
  /** Body (POST/PUT/PATCH) or query (GET/DELETE) schema. */
  in?: In;
  out: Out;
  errors: readonly ApiErrorCode[];
};

export function defineRoute<Id extends string, In extends z.ZodType, Out extends z.ZodType>(def: RouteDef<Id, In, Out>) {
  const [area] = def.id.split(".");
  if (area !== def.area) throw new Error(`Route ${def.id}: area "${def.area}" does not match its id`);
  return def;
}

/** Every endpoint. Empty until B3 adds the first area. */
export const routes: readonly RouteDef[] = [];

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
