/* Builds `api` area by area: the real implementation where the area is switched on, the mock everywhere else. */
import { modeForArea, type ApiModeEnv } from "./real/mode";

export function composeApi<A extends Record<string, unknown>>(mock: A, real: Partial<A>, env: ApiModeEnv): A {
  const out: Record<string, unknown> = {};
  for (const area of Object.keys(mock)) {
    if (modeForArea(area, env) === "real") {
      const impl = real[area as keyof A];
      // Fail at start-up, not on the first click: an area was switched on that has no real implementation yet.
      if (!impl) throw new Error(`API area "${area}" is set to real but has no real implementation yet (lib/api/real).`);
      out[area] = impl;
    } else {
      out[area] = mock[area];
    }
  }
  return out as A;
}
