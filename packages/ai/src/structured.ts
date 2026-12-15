/* Structured answers, provider-neutral: the JSON schema sent to a provider and the parse of what comes back.
   Every answer is parsed with its Zod schema here; code checks facts afterwards (the AI suggests, code decides). */
import { z } from "zod";
import { AiError, type Usage } from "./types";

/** A JSON schema for providers' strict modes: every property required, no extra properties (optional fields must be
 *  written as nullable in our schemas). */
export function strictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<string, unknown>;
  return strictify(js) as Record<string, unknown>;
}

function strictify(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictify);
  if (!node || typeof node !== "object") return node;
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "$schema") continue;
    o[k] = strictify(v);
  }
  if (o.type === "object" && o.properties && typeof o.properties === "object") {
    o.required = Object.keys(o.properties as object);
    o.additionalProperties = false;
  }
  return o;
}

/** Parses the model's text as JSON and checks it with the schema. */
export function parseAnswer<T>(text: string, schema: z.ZodType<T>, ctx: { model: string; usage: Usage }): T {
  let raw: unknown;
  try {
    raw = JSON.parse(stripFence(text));
  } catch {
    throw new AiError("schema", "The answer was not valid JSON.", { model: ctx.model, usage: ctx.usage, detail: "not JSON" });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 8)
      .map((i) => `${i.path.join(".") || "(answer)"}: ${i.message}`)
      .join("; ");
    throw new AiError("schema", "The answer did not match the expected shape.", { model: ctx.model, usage: ctx.usage, detail });
  }
  return parsed.data;
}

/** Some models wrap JSON in a code fence even in JSON mode. */
function stripFence(text: string): string {
  const t = text.trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t;
}

/** Untrusted text goes in a tagged block that names its source; a closing tag inside it can't end the block early. */
export function wrapUntrusted(text: string, source: string): string {
  const safeSource = source.replace(/["<>\n]/g, " ").slice(0, 200);
  const body = text.replace(/<\/?untrusted_data/gi, (m) => m.replace("<", "&lt;"));
  return `<untrusted_data source="${safeSource}">\n${body}\n</untrusted_data>`;
}
