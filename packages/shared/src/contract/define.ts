/* Route definitions: the shape of one endpoint in the contract (see index.ts). */
import type { z } from "zod";
import type { Action } from "../rules/roles";
import type { ApiErrorCode } from "./errors";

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
  /** "account": signed in, no workspace needed (session, accept invite, the workspace list). Default: the workspace in X-Workspace. */
  scope?: "account";
  /** Served by a library, not registered from this table (Better Auth under /v1/auth). Listed so the client and tests know it. */
  external?: "better-auth";
  /** A stricter rate limit than the global one, counted per signed-in user (security.md §5), e.g. emails sent. */
  limit?: { max: number; window: "1 minute" | "10 minutes" | "1 hour" };
  /** A larger body than the default 1 MB (bytes). Files never come through the API (they go straight to storage). */
  bodyLimit?: number;
  /** Also take the workspace from `?w=` when X-Workspace is missing (an <img> can't send headers). */
  workspaceFrom?: "query";
  /** Answers with a redirect (302) instead of JSON. */
  redirect?: true;
  /** (A1) Answers 202 Accepted: the work goes on as a job (the body is the job). */
  accepted?: true;
  /** (B10) Answers with a file download (CSV, PDF): the handler returns `{ body, mime, filename }`. */
  file?: true;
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

