/* Vitest global setup for the db package: migrates one template database per run (only with TEST_INFRA=1). */
import type { TestProject } from "vitest/node";
import { createTemplate, dropDatabase } from "./database";

declare module "vitest" {
  export interface ProvidedContext {
    dbTemplate: string;
  }
}

export default async function setup(project: TestProject) {
  if (process.env.TEST_INFRA !== "1") {
    project.provide("dbTemplate", "");
    return;
  }
  const name = await createTemplate();
  project.provide("dbTemplate", name);
  return async () => {
    await dropDatabase(name);
  };
}
