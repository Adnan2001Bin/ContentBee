/* Test helpers: the Graph API fake with recorded responses, and ready-made Meta adapters wired to it. */
import { manifest as facebookManifest } from "@contentbee/shared/platforms/facebook/manifest";
import { manifest as instagramManifest } from "@contentbee/shared/platforms/instagram/manifest";
import type { ConnectedAccount } from "@contentbee/shared/platforms/types";
import { createMetaAdapters } from "../index";
import { FAKE_APP, FAKE_IDS, fakeGraph, type FakeGraph } from "./fake-graph";

export * from "./fake-graph";

export const TEST_ORIGIN = "https://app.contentbee.test";

/** The Facebook and Instagram adapters talking to a fresh fake Graph. */
export function fakeMeta(opts: Parameters<typeof fakeGraph>[0] & { appOrigin?: string } = {}) {
  const graph: FakeGraph = fakeGraph(opts);
  const [facebook, instagram] = createMetaAdapters({ ...FAKE_APP, appOrigin: opts.appOrigin ?? TEST_ORIGIN, fetch: graph.fetch });
  return { graph, facebook, instagram };
}

/** A stored account as the engine hands it to an adapter. */
export function fakeAccount(platform: "facebook" | "instagram", state: "ok" | "expired" = "ok"): ConnectedAccount {
  const m = platform === "facebook" ? facebookManifest : instagramManifest;
  return {
    id: platform === "facebook" ? FAKE_IDS.page : FAKE_IDS.ig,
    platform: m.id,
    name: "Fashion Store",
    handle: "@fashionstore.test",
    accountType: m.accountTypes[0],
    followers: 1840,
    token: { state: "ok", expiresAt: null },
    secret: { access: state === "ok" ? FAKE_IDS.pageToken : FAKE_IDS.expiredToken },
  };
}
