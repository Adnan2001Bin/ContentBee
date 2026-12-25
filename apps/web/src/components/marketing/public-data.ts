/* How the public marketing pages load their data without pulling the whole API (and the bundled demo data) into the
   first page load: the landing page sends its content in the HTML (prefetched on the server), and anything fetched in
   the browser imports the API only when it is needed. Plans on the real API use the small HTTP client directly. */
import { lazyApi, publicHttp } from "@/lib/api/public";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";

export const loadShowcase = async () => (await lazyApi()).marketing.showcase();
/** `captions` (AD2): the caption languages that are on, which one of the answers names. */
export const loadFaq = async (captions: readonly string[]) => (await lazyApi()).faq.list(captions);
export const loadAutomation = async () => (await lazyApi()).automation.get();

type Plans = Awaited<ReturnType<Awaited<ReturnType<typeof lazyApi>>["plans"]["list"]>>;

export const plansAreReal = () => modeForArea("plans", readApiModeEnv()) === "real";
export const loadPlans = async (): Promise<Plans> => (plansAreReal() ? publicHttp.call<Plans>("plans.list") : (await lazyApi()).plans.list());
