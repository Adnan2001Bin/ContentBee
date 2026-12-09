/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { Faq } from "../types";

/** "{enabledPlatforms}" and "{comingSoonPlatforms}" are filled from the platform registry. */
export const faq: Faq[] = [
  {
    q: "Do you need my social media passwords?",
    a: "No. You connect with each platform’s official login and choose what ContentBee may do. We never see or store your password, and you can disconnect at any time."
  },
  {
    q: "Will anything be posted without my OK?",
    a: "Not unless you turn on Autopilot. In Approval mode every post comes to you on Telegram or in the app first. You can set Autopilot per platform with your own rules."
  },
  {
    q: "Which languages can it write in?",
    a: "English, Spanish, French, German, Portuguese, Italian and Dutch today. A post can have captions in more than one language, and you choose the default per platform. More languages come with market packs."
  },
  {
    q: "Does the AI change my product photos?",
    a: "No. Your real product stays exactly as it is. The AI can add a background or text around it, and a check stops any post where the product looks different."
  },
  {
    q: "Which platforms work today?",
    a: "{enabledPlatforms} today. {comingSoonPlatforms} and others come next."
  },
  {
    q: "How do I pay?",
    a: "Monthly or yearly by card. Your products can be priced in any currency; local payment methods come with market packs. (Prices and payment details shown here are a design mock.)"
  }
];
