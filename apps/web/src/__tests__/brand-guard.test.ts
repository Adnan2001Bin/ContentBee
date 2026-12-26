/* (BR1) The brand guard. Nothing a customer reads says the product's old name, and the new one is written in one place:
   packages/shared/src/brand.ts. The source is read the way a customer meets it: only words that can reach a screen, an
   email, a chat, a file name or an AI prompt count (string literals, templates, JSX text), never comments, module names
   or identifiers, which are ours and keep the old name (DECISIONS 2026-12-26). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { BRAND } from "@contentbee/shared/brand";

const ROOT = join(process.cwd(), "../..");
const OLD = /content[\s_-]?bee/i;
/** The packages' names, which appear in texts about building the code. */
const PACKAGES = /@contentbee\/[\w*-]+/g;

/** Everything that writes words for a customer: the app and its demo, the API's messages and emails, the bot, billing,
 *  the publishing engine's reasons, the AI's prompts, the browser extension. */
const CODE = [
  "apps/web/src", "apps/api/src", "apps/worker/src", "apps/extension/src",
  ...["ai", "billing", "config", "db", "engine", "media", "platforms-server", "shared", "telegram", "video"].map((p) => `packages/${p}/src`),
];
/** Files that are shown as they are: the extension's pages and texts, its store listing, guide and privacy policy, the
 *  web app's styles, pictures and link-preview text. */
const TEXT = ["apps/extension/static", "apps/extension/README.md", "apps/extension/STORE.md", "apps/extension/PRIVACY.md", "apps/web/public", "apps/web/src/app"];

/** Words that stay, each with its reason. An entry that is no longer in the code fails the test. */
const ALLOWED: Record<string, { words: string[]; why: string }> = {
  "apps/api/src/main.ts": { words: ["contentbee-api"], why: "the database's list of connections" },
  "apps/worker/src/worker.ts": { words: ["contentbee-worker", "contentbee-worker-system"], why: "the database's list of connections" },
  "packages/db/src/cli.ts": { words: ["contentbee-admin-grant", "contentbee-admin-totp"], why: "the database's list of connections" },
  "packages/db/src/client.ts": { words: ["contentbee"], why: "the database's list of connections" },
  "packages/db/src/migrate.ts": { words: ["contentbee-migrate"], why: "the database's list of connections" },
  "packages/db/src/seed/ids.ts": { words: ["contentbee-seed:"], why: "the seed's fixed ids are made from it" },
  "packages/ai/src/providers/recorded.ts": { words: ["ContentBee"], why: "the name the AI answers were recorded with (tests only)" },
};

const isTest = (path: string) => /(^|\/)(__tests__|testing)\/|\.(test|spec)\.[a-z]+$|\.test-d\.ts$/.test(path);
function filesOf(path: string): string[] {
  const full = join(ROOT, path);
  if (extname(path)) return [path];
  return readdirSync(full, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(ROOT, join(e.parentPath, e.name)).replaceAll("\\", "/"));
}
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** The words of a source file that match: what a literal says, without comments, imports and names in the code. */
function wordsIn(code: string, file: string, pattern: RegExp): string[] {
  if (!pattern.test(code.replace(PACKAGES, ""))) return [];
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isRegularExpressionLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) {
      if (pattern.test(n.text.replace(PACKAGES, ""))) found.push(n.text.trim());
    }
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
}

const sources = CODE.flatMap(filesOf).filter((f) => /\.(ts|tsx)$/.test(f) && !isTest(f));

describe("the brand guard", () => {
  it("reads what a customer sees, and only that", () => {
    const code = [
      `import { x } from "@contentbee/shared/x"; // ContentBee in a comment`,
      `const contentbeeThing = "a"; /* the ContentBee extension */`,
      `const a = "Welcome to ContentBee"; const b = \`Your \${a} contentbee file\`; const c = <p title="hi">Open ContentBee now</p>;`,
    ].join("\n");
    expect(wordsIn(code, "sample.tsx", OLD)).toEqual(["Welcome to ContentBee", "contentbee file", "Open ContentBee now"]);
    expect(sources.length).toBeGreaterThan(400);
  });

  it("no words for a customer say the old name", () => {
    const left = sources.flatMap((f) => wordsIn(read(f), f, OLD).filter((w) => !ALLOWED[f]?.words.includes(w)).map((w) => `${f}: ${w.replace(/\s+/g, " ").slice(0, 120)}`));
    expect(left, `The product is ${BRAND.name}: use BRAND from @contentbee/shared/brand`).toEqual([]);
  });

  it("the list of exceptions has nothing that is gone from the code", () => {
    const gone = Object.entries(ALLOWED).flatMap(([f, { words }]) => words.filter((w) => !wordsIn(read(f), f, OLD).includes(w)).map((w) => `${f}: ${w}`));
    expect(gone).toEqual([]);
  });

  it("the extension's pages, texts and store listing, and the site's styles and pictures, don't either", () => {
    const shown = TEXT.flatMap(filesOf).filter((f) => /\.(html|css|json|md|svg|txt|webmanifest)$/.test(f));
    expect(shown).toEqual(expect.arrayContaining(["apps/extension/static/_locales/en/messages.json", "apps/extension/static/popup.html", "apps/web/public/brand/wordmark.svg", "apps/web/src/app/opengraph-image.alt.txt"]));
    const left = shown.filter((f) => OLD.test(read(f).replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, "").replace(PACKAGES, "")));
    expect(left).toEqual([]);
    // the few files that can't read the config have today's name written in them
    expect(read("apps/web/src/app/opengraph-image.alt.txt")).toContain(BRAND.name);
    for (const f of ["README.md", "STORE.md", "PRIVACY.md"]) expect(read(`apps/extension/${f}`), f).toContain(BRAND.extension);
  });

  it("the new name is written once: everything else takes it from the brand config", () => {
    const name = new RegExp(BRAND.name, "i");
    const copies = sources.filter((f) => f !== "packages/shared/src/brand.ts").flatMap((f) => wordsIn(read(f), f, name).map((w) => `${f}: ${w.slice(0, 120)}`));
    for (const f of filesOf("apps/extension/static")) if (name.test(read(f))) copies.push(f);
    expect(copies).toEqual([]);
  });

  it("every logo file the brand config names is there", () => {
    const paths = (o: object): string[] => Object.values(o).flatMap((v: string | object) => (typeof v === "string" ? [v] : paths(v)));
    const missing = paths(BRAND.logo).filter((p) => !existsSync(join(ROOT, "apps/web/public", p)));
    expect(missing).toEqual([]);
  });
});
