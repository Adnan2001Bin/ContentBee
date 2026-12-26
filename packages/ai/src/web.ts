/* Reading a web page the owner gave us (security.md §4 SSRF rules): http(s) on the default ports only, every address
   the name resolves to must be public (no loopback, private, link-local, carrier-grade NAT, multicast or reserved
   ranges, v4 or v6), redirects are followed by hand (at most 3) and checked again, 5 s timeout, 1 MB at most, HTML or
   plain text only. What comes back is plain text for the model (scripts, styles and tags removed). */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { BRAND } from "@contentbee/shared/brand";

/** `published` (A4 fix): the page's own published date (YYYY-MM-DD) from its metadata, JSON-LD or <time>, when given. */
export type Page = { url: string; title: string; description: string; text: string; published?: string | null };
export type PageFetcher = (url: string) => Promise<Page>;

export class PageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PageError";
  }
}

const MAX_BYTES = 1_000_000;
const MAX_TEXT = 12_000;

/** "shop.example" → "https://shop.example/". Refuses anything that isn't a public web address. */
export function normalizeUrl(raw: string): URL {
  const t = raw.trim();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    throw new PageError("That doesn't look like a website address.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new PageError("Use a website address that starts with http or https.");
  if (u.username || u.password) throw new PageError("That doesn't look like a website address.");
  if (u.port && u.port !== "80" && u.port !== "443") throw new PageError("That doesn't look like a public website.");
  if (!u.hostname.includes(".") && !isIP(u.hostname)) throw new PageError("That doesn't look like a public website.");
  return u;
}

/** True for addresses a server must never be sent to by a user. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x) || x.startsWith("64:ff9b:") || x.startsWith("2001:db8");
  }
  return true;
}

/** `maxText`: characters of text kept (default 12,000 for the model; research's quote check keeps the whole page). */
export type FetchDeps = { fetch?: typeof fetch; resolve?: (host: string) => Promise<string[]>; timeoutMs?: number; maxText?: number };

const defaultResolve = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

async function checkHost(u: URL, resolve: (host: string) => Promise<string[]>) {
  const host = u.hostname.replace(/^\[|\]$/g, "");
  let addrs: string[];
  try {
    addrs = isIP(host) ? [host] : await resolve(host);
  } catch {
    throw new PageError("We couldn't find that website.");
  }
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new PageError("That doesn't look like a public website.");
}

export function safePageFetcher(deps: FetchDeps = {}): PageFetcher {
  const doFetch = deps.fetch ?? fetch;
  const resolve = deps.resolve ?? defaultResolve;
  return async (raw) => {
    let u = normalizeUrl(raw);
    const signal = AbortSignal.timeout(deps.timeoutMs ?? 5000);
    for (let hop = 0; hop <= 3; hop++) {
      await checkHost(u, resolve);
      let res: Response;
      try {
        res = await doFetch(u, { redirect: "manual", signal, headers: { accept: "text/html,text/plain;q=0.9", "user-agent": `${BRAND.name} page reader` } });
      } catch {
        throw new PageError("We couldn't open that website. Check the address and try again.");
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        u = normalizeUrl(new URL(loc, u).toString());
        continue;
      }
      if (!res.ok) throw new PageError("That website didn't answer. Check the address and try again.");
      const type = res.headers.get("content-type") ?? "";
      if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) throw new PageError("That address isn't a web page.");
      const html = await readCapped(res);
      return toPage(u.toString(), html, deps.maxText);
    }
    throw new PageError("That website sends us around in circles.");
  };
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (n < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

const NAMED: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»", eacute: "é", egrave: "è", aacute: "á", oacute: "ó", uacute: "ú", iacute: "í", ntilde: "ñ", uuml: "ü", ouml: "ö", auml: "ä", szlig: "ß", ccedil: "ç" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });

/** (A4 fix) The page's own published date: JSON-LD `datePublished`, the article/og meta tags, `itemprop` or a
 *  `<time datetime>`; YYYY-MM-DD, or null when the page gives none (or a date that can't be right). */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** (A5 fix) A "Published/Posted on …" date (never an "updated" one) in the page's visible text (ISO or English month names, the
 *  wording most templates print), as YYYY-MM-DD; null when there is none. Other languages' wording is a known gap. */
export function visibleDate(html: string): string | undefined {
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const lead = /(?:published|posted)(?:\s+on)?[:\s]+/i.source;
  const iso = text.match(new RegExp(`${lead}(\\d{4}-\\d{2}-\\d{2})`, "i"));
  if (iso) return iso[1];
  const mdy = text.match(new RegExp(`${lead}([A-Za-z]{3,9})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})`, "i"));
  const dmy = text.match(new RegExp(`${lead}(\\d{1,2})\\s+([A-Za-z]{3,9})\\.?,?\\s+(\\d{4})`, "i"));
  const parts = mdy ? { mon: mdy[1], day: mdy[2], year: mdy[3] } : dmy ? { mon: dmy[2], day: dmy[1], year: dmy[3] } : null;
  if (!parts) return undefined;
  const m = MONTHS.indexOf(parts.mon.slice(0, 3).toLowerCase());
  if (m < 0) return undefined;
  return `${parts.year}-${String(m + 1).padStart(2, "0")}-${parts.day.padStart(2, "0")}`;
}

export function publishedDate(html: string, today = new Date()): string | null {
  const tries = [
    html.match(/"datePublished"\s*:\s*"([^"]{8,40})"/i)?.[1],
    html.match(/<meta[^>]+(?:property|name)=["'](?:article:published_time|og:published_time|datePublished|date|pubdate|dc\.date|dcterms\.created)["'][^>]*content=["']([^"']{8,40})["']/i)?.[1],
    html.match(/<meta[^>]+content=["']([^"']{8,40})["'][^>]*(?:property|name)=["'](?:article:published_time|og:published_time|datePublished)["']/i)?.[1],
    html.match(/itemprop=["']datePublished["'][^>]*(?:content|datetime)=["']([^"']{8,40})["']/i)?.[1],
    html.match(/<time[^>]+datetime=["']([^"']{8,40})["']/i)?.[1],
    // (A5 fix) More places a date is kept when the page draws it in the browser: JSON-LD's upload or creation date,
    // other meta names, and a visible "Published 12 March 2025" line in the page's own text.
    html.match(/"(?:uploadDate|dateCreated)"\s*:\s*"([^"]{8,40})"/i)?.[1],
    html.match(/<meta[^>]+(?:property|name)=["'](?:parsely-pub-date|sailthru\.date|publish[-_]?date|publication[-_]date|citation_publication_date|DC\.date\.issued)["'][^>]*content=["']([^"']{8,40})["']/i)?.[1],
    visibleDate(html),
  ];
  for (const t of tries) {
    const m = t?.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) continue;
    const y = Number(m[1]);
    const d = `${m[1]}-${m[2]}-${m[3]}`;
    if (y >= 1995 && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && Date.parse(`${d}T00:00:00Z`) <= today.getTime() + 864e5) return d;
  }
  return null;
}

/** HTML → the page's title, meta description and readable text. */
export function toPage(url: string, html: string, maxText = MAX_TEXT): Page {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const description = decode(html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ?? html.match(/<meta[^>]+property=["']og:description["'][^>]*content=["']([^"']*)["']/i)?.[1] ?? "").trim().slice(0, 400);
  const text = decode(
    html
      .replace(/<(script|style|noscript|svg|template|title|head)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/(p|div|li|h[1-6]|section|article|br|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, maxText);
  return { url, title, description, text, published: publishedDate(html) };
}
