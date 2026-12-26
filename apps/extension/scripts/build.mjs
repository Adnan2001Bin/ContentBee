// Builds the extension (X1).
//   node scripts/build.mjs --mode=production   EXTENSION_API_ORIGIN=https://… required → dist/unpacked + zips
//   node scripts/build.mjs --mode=dev          localhost allowed (default http://localhost:4000) → dist/unpacked
//   node scripts/build.mjs --zip [--dev]       as above (dev with --dev or EXTENSION_DEV=1) + dist/<brand>-extension-<v>.zip
// Options: --api-origin=<origin> (or EXTENSION_API_ORIGIN), --out=<dir>, EXTENSION_PUBLIC_KEY (manifest key for a stable
// unpacked id; never in the store zip).
// The name, the colours and the code's letters come from the brand config (packages/shared/src/brand.ts); the icon is
// assets/icon.svg (the simplified mark, for small sizes).
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import sharp from "sharp";
import { fillBrand, manifestFor, resolveConfig } from "./config.mjs";
import { zip } from "./zip.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k, v.length ? v.join("=") : "true"];
  }),
);

const wantsZip = args.zip === "true";
const dev = args.mode === "dev" || args.dev === "true" || (wantsZip && process.env.EXTENSION_DEV === "1");
let cfg;
try {
  cfg = resolveConfig({ mode: dev ? "dev" : "production", apiOrigin: args["api-origin"] ?? process.env.EXTENSION_API_ORIGIN, publicKey: process.env.EXTENSION_PUBLIC_KEY });
} catch (err) {
  console.error(`Build refused: ${err.message}`);
  process.exit(1);
}
// brand.ts is TypeScript and pure data: bundle it in memory and import the result
const bundled = await build({ entryPoints: [resolve(root, "../../packages/shared/src/brand.ts")], bundle: true, format: "esm", write: false, logLevel: "warning" });
const { BRAND: brand } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`);
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const version = pkg.version;
const out = resolve(root, args.out ?? "dist/unpacked");

await rm(out, { recursive: true, force: true });
await mkdir(join(out, "icons"), { recursive: true });

const define = {
  __API_ORIGIN__: JSON.stringify(cfg.apiOrigin),
  __WS_ORIGIN__: JSON.stringify(cfg.wsOrigin),
  __VERSION__: JSON.stringify(version),
  __DEV__: JSON.stringify(cfg.mode === "dev"),
};
const common = { bundle: true, target: "chrome116", define, sourcemap: cfg.mode === "dev" ? "linked" : false, minify: cfg.mode !== "dev", legalComments: "none", logLevel: "warning" };
await build({ ...common, entryPoints: [join(root, "src/background.ts")], outfile: join(out, "background.js"), format: "esm" });
await build({ ...common, entryPoints: [join(root, "src/popup.ts")], outfile: join(out, "popup.js"), format: "iife" });
await build({ ...common, entryPoints: [join(root, "src/runner/content.ts")], outfile: join(out, "driver.js"), format: "iife" });
await build({ ...common, entryPoints: [join(root, "src/runner/hook.ts")], outfile: join(out, "hook.js"), format: "iife" });

await cp(join(root, "static"), out, { recursive: true });
for (const f of await filesOf(join(root, "static"))) await writeFile(join(out, relative(join(root, "static"), f)), fillBrand(await readFile(f, "utf8"), brand));
const svg = await readFile(join(root, "assets/icon.svg"));
for (const size of [16, 32, 48, 128]) await sharp(svg, { density: 384 }).resize(size, size).png().toFile(join(out, "icons", `icon${size}.png`));
await writeFile(join(out, "manifest.json"), JSON.stringify(manifestFor(cfg, version, { brand }), null, 2));

async function filesOf(dir) {
  const res = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) res.push(...(await filesOf(p)));
    else res.push(p);
  }
  return res.sort();
}
async function writeZip(name, { store }) {
  const entries = [];
  for (const f of await filesOf(out)) {
    const rel = relative(out, f).split("\\").join("/");
    if (rel.endsWith(".map")) continue;
    if (rel === "manifest.json") entries.push([rel, Buffer.from(JSON.stringify(manifestFor(cfg, version, { store, brand }), null, 2))]);
    else entries.push([rel, await readFile(f)]);
  }
  const file = join(root, "dist", name);
  await writeFile(file, zip(entries));
  console.log(`  ${relative(root, file)} (${Math.round((await stat(file)).size / 1024)} KB)`);
}

console.log(`Built ${brand.extension} ${version} (${cfg.mode}) for ${cfg.apiOrigin} → ${relative(root, out)}`);
if (wantsZip || cfg.mode === "production") await writeZip(`${brand.slug}-extension-${version}.zip`, { store: false });
if (cfg.mode === "production") await writeZip(`${brand.slug}-extension-${version}-store.zip`, { store: true });
