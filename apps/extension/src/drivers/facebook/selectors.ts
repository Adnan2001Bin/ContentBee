/* Facebook: EVERY selector and text pattern the Facebook drivers use, in one place, per UI language.
   UNVERIFIED against the real facebook.com: these were written from Facebook's public, accessible markup (roles,
   aria-labels, visible button words) and tested only on ContentBee's local fixture pages. The live check with the
   owner's TEST Page will show which need fixing. To fix one: change it here, bump DRIVER_VERSION in the driver that
   uses it, rebuild, and re-run `pnpm --filter @contentbee/extension test:drivers` (update the fixture to match). */
import type { Matcher } from "../common";

export type FacebookSelectors = {
  loginPassword: string;
  blockedText: RegExp;
  blockedUrl: RegExp;
  switchToPage: Matcher;
  composerTrigger: Matcher;
  dialog: string;
  composerBox: string;
  photoVideo: Matcher;
  fileInput: string;
  uploadBusy: string;
  mediaPreview: string;
  postButton: Matcher;
  article: string;
  postLink: string;
  postId: RegExp[];
  reactions: string;
  commentsText: RegExp;
  sharesText: RegExp;
  viewsText: RegExp;
  reachText: RegExp;
  main: string;
  pageItem: string;
  pageIdHref: RegExp[];
};

export const FACEBOOK: Record<string, FacebookSelectors> = {
  en: {
    loginPassword: 'input[name="pass"][type="password"]',
    blockedText: /(you['’]re temporarily blocked|your account has been (?:locked|suspended|disabled)|confirm (?:your identity|it['’]s you)|enter the characters you see|security check)/i,
    blockedUrl: /\/checkpoint\//,
    switchToPage: { selector: '[role="button"], button, a[role="link"]', text: /^(switch now|switch to page|switch profile)$/i, aria: /^(switch now|switch to page)$/i },
    composerTrigger: { selector: '[role="button"]', text: /^(what['’]s on your mind|create post|write something)/i, aria: /^(create post|what['’]s on your mind)/i },
    dialog: '[role="dialog"]',
    composerBox: '[contenteditable="true"][role="textbox"]',
    photoVideo: { selector: '[role="button"], button', aria: /^photo\/video$/i, text: /^photo\/video$/i },
    fileInput: 'input[type="file"]',
    uploadBusy: '[role="progressbar"]',
    mediaPreview: 'img[src^="blob:"], video[src^="blob:"], [data-visualcompletion="media-vc-image"]',
    postButton: { selector: '[role="button"], button', aria: /^post$/i, text: /^post$/i },
    article: '[role="article"]',
    postLink: 'a[href*="/posts/"], a[href*="/videos/"], a[href*="/reel/"], a[href*="story_fbid="], a[href*="/permalink/"]',
    postId: [/\/posts\/([\w-]+)/, /\/videos\/(\d+)/, /\/reel\/(\d+)/, /story_fbid=([\w-]+)/, /\/permalink\/(\d+)/],
    reactions: '[aria-label^="See who reacted"], [aria-label^="Like:"]',
    commentsText: /(\d[\d.,\s]*[KMB]?)\s+comments?\b/i,
    sharesText: /(\d[\d.,\s]*[KMB]?)\s+shares?\b/i,
    viewsText: /(\d[\d.,\s]*[KMB]?)\s+(?:views|plays)\b/i,
    reachText: /(\d[\d.,\s]*[KMB]?)\s+(?:people|accounts)\s+reached\b/i,
    main: '[role="main"]',
    pageItem: '[role="listitem"]',
    pageIdHref: [/facebook\.com\/profile\.php\?id=(\d+)/, /facebook\.com\/(\d{5,})\/?(?:[?#]|$)/],
  },
};

export const SUPPORTED_LANGS = Object.keys(FACEBOOK);
