/* What screens call a workspace that never finished setup, and what they say while nothing goes out of one (its plan
   ended, no card yet, suspended). */
import { describe, expect, it } from "vitest";
import { ADMIN_TEXT, adminWorkspaceName } from "../admin-permissions";
import { CHECKOUT_TEXT, READ_ONLY_TEXT } from "../billing";
import { initialsOf, workspaceLabel } from "../initials";
import { STOPPED_LABEL, STOPPED_TEXT, stoppedHomeText, stoppedOf, stoppedPostsText, type Stopped } from "../workspace-state";

describe("a workspace's name on screen", () => {
  it("its own name wins; without one it is \"Your workspace\", with letters from that label", () => {
    expect(workspaceLabel("Corner Bakery", { owner: "Sam Reed" })).toBe("Corner Bakery");
    expect(workspaceLabel("  Corner Bakery ")).toBe("Corner Bakery");
    for (const none of ["", "   ", null, undefined]) {
      expect(workspaceLabel(none)).toBe("Your workspace");
      expect(initialsOf(workspaceLabel(none))).toBe("YW");
    }
    expect(workspaceLabel("", { fallback: "your workspace" })).toBe("your workspace");
  });

  it("with its owner it is called after them (first name only, also from an email)", () => {
    expect(workspaceLabel("", { owner: "Sam Reed" })).toBe("Sam's workspace");
    expect(workspaceLabel("", { owner: " sam@new.example " })).toBe("sam's workspace");
    expect(workspaceLabel("", { owner: "  ", fallback: "Unnamed workspace" })).toBe("Unnamed workspace");
  });

  it("the admin area and its log never show an empty name", () => {
    expect(adminWorkspaceName({ name: "Corner Bakery", owner: { name: "Sam Reed" } })).toBe("Corner Bakery");
    expect(adminWorkspaceName({ name: "", owner: { name: "Sam Reed" } })).toBe("Sam's workspace");
    expect(adminWorkspaceName({ name: "", owner: { name: "" } })).toBe("Unnamed workspace");
    expect(adminWorkspaceName({ name: "", owner: null })).toBe("Unnamed workspace");
  });
});

describe("a workspace nothing goes out of", () => {
  const access = (state: string, readOnly = state === "read_only" || state === "checkout") => ({ access: { state, readOnly } });

  it("is one whose plan ended, that has no card yet, or that is suspended; a late payment keeps posting", () => {
    expect(stoppedOf(access("read_only"))).toBe("read_only");
    expect(stoppedOf(access("checkout"))).toBe("checkout");
    expect(stoppedOf({ ...access("active"), suspended: true })).toBe("suspended");
    // suspended wins: resubscribing wouldn't bring it back
    expect(stoppedOf({ ...access("read_only"), suspended: true })).toBe("suspended");
    for (const s of ["active", "trialing", "past_due", "unbilled"]) expect(stoppedOf(access(s)), s).toBeNull();
    for (const none of [null, undefined, {}]) expect(stoppedOf(none)).toBeNull();
  });

  it("a refused change gives the server's own sentence", () => {
    expect(STOPPED_TEXT).toEqual({ suspended: ADMIN_TEXT.suspendedWorkspace, checkout: CHECKOUT_TEXT, read_only: READ_ONLY_TEXT });
  });

  it("Home says what stopped and who can fix it, never that everything is on track", () => {
    expect(stoppedHomeText("read_only", true)).toBe("Your plan has ended. Nothing is planned, written or published until you resubscribe.");
    expect(stoppedHomeText("read_only", false)).toBe("The plan has ended. Nothing is planned, written or published until the owner resubscribes.");
    expect(stoppedHomeText("checkout", true)).toMatch(/^Nothing is planned, written or published yet\. Add a card/);
    expect(stoppedHomeText("checkout", false)).toMatch(/The owner still has to start the plan\.$/);
    for (const owner of [true, false]) expect(stoppedHomeText("suspended", owner)).toBe(ADMIN_TEXT.suspendedWorkspace);
  });

  it("a list of posts says nothing goes out, with who can change that", () => {
    expect(stoppedPostsText("read_only", true)).toBe("Nothing goes out until you resubscribe.");
    expect(stoppedPostsText("read_only", false)).toBe("Nothing goes out until the owner resubscribes.");
    expect(stoppedPostsText("checkout", true)).toBe("Nothing goes out until you start your plan.");
    expect(stoppedPostsText("checkout", false)).toBe("Nothing goes out until the owner starts the plan.");
    expect(stoppedPostsText("suspended", true)).toBe(stoppedPostsText("suspended", false));
    for (const s of Object.keys(STOPPED_LABEL) as Stopped[]) for (const owner of [true, false]) expect(stoppedPostsText(s, owner)).toMatch(/^Nothing goes out /);
  });
});
