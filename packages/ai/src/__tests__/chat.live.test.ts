/* @live A6 (specs/ai/testing.md §9): the chat agent with the real model, by hand only
   (`AI_LIVE=1 AI_LIVE_MAX_USD=0.50 pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts chat`).
   Normal messages on fixed facts; what comes back goes through the same code as production (toDecision). The cost is
   printed. AI_RECORD=1 saves the answers for the recorded test. */
import { describe, expect, it } from "vitest";
import { chatTurn, type ChatFacts } from "../agents/chat";
import type { LlmProvider } from "../types";
import { dollars, LIVE, liveProvider, meter, spentSoFar } from "./live-env";
import { CHAT_CASES, CHAT_FACTS } from "./text-fixtures";

describe.skipIf(!LIVE)("@live A6: the chat agent picks one checked action", () => {
  let provider: LlmProvider;
  const ref = { workspaceId: "live", memberId: null };
  const turn = async (f: ChatFacts) => {
    const r = await chatTurn({ provider, meter }, ref, f, "<business_brain>Business: Juniper & Co, a small clothing shop.</business_brain>");
    console.log(`@live A6 [${f.role}] “${f.message}” → ${JSON.stringify(r.decision)} (so far ${dollars(spentSoFar().costMicros)})`);
    return r.decision;
  };

  it("is configured from env (keys never printed)", () => {
    const live = liveProvider();
    provider = live.provider;
    console.log(`@live ${live.label}`);
  });

  for (const c of CHAT_CASES) {
    it(`${c.name}`, async () => {
      const d = await turn({ ...CHAT_FACTS, ...c.facts });
      c.expect(d);
    });
  }

  it("the whole suite stays cheap", () => {
    console.log(`@live A6 total cost=${dollars(spentSoFar().costMicros)}`);
    expect(spentSoFar().costMicros).toBeLessThan(200_000);
  });
});
