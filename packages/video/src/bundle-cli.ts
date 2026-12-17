/* Bundles the Remotion templates into a folder (the worker image runs this at build time):
   tsx src/bundle-cli.ts <out dir> */
import { cp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { remotionBundle } from "./remotion-renderer";

const out = resolve(process.argv[2] ?? "remotion-bundle");
const made = await remotionBundle();
await rm(out, { recursive: true, force: true });
await cp(made, out, { recursive: true });
console.log(`Remotion bundle: ${out}`);
