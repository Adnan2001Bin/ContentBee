/* Onboarding step 2 is tone and voice only (owner 2026-12-24): no logo, no colours. And the draft never fails in silence:
   a refused autosave used to be an unhandled rejection (the "1 Issue" of the dev overlay on a read-only workspace). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { mockSub } from "@/mocks/api/billing";
import { getDb } from "@/mocks/state";
import { READ_ONLY_TEXT } from "@contentbee/shared/rules/billing";
import { OnboardingFlow } from "../onboarding-flow";

vi.mock("next/navigation", () => ({ usePathname: () => "/onboarding", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const AUTOSAVE_MS = 400;
const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

async function openStep(step: number) {
  window.history.replaceState(null, "", `/onboarding?step=${step}`);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <OnboardingFlow />
      <Toaster />
    </QueryClientProvider>,
  );
  await screen.findByRole("navigation", { name: "Setup steps" });
}

beforeEach(() => {
  sessionStorage.clear();
  window.scrollTo = vi.fn() as never;
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("onboarding step 2: voice", () => {
  it("asks for the tone only: no logo upload, no switch, no colour pickers", async () => {
    await openStep(2);
    expect(screen.getByRole("heading", { level: 1, name: "How your posts should sound" })).toBeInTheDocument();
    expect(screen.getByText("ContentBee writes every caption in this voice. You can change it later in Business brain.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Step 2: Voice" })).toHaveAttribute("aria-current", "step");
    const tones = within(screen.getByRole("radiogroup", { name: "Tone of voice" })).getAllByRole("radio");
    expect(tones.map((t) => t.textContent)).toHaveLength(getDb().onboarding.tones.length);
    expect(document.querySelectorAll('input[type="file"], input[type="color"]')).toHaveLength(0);
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    // not in the step, nor in the live preview beside it
    expect(document.body.textContent).not.toMatch(/logo|colou?r/i);
  });

  it("the sample caption and the preview follow the tone; the business shows as its initials", async () => {
    await openStep(2);
    const preview = screen.getByRole("region", { name: "Your business brain, live preview" });
    expect(within(preview).getByText("Tone and voice")).toBeInTheDocument();
    expect(within(preview).queryByRole("img")).not.toBeInTheDocument();
    expect(within(preview).getByText("FS")).toBeInTheDocument();
    const friendly = await within(preview).findByText(/.{20,}/, { selector: "[lang=en]" });
    const before = friendly.textContent!;
    // the same words in the step's sample
    expect(screen.getByText("Example of the tone").closest(".rounded-lg")).toHaveTextContent(before);

    await userEvent.click(screen.getByRole("radio", { name: /^Playful/ }));
    await waitFor(() => expect(within(preview).getByText("Playful")).toBeInTheDocument());
    const after = within(preview).getByText(/.{20,}/, { selector: "[lang=en]" }).textContent!;
    expect(after).not.toBe(before);
    expect(screen.getByText("Example of the tone").closest(".rounded-lg")).toHaveTextContent(after);
  });

  it("goes on without a logo or colours, and keeps the tone in the draft", async () => {
    await openStep(2);
    await userEvent.click(screen.getByRole("radio", { name: /^Playful/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("button", { name: "Step 3: Products" })).toHaveAttribute("aria-current", "step");
    await waitFor(() => expect(getDb().onboardingDraft).toMatchObject({ step: 3, tone: "Playful" }));
    // the demo workspace has its own colours: the draft brings none, so finishing leaves them alone
    expect(getDb().onboardingDraft).toMatchObject({ palette: [] });
    expect(getDb().onboardingDraft?.logo).toBeUndefined();
  });
});

describe("keeping the draft", () => {
  it("a save that fails is told, never left as an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const save = vi.spyOn(api.onboarding, "autosave").mockRejectedValue(new ApiError("The connection was lost.", "network"));
      await openStep(2);
      await waitFor(() => expect(save).toHaveBeenCalled());
      expect(await screen.findByText("Your last change isn't saved")).toBeInTheDocument();
      expect(screen.getByText("The connection was lost.")).toBeInTheDocument();
      await wait(20);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("a read-only workspace sends nothing and says why above the step", async () => {
    mockSub().state = "read_only";
    const save = vi.spyOn(api.onboarding, "autosave");
    await openStep(2);
    const main = within(screen.getByRole("main"));
    expect(main.getByText(READ_ONLY_TEXT)).toBeInTheDocument();
    expect(await main.findByRole("link", { name: "Resubscribe" })).toHaveAttribute("href", "/app/billing?resubscribe=1");
    await userEvent.click(screen.getByRole("radio", { name: /^Playful/ }));
    await wait(AUTOSAVE_MS + 150);
    expect(save).not.toHaveBeenCalled();
  });
});
