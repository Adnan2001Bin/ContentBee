/* How the public marketing pages load their data without pulling the whole API (and the bundled demo data) into the
   first page load: the landing page sends its content in the HTML (prefetched on the server), and anything fetched in
   the browser imports the API only when it is needed. Plans on the real API use the small HTTP client directly. */
import { createHttpClient } from "@/lib/api/real/client";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";

const lazyApi = async () => (await import("@/lib/api")).api;

export const loadShowcase = async () => (await lazyApi()).marketing.showcase();
export const loadFaq = async () => (await lazyApi()).faq.list();
export const loadAutomation = async () => (await lazyApi()).automation.get();

type Plans = Awaited<ReturnType<Awaited<ReturnType<typeof lazyApi>>["plans"]["list"]>>;
const publicHttp = createHttpClient({ baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "", workspaceId: () => undefined });

export const plansAreReal = () => modeForArea("plans", readApiModeEnv()) === "real";
export const loadPlans = async (): Promise<Plans> => (plansAreReal() ? publicHttp.call<Plans>("plans.list") : (await lazyApi()).plans.list());
