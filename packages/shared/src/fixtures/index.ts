/* All demo fixtures. Only src/mocks/ may import these: components read data through src/lib/api. */
export { audit, notifications } from "./activity";
export { analytics, weeklyReport } from "./analytics";
export { automation } from "./automation";
export { billing, invoices, plans, topups, usage } from "./billing";
export { businessKinds, type BusinessKind, type KindWords } from "./business-kinds";
export { campaigns } from "./campaigns";
export { faq } from "./faq";
export { onboarding } from "./onboarding";
export { regionOptions } from "./regions";
export { posts, qualityChecks } from "./posts";
export { photoSuggestions, products } from "./products";
export { jobs } from "./publishing";
export { research } from "./research";
export { SAMPLE_REEL, SAMPLE_REEL_ID, sampleReelMedia } from "./sample-video";
export { SAMPLE_PHOTOS, SAMPLE_DETAIL_PHOTO, SAMPLE_TALL_PHOTO, samplePhotoId, samplePhotoMedia, type SamplePhoto } from "./sample-photos";
export { telegram } from "./telegram";
export { video } from "./video";
export { accounts, clients, members, workspace } from "./workspace";

/** The fixed demo clock: Monday 6 April 2026, 10:00 workspace time (approved 2026-12-07). */
export const DEMO_NOW: string = "2026-04-06T10:00";
