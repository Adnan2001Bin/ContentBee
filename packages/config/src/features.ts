/* (I1) The server's feature switches that many packages read (set once at start from the config).

   IMAGE_ENGINE_ENABLED (`Config.imageEngine`): the image engine (A7/A7.5) is on. Off (the default, owner decision
   2026-12-24): ContentBee doesn't make or change images; posts use the owner's own photos exactly as uploaded, the
   quality gate checks them per platform, the engine's image on a post is ignored (kept, so turning the engine back
   on restores it) and a post without a photo asks the owner for one.

   The API (`buildApp`), the worker and the e2e server call `setImageEngine(config.imageEngine)` at start. Each test
   file is its own module world: the API harness sets it from its `imageEngine` option; the ai and engine packages'
   test setup turn it on so their A7-era tests keep the engine's rules, and I1's tests turn it off. */
let imageEngine = false;

/** Whether the image engine is on in this process (default off). */
export const imageEngineOn = (): boolean => imageEngine;

/** Set at start from IMAGE_ENGINE_ENABLED (and by tests). */
export function setImageEngine(on: boolean): void {
  imageEngine = on;
}
