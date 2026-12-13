/* The plug-in contract suite (specs/platforms/plugin-contract.md) for every manifest with the mock adapter. The real
   Facebook and Instagram adapters run the same suite with recorded responses in @contentbee/platforms-server. */
import { createMockAdapter, mockControls } from "../mock/adapter";
import { registry } from "../registry";
import { pluginContract } from "../testing/contract-suite";

for (const m of registry.all()) {
  pluginContract({
    manifest: m,
    make: () => {
      mockControls.reset();
      return createMockAdapter(m);
    },
    okCode: "ok",
    account: (state = "ok") => ({ id: "a1", platform: m.id, name: "Test", handle: "@test", accountType: m.accountTypes[0], followers: 1, token: { state, expiresAt: null }, secret: { access: "mock-token" } }),
    failNext: () => mockControls.failNext.push(m.id),
    checksState: true,
  });
}
