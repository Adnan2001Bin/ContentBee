/* The shared plug-in contract suite (the same tests the mock passes) for the real Facebook and Instagram adapters,
   against recorded Graph responses (fixtures/meta). */
import { manifest as facebook } from "@contentbee/shared/platforms/facebook/manifest";
import { manifest as instagram } from "@contentbee/shared/platforms/instagram/manifest";
import { pluginContract } from "@contentbee/shared/platforms/testing/contract-suite";
import type { PlatformAdapter } from "@contentbee/shared/platforms/types";
import { fakeAccount, fakeMeta, type FakeGraph } from "../testing";

for (const m of [facebook, instagram]) {
  const graphs = new WeakMap<PlatformAdapter, FakeGraph>();
  pluginContract({
    manifest: m,
    make: () => {
      const meta = fakeMeta({ containerPolls: 1, videoPolls: 1 });
      const a = m.id === "facebook" ? meta.facebook : meta.instagram;
      graphs.set(a, meta.graph);
      return a;
    },
    okCode: "AQB-login-code",
    account: (state = "ok") => fakeAccount(m.id as "facebook" | "instagram", state),
    // A transient Graph error (code 2) on the call that publishes.
    failNext: (a) => graphs.get(a)!.failNext(m.id === "facebook" ? /\/(feed|photos|videos|video_reels|photo_stories|video_stories)$/ : /\/media_publish$/, "error_transient", { method: "POST", status: 503 }),
  });
}
