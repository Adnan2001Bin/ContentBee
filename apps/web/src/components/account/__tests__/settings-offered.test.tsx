/* (AD2) The customer's pickers offer what ContentBee staff left on: a caption language that is off isn't in "Add
   language" any more, one the workspace uses stays, and its own country stays in the list when its pack isn't offered. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsPage } from "@/components/account/settings-page";
import { getDb } from "@/mocks/state";
import { systemDb } from "@/mocks/system";
import { languages } from "@contentbee/shared/markets/languages";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), usePathname: () => "/app/settings", useSearchParams: () => new URLSearchParams("tab=region") }));

describe("Settings → Region & languages", () => {
  it("a caption language staff switched off can't be added; the workspace's own languages stay", async () => {
    const own = getDb().workspace.languages.captions as string[];
    const free = languages.captionLanguages().filter((l) => !own.includes(l.code));
    const [off, on] = free;
    const kept = own[own.length - 1];
    systemDb().rows.captions_off = { value: [off.code, kept], at: getDb().nowMs };
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SettingsPage /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Add language" }));
    const pop = await screen.findByRole("dialog");
    await waitFor(() => expect(within(pop).queryByRole("button", { name: new RegExp(`${off.name}$`) })).not.toBeInTheDocument());
    expect(within(pop).getByRole("button", { name: new RegExp(`${on.name}$`) })).toBeInTheDocument();
    expect(screen.getAllByText(languages.get(kept).native).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Country")).toHaveValue(getDb().workspace.region.country);
  });
});
