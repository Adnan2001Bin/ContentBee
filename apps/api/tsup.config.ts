import { defineConfig } from "tsup";

// One self-contained file: the workspace packages ship TypeScript sources and the npm packages are bundled too,
// so the runtime image needs only Node and dist/main.js (no node_modules).
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  sourcemap: true,
  clean: true,
  noExternal: [/.*/],
  external: ["pg-native"],
  // Some bundled dependencies are CommonJS and call require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
