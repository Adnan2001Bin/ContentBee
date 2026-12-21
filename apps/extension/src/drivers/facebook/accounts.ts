/* The Facebook Pages the logged-in person manages (from Facebook's own "Pages you manage" list): the profile id, the
   name, the picture, and the Page's Business Suite asset id (the publish driver opens the Business Suite composer
   with it). */
import { avatarOk as isAvatarUrl } from "../../lib/hosts";
import { waitFor, type DriverCtx, type StepResult } from "../common";
import { facebookPage } from "./page";

export const DRIVER_VERSION = "facebook.accounts@2";

export async function accounts(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = facebookPage();
  const main = await waitFor(() => document.querySelector(sel.main), "the Pages list", 20_000, ctx);
  await ctx.pace();
  const found = new Map<string, { platform: "facebook"; id: string; name: string; handle: string; assetId?: string; avatarUrl?: string }>();
  // Facebook's real list (checked live on 2026-12-21) has no list items: each Page is a card with a picture link and a
  // name link to the same profile.php?id=… address. So group every Page link in the main area by its id.
  for (const a of main.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    let id: string | null = null;
    for (const re of sel.pageIdHref) {
      const m = re.exec(a.href);
      if (m) { id = m[1]; break; }
    }
    if (!id) continue;
    const have = found.get(id) ?? { platform: "facebook" as const, id, name: "", handle: "" };
    const t = (a.textContent ?? "").trim();
    if (t.length > have.name.length) have.name = t.slice(0, 200);
    if (!have.avatarUrl) {
      const img = a.querySelector<HTMLImageElement>("img[src]");
      const src = img?.src ?? a.querySelector("image")?.getAttribute("xlink:href") ?? a.querySelector("image")?.getAttribute("href") ?? "";
      if (src && isAvatarUrl(src)) have.avatarUrl = src;
    }
    found.set(id, have);
  }
  for (const [id, v] of found) if (!v.name) found.delete(id);
  // The card's other links (Messages: …?asset_id=…, Promote: …?page_id=…) carry the Page's asset id. A link belongs to
  // the Page whose profile links share its nearest container; a container holding two Pages is ambiguous and skipped.
  for (const a of main.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const m = sel.assetIdHref.exec(a.href);
    if (!m) continue;
    for (let box = a.parentElement; box && box !== main.parentElement; box = box.parentElement) {
      const ids = new Set<string>();
      for (const l of box.querySelectorAll<HTMLAnchorElement>("a[href]"))
        for (const re of sel.pageIdHref) {
          const p = re.exec(l.href);
          if (p) {
            ids.add(p[1]);
            break;
          }
        }
      if (!ids.size) continue;
      const page = ids.size === 1 ? found.get([...ids][0]) : undefined;
      if (page && !page.assetId) page.assetId = m[1];
      break;
    }
  }
  ctx.progress("read");
  return { done: { accounts: [...found.values()], loggedIn: { facebook: true } } };
}
