/* Facebook: EVERY selector and text pattern the Facebook drivers use, in one place, per UI language.
   Page posts go through the Meta Business Suite composer (business.facebook.com/latest/composer/?asset_id=…, owner
   decision 2026-12-21): it posts as the Page with no profile switching. Its selectors come from the live layout read
   on the owner's TEST Page on 2026-12-21 (no clicks were made then: what "Post to", "Add photo/video" and "Publish"
   open is still unverified). The rest is UNVERIFIED against the real facebook.com: these were written from Facebook's public, accessible markup (roles,
   aria-labels, visible button words) and tested only on ContentBee's local fixture pages. The live check with the
   owner's TEST Page will show which need fixing. To fix one: change it here, bump DRIVER_VERSION in the driver that
   uses it, rebuild, and re-run `pnpm --filter @contentbee/extension test:drivers` (update the fixture to match). */
import type { Matcher } from "../common";

export type FacebookSelectors = {
  loginPassword: string;
  blockedText: RegExp;
  blockedUrl: RegExp;
  /* Business Suite composer */
  /** The "ad post" info banner's Close button (closed only when it covers something). */
  bannerClose: Matcher;
  /** "Post to": the combobox that shows the chosen accounts ("Test Account and abtech2001"). */
  postTo: Matcher;
  /** The words of the "Post to" section around that combobox. */
  postToLabel: RegExp;
  /** The open account list of "Post to" (live 2026-12-21: role=listbox, aria-multiselectable=true). */
  postToList: string;
  /** One account in that list (live: role=option, selected = aria-selected="true"; no checkboxes). */
  postToOption: string;
  /** The platform badge inside an option (live: <img alt="Facebook"> / <img alt="Instagram">). */
  platformBadge: string;
  instagramMark: RegExp;
  addMedia: Matcher;
  /** A menu item "Add photo/video" may open first (upload from this computer). */
  uploadFromComputer: Matcher;
  fileInput: string;
  uploadBusy: string;
  mediaPreview: string;
  /** The "Media" section's first words (the section holding "Add photo/video"). */
  mediaSectionLabel: RegExp;
  /** Signs, once per added file, that Business Suite took it (live 2026-12-21: "1080 x 1350 · Edit photo · Remove
   *  photo"; the thumbnails are fbcdn images, not blob: previews). Global regexes: they are counted. */
  mediaAddedSigns: RegExp[];
  captionBox: Matcher;
  /** Switches that must stay off: Facebook Story, Boost (paid), Set date and time (we post now). */
  mustBeOff: Matcher[];
  publishButton: Matcher;
  /** Signs the post went out (text on the page after Publish). */
  publishedText: RegExp;
  publishFailedText: RegExp;
  /** Facebook refusing a file after it was attached. */
  uploadRejectedText: RegExp;
  /* the public Page and posts */
  article: string;
  postLink: string;
  /** A photo's own page link (its caption shows there in full). */
  photoLink: string;
  /** Business Suite's dialog after a post went out ("Are there more posts you want to …"): a sign it was published. */
  afterPublishDialog: RegExp;
  postId: RegExp[];
  reactions: string;
  /** A post's own action buttons: on a photo page (new-style Pages) there is no [role=article], only these. */
  postActions: string;
  commentsText: RegExp;
  sharesText: RegExp;
  viewsText: RegExp;
  reachText: RegExp;
  /** (R3 follow-up) A new-style Page's feed unit (no role=article, live R1: marked only by aria-posinset). */
  feedUnit: string;
  /** The words of a post that was deleted or can't be seen ("This content isn't available right now"). */
  goneText: RegExp;
  /* (R4) comments on our own post */
  /** One comment (live markup, unverified: an article labelled "Comment by …"; replies are "Reply by …"). */
  comment: string;
  /** A comment's own label: group 1 = the commenter's display name. */
  commentLabel: RegExp;
  /** A reply's own label (a reply under a comment): group 1 = who replied. */
  replyLabel: RegExp;
  /** The comment's text inside it. */
  commentText: string;
  /** A comment's own link (its time), holding Facebook's comment id. */
  commentLink: string;
  commentIdHref: RegExp;
  /** The comment's "Reply" button. */
  replyButton: Matcher;
  /** The reply box that opens under the comment. */
  replyBox: Matcher;
  /** The reply box's own send button (when Facebook shows one; else Enter sends it). */
  replySubmit: Matcher;
  /** (R4 fix 1) Who Facebook would comment or reply as: group 1 = the name ("Comment as …", "Reply as …", "You're
   *  commenting as …"). Read from the boxes' labels and the page's own short notices, never from comments. */
  identity: RegExp;
  /* (R4 fix 1) Business Suite's Facebook comments inbox (replies go out as the Page, no profile switching) */
  /** The inbox's Facebook comments view (anything else, e.g. Messenger, is never read). */
  inboxPath: RegExp;
  /** A clickable row of the comment list. */
  inboxItem: string;
  /** The reply composer of the open comment. */
  inboxBox: string;
  /** Its words (label or placeholder) that say it is a reply/comment box. */
  inboxBoxLabel: RegExp;
  /** The composer's own send button. */
  inboxSend: Matcher;
  /* the Pages list */
  main: string;
  pageIdHref: RegExp[];
  /** The Page's Business Suite asset id in a card's other links (Messages, Promote). */
  assetIdHref: RegExp;
};

const BTN = '[role="button"], button';

export const FACEBOOK: Record<string, FacebookSelectors> = {
  en: {
    loginPassword: 'input[name="pass"][type="password"]',
    blockedText: /(you['’]re temporarily blocked|your account has been (?:locked|suspended|disabled)|confirm (?:your identity|it['’]s you)|enter the characters you see|security check)/i,
    blockedUrl: /\/checkpoint\//,
    bannerClose: { selector: BTN, text: /^close$/i, aria: /^close$/i },
    postTo: { selector: '[role="combobox"]' },
    postToLabel: /^post to\b/i,
    postToList: '[role="listbox"][aria-multiselectable="true"], [role="listbox"]',
    postToOption: '[role="option"]',
    platformBadge: "img[alt], [aria-label]",
    instagramMark: /^instagram$/i,
    addMedia: { selector: BTN, text: /^add photo\/video$/i, aria: /^add photo\/video$/i },
    uploadFromComputer: { selector: '[role="menuitem"], [role="option"], [role="button"], button', text: /^upload(?: photos?(?:\/| or | and )?videos?)?(?: from (?:your )?(?:computer|desktop|device))?$/i, aria: /^upload(?: from (?:your )?(?:computer|desktop|device))?$/i },
    fileInput: 'input[type="file"]',
    uploadBusy: '[role="progressbar"]',
    mediaPreview: 'img[src^="blob:"], video[src^="blob:"], [data-visualcompletion="media-vc-image"]',
    mediaSectionLabel: /^media\b/i,
    mediaAddedSigns: [/\bremove (?:photo|video)\b/gi, /\bedit (?:photo|video)\b/gi, /\b\d{2,5} ?[x×] ?\d{2,5}\b/g],
    captionBox: { selector: '[role="combobox"], [contenteditable="true"], [role="textbox"]', aria: /^write into the dialogue box/i },
    mustBeOff: [
      { selector: '[role="switch"], input[type="checkbox"]', aria: /^share to facebook story$/i },
      { selector: '[role="switch"], input[type="checkbox"]', aria: /^boost/i },
      { selector: '[role="switch"], input[type="checkbox"]', aria: /^set date and time$/i },
    ],
    publishButton: { selector: BTN, text: /^publish( to facebook)?$/i, aria: /^publish( to facebook)?$/i }, // live 2026-12-22: "Publish to Facebook" once only the Page is chosen
    publishedText: /(your post (?:was|has been|is) (?:published|shared|now live)|post (?:published|shared)(?: successfully)?|published successfully)/i,
    publishFailedText: /(couldn['’]t (?:publish|post|share)|failed to (?:publish|post)|something went wrong)/i,
    uploadRejectedText: /(file type (?:is )?not supported|unsupported file|can['’]t upload (?:this|your) (?:file|photo|video)|(?:photo|video|file) (?:couldn['’]t|could not) be uploaded)/i,
    article: '[role="article"]',
    photoLink: 'a[href*="/photo/?fbid="], a[href*="/photo.php?fbid="]',
    afterPublishDialog: /are there more posts you want/i,
    postLink: 'a[href*="/posts/"], a[href*="/videos/"], a[href*="/reel/"], a[href*="story_fbid="], a[href*="/permalink/"], a[href*="/photo/?fbid="], a[href*="/photo.php?fbid="]',
    postId: [/\/posts\/([\w-]+)/, /\/videos\/(\d+)/, /\/reel\/(\d+)/, /story_fbid=([\w-]+)/, /\/permalink\/(\d+)/, /[?&]fbid=([\w-]+)/],
    reactions: '[aria-label^="See who reacted"], [aria-label^="Like:"]',
    // Live 2026-12-22: the photo page of a new-style Page post: "React with Like to <Page>'s post", "Comment on …".
    // (R3 follow-up) a post page's own buttons in the newer layout ("Like", "Leave a comment", "Remove Like") and the
    // comment box under it: signs the post itself is shown, never numbers.
    postActions: '[aria-label^="React with Like to"], [aria-label^="Comment on"][aria-label$="post"], [role="button"][aria-label="Like"], [role="button"][aria-label="Remove Like"], [role="button"][aria-label="Leave a comment"], [role="button"][aria-label="Comment"], [contenteditable="true"][aria-label^="Write a comment"], [contenteditable="true"][aria-label^="Comment as"]',
    commentsText: /(\d[\d.,\s]*[KMB]?)\s+comments?\b/i,
    sharesText: /(\d[\d.,\s]*[KMB]?)\s+shares?\b/i,
    viewsText: /(\d[\d.,\s]*[KMB]?)\s+(?:views|plays)\b/i,
    reachText: /(\d[\d.,\s]*[KMB]?)\s+(?:people|accounts)\s+reached\b/i,
    feedUnit: "[aria-posinset]",
    goneText: /(this content isn['’]t available(?: right now)?|this (?:post|page) isn['’]t available|the link you followed may be broken|content not found)/i,
    comment: '[role="article"][aria-label^="Comment by"], [role="article"][aria-label^="Reply by"]',
    commentLabel: /^comment by (.+?)(?:\s+(?:\d+\s*(?:s|m|h|d|w|y|min|mins|hr|hrs)\b.*|(?:a few|a|an|\d+) (?:second|minute|hour|day|week|month|year)s? ago.*|just now.*))?$/i,
    replyLabel: /^reply by (.+?)(?:\s+to\s+.+?)?(?:\s+(?:\d+\s*(?:s|m|h|d|w|y)\b.*|(?:a few|a|an|\d+) (?:second|minute|hour|day|week|month|year)s? ago.*|just now.*))?$/i,
    commentText: 'div[dir="auto"], span[dir="auto"]',
    commentLink: 'a[href*="comment_id="]',
    commentIdHref: /[?&]comment_id=([\w.:-]+)/,
    replyButton: { selector: BTN, text: /^reply$/i, aria: /^reply$/i },
    replyBox: { selector: '[contenteditable="true"][role="textbox"], [contenteditable="true"]', aria: /^(?:reply to .+|write a reply.*|reply as .+)$/i },
    replySubmit: { selector: BTN, aria: /^(?:reply|comment|post|send|press enter to post\.?)$/i },
    identity: /^(?:you['’]re |you are )?(?:comment(?:ing)?|reply(?:ing)?|respond(?:ing)?|post(?:ing)?|answer(?:ing)?)\s+as\s+(.+?)\s*(?:[.…:]|$)/i,
    // UNVERIFIED (live re-test): Business Suite → Inbox → Facebook comments
    inboxPath: /^\/latest\/inbox\/facebook\b/,
    inboxItem: '[role="row"], [role="listitem"], [role="option"], [role="gridcell"], [role="button"], [role="link"], a[href], [tabindex="0"]',
    inboxBox: '[contenteditable="true"][role="textbox"], textarea, [contenteditable="true"]',
    inboxBoxLabel: /(reply|comment|write|respond|answer)/i,
    inboxSend: { selector: BTN, aria: /^(?:send|reply|post|comment|press enter to send\.?)$/i, text: /^(?:send|reply|post)$/i },
    main: '[role="main"]',
    pageIdHref: [/facebook\.com\/profile\.php\?id=(\d+)/, /facebook\.com\/(\d{5,})\/?(?:[?#]|$)/],
    assetIdHref: /[?&](?:asset_id|page_id)=(\d+)/,
  },
};

export const SUPPORTED_LANGS = Object.keys(FACEBOOK);
