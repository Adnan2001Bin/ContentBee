/* Template databases: the global setup migrates `cb_template_<run>` once; each test file clones it
   (CREATE DATABASE … TEMPLATE) and drops it afterwards. Defaults match infra/docker-compose.test.yml. */
import { randomBytes } from "node:crypto";
import pg from "pg";
import { createDb, type DbHandle } from "../client";
import { migrateUp } from "../migrate";

export const TEST_ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://contentbee:contentbee@127.0.0.1:5433/contentbee";

export function urlFor(database: string, base = TEST_ADMIN_URL): string {
  const u = new URL(base);
  u.pathname = `/${database}`;
  return u.toString();
}

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: TEST_ADMIN_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

const ident = (name: string) => {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`bad database name ${name}`);
  return `"${name}"`;
};

export async function createEmptyDatabase(prefix = "cb_t"): Promise<{ name: string; url: string; drop: () => Promise<void> }> {
  const name = `${prefix}_${randomBytes(6).toString("hex")}`;
  await admin((c) => c.query(`create database ${ident(name)}`));
  return { name, url: urlFor(name), drop: () => dropDatabase(name) };
}

export async function dropDatabase(name: string): Promise<void> {
  await admin((c) => c.query(`drop database if exists ${ident(name)} with (force)`));
}

/** Creates and migrates a template database. Called once by the vitest global setup. */
export async function createTemplate(): Promise<string> {
  const db = await createEmptyDatabase("cb_template");
  await migrateUp(db.url);
  return db.name;
}

export type TestDb = DbHandle & { name: string; url: string; drop: () => Promise<void> };

/** A fresh, migrated database for one test file. Call drop() in afterAll. */
export async function createTestDatabase(template: string): Promise<TestDb> {
  const name = `cb_t_${randomBytes(6).toString("hex")}`;
  // Cloning fails while another session is connected to the template; retry briefly (parallel files).
  for (let i = 0; ; i++) {
    try {
      await admin((c) => c.query(`create database ${ident(name)} template ${ident(template)}`));
      break;
    } catch (e) {
      if (i >= 20 || !/being accessed by other users/.test((e as Error).message)) throw e;
      await new Promise((r) => setTimeout(r, 100 + Math.random() * 200));
    }
  }
  const url = urlFor(name);
  const h = createDb(url, { max: 4, applicationName: "contentbee-test" });
  return {
    ...h,
    name,
    url,
    drop: async () => {
      await h.close();
      await dropDatabase(name);
    },
  };
}

/** Drizzle wraps driver errors ("Failed query: …"); this gives the Postgres message and constraint name for assertions. */
export async function pgFailure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: { message?: string; constraint?: string; code?: string } };
    return [err.cause?.message ?? err.message, err.cause?.constraint, err.cause?.code].filter(Boolean).join(" | ");
  }
  throw new Error("expected the query to fail, but it succeeded");
}
