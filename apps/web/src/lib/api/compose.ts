/* Builds `api` area by area: the real implementation where the area is switched on, the mock everywhere else. */
import { modeForArea, parseRealAreas, type ApiModeEnv } from "./real/mode";

/** (A5 fix) Full real mode (NEXT_PUBLIC_API_MODE=real) with an area that has no real implementation yet (billing until
 *  B11): that area stays on the mock, with a note in the browser console in development, instead of the app failing
 *  to start. An area listed by name in NEXT_PUBLIC_API_REAL_AREAS still fails at start-up: that is a wrong setting. */
export function composeApi<A extends Record<string, unknown>>(mock: A, real: Partial<A>, env: ApiModeEnv, note: (msg: string) => void = devNote): A {
  const out: Record<string, unknown> = {};
  const listed = parseRealAreas(env.realAreas);
  const mockOnly: string[] = [];
  for (const area of Object.keys(mock)) {
    if (modeForArea(area, env) === "real") {
      const impl = real[area as keyof A];
      if (impl) out[area] = impl;
      else if (listed.includes(area)) throw new Error(`API area "${area}" is set to real but has no real implementation yet (lib/api/real).`);
      else {
        out[area] = mock[area];
        mockOnly.push(area);
      }
    } else {
      out[area] = mock[area];
    }
  }
  if (mockOnly.length) note(`[api] Real mode: ${mockOnly.join(", ")} ${mockOnly.length === 1 ? "has" : "have"} no real implementation yet, so ${mockOnly.length === 1 ? "it uses" : "they use"} the mock data.`);
  return out as A;
}

function devNote(msg: string) {
  if (process.env.NODE_ENV !== "production") console.info(msg);
}
