import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PlatformChip } from "@/components/platform/platform-icon";
import { StatusBadge } from "@/components/post/status-badge";
import { QueryState } from "@/components/ui/query-state";
import { api } from "@/lib/api";
import { useScenario } from "@/mocks/scenario";

function Products() {
  const q = useQuery({ queryKey: ["products"], queryFn: api.products.list });
  return (
    <QueryState query={q} loading={<p>Loading…</p>} empty={{ title: "No products yet" }}>
      {(ps) => <ul>{ps.map((p) => <li key={p.id}>{p.name}</li>)}</ul>}
    </QueryState>
  );
}

const renderWithQuery = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe("components", () => {
  it("shows the post status in words", () => {
    render(<StatusBadge status="reconnect" />);
    expect(screen.getByText("Needs reconnect")).toBeInTheDocument();
  });

  it("platform chips come from the registry; coming-soon ones can't be picked", async () => {
    const onToggle = vi.fn();
    render(
      <>
        <PlatformChip id="instagram" onToggle={onToggle} />
        <PlatformChip id="tiktok" onToggle={onToggle} />
      </>
    );
    await userEvent.click(screen.getByRole("button", { name: /Instagram/ }));
    expect(onToggle).toHaveBeenCalledWith("instagram");
    expect(screen.getByRole("button", { name: /TikTok/ })).toBeDisabled();
  });

  it("QueryState shows data, then the empty and error states", async () => {
    const { unmount } = renderWithQuery(<Products />);
    expect(await screen.findByText("Floral Maxi Dress")).toBeInTheDocument();
    unmount();

    useScenario.setState({ forced: "empty" });
    const empty = renderWithQuery(<Products />);
    expect(await screen.findByText("No products yet")).toBeInTheDocument();
    empty.unmount();

    useScenario.setState({ forced: "error" });
    renderWithQuery(<Products />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load/);
    expect(screen.getByRole("button", { name: /Try again/ })).toBeInTheDocument();
  });
});
