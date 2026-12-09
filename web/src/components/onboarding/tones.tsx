/* Tone of voice: icon and one-line description per tone key (the tone list itself comes from the API). */
import { Briefcase, Gem, PartyPopper, Smile } from "lucide-react";
import type { ReactNode } from "react";

export const TONE_ICONS: Record<string, ReactNode> = {
  Friendly: <Smile aria-hidden />,
  Elegant: <Gem aria-hidden />,
  Playful: <PartyPopper aria-hidden />,
  Professional: <Briefcase aria-hidden />,
};

export const TONE_DESC: Record<string, string> = {
  Friendly: "Warm, simple, a little emoji",
  Elegant: "Calm and refined",
  Playful: "Fun, cheeky, light",
  Professional: "Clear facts, no fuss",
};
