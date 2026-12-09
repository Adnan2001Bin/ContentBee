"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { useEffect, useState, type ReactNode } from "react";
import { ScenarioPanel } from "@/components/dev/scenario-panel";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useBrand } from "@/stores/brand";

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } },
      })
  );
  const hydrateBrand = useBrand((s) => s.hydrate);
  useEffect(() => hydrateBrand(), [hydrateBrand]);

  return (
    <QueryClientProvider client={client}>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange>
        <TooltipProvider delayDuration={300}>
          {children}
          <Toaster position="bottom-center" mobileOffset={{ bottom: 84 }} />
          <ScenarioPanel />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
