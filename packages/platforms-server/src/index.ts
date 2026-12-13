/* Real platform adapters (B8): Facebook Pages and Instagram through Meta's Graph API. They register themselves in the
   engine's adapter map in place of the mock; manifests stay in @contentbee/shared. Server only: never imported by the
   web app. */
import { manifest as facebookManifest } from "@contentbee/shared/platforms/facebook/manifest";
import { manifest as instagramManifest } from "@contentbee/shared/platforms/instagram/manifest";
import type { PlatformAdapter } from "@contentbee/shared/platforms/types";
import { createFacebookAdapter } from "./meta/facebook";
import { createGraph, type Fetch } from "./meta/graph";
import { createInstagramAdapter } from "./meta/instagram";

export { createFacebookAdapter } from "./meta/facebook";
export { createInstagramAdapter } from "./meta/instagram";
export { createGraph, GraphError, GRAPH_VERSION, waitFromHeaders, type Fetch, type Graph } from "./meta/graph";
export { mapGraphError } from "./meta/errors";
export { signRequest, verifySignedRequest, type SignedRequest } from "./meta/signed-request";

export const PLATFORMS_SERVER_PACKAGE = "@contentbee/platforms-server";

export type MetaConfig = {
  appId: string;
  appSecret: string;
  /** The app's public origin; Meta sends people back to `<origin>/app/oauth/<platform>`. */
  appOrigin: string;
  graphVersion?: string;
  /** A Facebook Login for Business configuration id (optional). */
  loginConfigId?: string;
  fetch?: Fetch;
};

/** Where Meta sends the person back after the login (list each one in the app's Valid OAuth Redirect URIs). */
export const metaRedirectUri = (appOrigin: string, platform: string) => `${appOrigin.replace(/\/$/, "")}/app/oauth/${platform}`;

/** The platforms whose accounts a Meta login connects (the data-deletion callback looks in all of them). */
export const META_PLATFORMS = [facebookManifest.id, instagramManifest.id];

/** The Facebook and Instagram adapters, sharing one Graph client. */
export function createMetaAdapters(cfg: MetaConfig): PlatformAdapter[] {
  const graph = createGraph({ appId: cfg.appId, appSecret: cfg.appSecret, version: cfg.graphVersion, fetch: cfg.fetch });
  const login = { redirectUri: (p: string) => metaRedirectUri(cfg.appOrigin, p), configId: cfg.loginConfigId };
  return [createFacebookAdapter(graph, login, facebookManifest), createInstagramAdapter(graph, login, instagramManifest)];
}

/** The real adapters the server's config asks for (none without a Meta app: the mock stands in). */
export function realAdapters(config: { appOrigin: string; meta: { appId: string; appSecret: string; graphVersion: string; loginConfigId?: string } | null }): PlatformAdapter[] {
  if (!config.meta) return [];
  return createMetaAdapters({ appId: config.meta.appId, appSecret: config.meta.appSecret, graphVersion: config.meta.graphVersion, loginConfigId: config.meta.loginConfigId, appOrigin: config.appOrigin });
}
