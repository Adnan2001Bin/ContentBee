/* The countries a business can pick in onboarding ("Where do you sell?"). Since B4 they come from the market packs
   (markets/registry.ts); this export stays for the mock and the seeds. */
import { markets } from "../markets/registry";
import type { WorkspaceRegion } from "../markets/types";

export const regionOptions: WorkspaceRegion[] = markets.regions();
