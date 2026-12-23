/* Instagram: EVERY selector and text pattern the Instagram drivers use, in one place, per UI language.
   UNVERIFIED against the real instagram.com: written from Instagram's public web markup (aria-labels on the nav
   icons, dialog roles, button words) and tested only on ContentBee's local fixture pages. The live check with the
   owner's TEST Instagram will show which need fixing. To fix one: change it here, bump DRIVER_VERSION in the driver
   that uses it, rebuild, and re-run the driver tests (update the fixture to match). */
import type { Matcher } from "../common";

export type InstagramSelectors = {
  loginPassword: string;
  blockedText: RegExp;
  blockedUrl: RegExp;
  /** The nav link to the logged-in profile: an <a href="/handle/"> holding the profile picture. */
  profilePicture: string;
  newPost: string;
  createMenuPost: Matcher;
  dialog: string;
  fileInput: string;
  /** Live 2026-12-21: the dialog's `form > input[type=file][multiple]`. */
  createFileInput: string;
  reelsNoticeOk: Matcher;
  next: Matcher;
  captionBox: string;
  /** The caption's character counter next to the box ("0/2,200"): what Instagram's editor really holds. */
  captionCounter: RegExp;
  /** Instagram's hashtag/mention suggestion list under the caption box, and the words of one of its rows. */
  captionSuggest: string;
  captionSuggestRow: RegExp;
  /** Where a post page shows its caption (live 2026-12-22: no h1, no article; the right-hand panel in main or a dialog). */
  postPanel: string;
  share: Matcher;
  shared: RegExp;
  shareFailed: RegExp;
  gridLink: string;
  postId: RegExp[];
  caption: string;
  likesText: RegExp;
  viewsText: RegExp;
  commentsText: RegExp;
  /* (R4) comments on our own post (UNVERIFIED against the real site) */
  /** One comment: a list item in the post's panel holding the commenter's profile link and the comment's words. */
  comment: string;
  /** The commenter's profile link inside a comment. */
  commentAuthor: string;
  /** The comment's own link (its time): /p/<code>/c/<comment id>/. */
  commentLink: string;
  commentIdHref: RegExp;
  /** Words in a comment row that are not its text ("12 likes", "Reply", "1d", "See translation"). */
  commentNoise: RegExp;
  replyButton: Matcher;
  /** The post's comment box (a reply goes in it after "Reply", with "@handle " already there). */
  replyBox: string;
  replySubmit: Matcher;
  /** (R4 fix 1) Who Instagram would comment as (group 1), when the page says it. */
  identity: RegExp;
  /** A post that was deleted or isn't visible ("Sorry, this page isn't available."). */
  goneText: RegExp;
};

export const INSTAGRAM: Record<string, InstagramSelectors> = {
  en: {
    loginPassword: 'input[name="password"][type="password"]',
    blockedText: /(we suspended your account|your account has been (?:disabled|suspended)|try again later|confirm it['’]s you|help us confirm)/i,
    blockedUrl: /\/(challenge|accounts\/suspended)\//,
    profilePicture: 'a[href] img[alt$="profile picture"]',
    newPost: 'svg[aria-label="New post"], svg[aria-label="Create"]',
    createMenuPost: { selector: 'a[role="link"], [role="menuitem"]', text: /^post$/i, aria: /^post$/i },
    dialog: '[role="dialog"]',
    fileInput: 'input[type="file"]',
    createFileInput: 'form input[type="file"][multiple]',
    reelsNoticeOk: { selector: '[role="button"], button', text: /^ok$/i },
    next: { selector: '[role="button"], button', text: /^next$/i },
    captionBox: '[contenteditable="true"][aria-label^="Add a caption"], [contenteditable="true"][aria-label^="Write a caption"]', // live 2026-12-22: "Add a caption..."
    share: { selector: '[role="button"], button', text: /^share$/i },
    shared: /your (?:post|reel) has been shared/i,
    shareFailed: /(couldn['’]t be shared|could not be shared|something went wrong)/i,
    captionCounter: /^(\d[\d,.\u00a0 ]*)\s*\/\s*2[,.\u00a0 ]?200$/,
    captionSuggest: '[role="listbox"], [role="option"]',
    captionSuggestRow: /^[#@][\p{L}\p{N}_.]+ ?[\d.,]+\s*[KMB]? ?posts?$/iu,
    postPanel: '[role="dialog"], main',
    gridLink: 'main a[href*="/p/"], main a[href*="/reel/"]',
    postId: [/\/(?:p|reel)\/([\w-]+)/],
    caption: "h1",
    likesText: /(\d[\d.,\s]*[KMB]?)\s+likes?\b/i,
    viewsText: /(\d[\d.,\s]*[KMB]?)\s+(?:views|plays)\b/i,
    commentsText: /view all\s+(\d[\d.,\s]*[KMB]?)\s+comments?\b/i,
    comment: '[role="dialog"] ul li, main ul li',
    commentAuthor: 'a[href^="/"]',
    commentLink: 'a[href*="/c/"]',
    commentIdHref: /\/c\/(\d+)\/?/,
    commentNoise: /^(?:\d[\d.,]*[KMB]?\s+likes?|reply|see translation|view replies.*|hide replies|\d+\s*[smhdwy]|\d+\s*(?:min|hr|wk)s?|edited|liked by .+|pinned)$/i,
    replyButton: { selector: '[role="button"], button', text: /^reply$/i },
    replyBox: 'textarea[aria-label^="Add a comment"], [contenteditable="true"][aria-label^="Add a comment"]',
    replySubmit: { selector: '[role="button"], button', text: /^post$/i },
    identity: /^(?:you['’]re |you are )?(?:comment(?:ing)?|reply(?:ing)?|post(?:ing)?)\s+as\s+@?(.+?)\s*(?:[.…:]|$)/i,
    goneText: /(sorry, this page isn['’]t available|the link you followed may be broken|post isn['’]t available)/i,
  },
};

export const SUPPORTED_LANGS = Object.keys(INSTAGRAM);
