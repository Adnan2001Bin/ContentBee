/* The Instagram account logged in to this browser (handle and picture). Instagram's web shows one account at a time;
   the person switches accounts in Instagram to link another. */
import { avatarOk as isAvatarUrl } from "../../lib/hosts";
import { waitFor, type DriverCtx, type StepResult } from "../common";
import { instagramPage, loggedInHandle } from "./page";

export const DRIVER_VERSION = "instagram.accounts@1";

export async function accounts(_body: unknown, ctx: DriverCtx): Promise<StepResult> {
  const sel = instagramPage();
  const me = await waitFor(() => loggedInHandle(sel), "your profile link", 20_000, ctx);
  ctx.progress("read");
  const avatarUrl = me.avatar && isAvatarUrl(me.avatar) ? me.avatar : undefined;
  return { done: { accounts: [{ platform: "instagram", id: me.handle, name: me.handle, handle: me.handle, ...(avatarUrl ? { avatarUrl } : {}) }], loggedIn: { instagram: true } } };
}
