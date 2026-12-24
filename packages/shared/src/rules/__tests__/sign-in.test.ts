/* (G1) Redirect checks after a sign-in (no open redirect through callbackURL / ?next=), the plan and invite shapes
   carried through Google, and the plain error messages. */
import { describe, expect, it } from "vitest";
import { googleErrorText, isInviteToken, isPlanId, isSamePath, safeAppPath, safeRedirect } from "../sign-in";

describe("sign-in redirects", () => {
  it("allows only paths on our own site", () => {
    for (const ok of ["/", "/app", "/app/approvals?tab=waiting", "/reset-password", "/start?plan=growth"]) expect(isSamePath(ok)).toBe(true);
    for (const bad of [
      "",
      "app",
      "https://evil.example/app",
      "//evil.example/app",
      "/\\evil.example",
      "\\\\evil.example",
      "/app\n/evil",
      "/\t/evil.example",
      "javascript:alert(1)",
      " /app",
      "/" + "a".repeat(600),
      undefined,
      null,
      42,
    ]) expect(isSamePath(bad), String(bad)).toBe(false);
  });

  it("safeRedirect falls back for anything that isn't ours", () => {
    expect(safeRedirect("/reset-password", "/x")).toBe("/reset-password");
    expect(safeRedirect("https://evil.example", "/reset-password")).toBe("/reset-password");
    expect(safeRedirect(undefined, "/login")).toBe("/login");
  });

  it("safeAppPath keeps only pages inside the app", () => {
    expect(safeAppPath("/app")).toBe("/app");
    expect(safeAppPath("/app/calendar?view=week")).toBe("/app/calendar?view=week");
    expect(safeAppPath("/application")).toBeUndefined();
    expect(safeAppPath("/login")).toBeUndefined();
    expect(safeAppPath("//evil.example/app")).toBeUndefined();
    expect(safeAppPath("https://evil.example/app")).toBeUndefined();
  });

  it("plan ids and invite tokens have a fixed shape", () => {
    expect(isPlanId("growth")).toBe(true);
    expect(isPlanId("Growth")).toBe(false);
    expect(isPlanId("growth&x=1")).toBe(false);
    expect(isInviteToken("abcDEF0123456789_-xyzQ")).toBe(true);
    expect(isInviteToken("short")).toBe(false);
    expect(isInviteToken("has space in it 0123456789")).toBe(false);
  });

  it("every Google error comes back as a plain message", () => {
    expect(googleErrorText(null)).toBeNull();
    expect(googleErrorText("access_denied")).toMatch(/cancelled/);
    expect(googleErrorText("google_email_not_verified")).toMatch(/isn't verified/);
    expect(googleErrorText("invite_email_mismatch")).toMatch(/invite is for another email/);
    expect(googleErrorText("account_not_linked")).toMatch(/already an account/);
    expect(googleErrorText("state_mismatch")).toMatch(/didn't work/);
  });
});
