/** Two letters for an avatar or a workspace badge: the first letters of the first two words ("Fashion Store" → "FS"). */
export const initialsOf = (name: string, fallback = "WS") =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || fallback;
