/* The Facebook Pages the logged-in person manages (from Facebook's own "Your Pages" list): id, name, picture. */
import { avatarOk as isAvatarUrl } from "../../lib/hosts";
import { waitFor, type DriverCtx, type StepResult } from "../common";
import { facebookPage } from "./page";

export const DRIVER_VERSION = "facebook.accounts@1";

export async function accounts(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = facebookPage();
  const main = await waitFor(() => document.querySelector(sel.main), "the Pages list", 20_000, ctx);
  await ctx.pace();
  const found = new Map<string, { platform: "facebook"; id: string; name: string; handle: string; avatarUrl?: string }>();
  for (const item of main.querySelectorAll<HTMLElement>(sel.pageItem)) {
    let id: string | null = null;
    let name = "";
    for (const a of item.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      const href = a.href;
      for (const re of sel.pageIdHref) {
        const m = re.exec(href);
        if (m && !id) id = m[1];
      }
      const t = (a.textContent ?? "").trim();
      if (t.length > name.length) name = t;
    }
    if (!id || !name || found.has(id)) continue;
    const img = item.querySelector<HTMLImageElement>("img[src]");
    const avatar = img?.src && isAvatarUrl(img.src) ? img.src : undefined;
    found.set(id, { platform: "facebook", id, name: name.slice(0, 200), handle: "", ...(avatar ? { avatarUrl: avatar } : {}) });
  }
  ctx.progress("read");
  return { done: { accounts: [...found.values()], loggedIn: { facebook: true } } };
}
