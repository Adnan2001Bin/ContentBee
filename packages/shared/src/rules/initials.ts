/** The name screens show for a workspace. One that never finished setup has none yet: "Your workspace" on the customer's
 *  own screens; with its owner's name (the admin area), "Sam's workspace". `fallback` is for the middle of a sentence
 *  ("your workspace") and for the admin's lists when nobody owns it. Forms keep using the raw name. */
export function workspaceLabel(name: string | null | undefined, o: { owner?: string | null; fallback?: string } = {}): string {
  const own = name?.trim();
  if (own) return own;
  const first = o.owner?.trim().split(/[\s@]/)[0];
  return first ? `${first}'s workspace` : (o.fallback ?? "Your workspace");
}

/** Two letters for an avatar or a workspace badge: the first letters of the first two words ("Fashion Store" → "FS"). */
export const initialsOf = (name: string, fallback = "WS") =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || fallback;
