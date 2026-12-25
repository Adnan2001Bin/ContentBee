/* LinkedIn: EVERY selector and text pattern the LinkedIn drivers use, in one place, per UI language.
   UNVERIFIED against the real linkedin.com: written from LinkedIn's help pages (the button names) and its public
   markup, and tested only on ContentBee's local fixture pages. The live check on the owner's TEST Page shows which need
   fixing. LinkedIn changes its class names all the time and draws its dialogs either in the page or inside a shadow
   root, so nothing here relies on a class name: only roles, aria-labels, links and the visible button words, each with
   more than one way to be found. To fix one: change it here, bump DRIVER_VERSION in the driver that uses it, update the
   matching fixture (test/fixtures/linkedin), rebuild, and re-run the driver tests. */
import type { Matcher } from "../common";

const BUTTON = 'button, [role="button"]';

export type LinkedInSelectors = {
  /* ---- any page ---- */
  loginUrl: RegExp;
  blockedUrl: RegExp;
  loginPassword: string;
  /** Read only in headings and alert dialogs: a post in the feed may say anything. */
  blockedText: RegExp;
  goneText: RegExp;
  dialog: string;
  /** What LinkedIn adds around a name in the tab's title: "(3) Jane Doe | LinkedIn". */
  titleNoise: RegExp[];
  /** And on a Page's admin view: "Acme: Page Admin | LinkedIn". */
  adminTitleNoise: RegExp;

  /* ---- who is logged in, and the Pages they manage ---- */
  meMenu: Matcher;
  adminHref: RegExp;
  /** A Page's own address (its public name or number), as the home page's "Manage" box links to it. */
  pageHref: RegExp;
  /** The heading of the home page's box that lists the Pages the person manages. */
  manageHeading: RegExp;
  /** The public address of a Page ("View as member"). */
  memberView: string;
  /** Words around a Page's name in a link to its admin view. */
  pagePrefix: RegExp;
  /** Links to a Page's admin view that don't carry its name. */
  notAName: RegExp;

  /* ---- the post window ---- */
  startPost: Matcher;
  create: Matcher;
  createPost: Matcher;
  /** A text box; the ones of comments and messages are told by their label. */
  box: string;
  otherBox: RegExp;
  /** Who will see the post: said on the button with the name of who posts, or on one that starts like this. */
  audienceButton: RegExp;
  audiencePublic: RegExp;
  audienceLimited: RegExp;
  addMedia: Matcher;
  uploadFromComputer: Matcher;
  fileInput: string;
  /** What a picker that takes our files says it accepts. */
  acceptsImage: RegExp;
  acceptsVideo: RegExp;
  next: Matcher;
  /** A control that only a post with a photo or video in it has. */
  mediaControl: RegExp;
  mediaError: RegExp;
  /** The list of suggested hashtags or people under the text. */
  suggestions: string;
  post: Matcher;

  /* ---- after pressing Post ---- */
  notice: string;
  viewPost: RegExp;
  posted: RegExp;
  postFailed: RegExp;
  uploading: RegExp;

  /* ---- lists of posts and a post's own page ---- */
  /** A post's id in an attribute or a link (group 1: its kind, group 2: its number). */
  postUrn: RegExp[];
  postLink: string;
  /** Attributes a post's container carries its id in. */
  urnAttributes: string[];
  emptyList: RegExp;

  /* ---- results ---- */
  reactions: RegExp[];
  /** "Jane Doe and 11 others": the others, plus the one it names. */
  reactionsOthers: RegExp;
  comments: RegExp[];
  reposts: RegExp[];
  impressions: RegExp[];
  analyticsLink: string;

  /* ---- comments on our own post ---- */
  comment: string;
  commentUrn: RegExp;
  /** A reply inside a comment thread, when it isn't inside the comment it answers. */
  replyMark: RegExp;
  personLink: string;
  /** The commenter's name in a label: "Reply to Jane Doe’s comment", "View Jane Doe’s profile". */
  nameInLabel: RegExp[];
  commentText: string;
  commentNoise: RegExp;
  replyButton: Matcher;
  replyBoxLabel: RegExp;
  replySubmit: Matcher;
  /** The button that switches who a comment or reply is from (people who manage a Page have it). */
  identitySwitch: Matcher;
  identityOption: string;
  identitySave: Matcher;
  /** Words around a name in a picture's description: "Photo of Jane Doe", "Acme logo". */
  pictureNoise: RegExp[];
};

const N = "(\\d[\\d.,\\u00a0\\u202f]*\\s?[KMB]?)";

export const LINKEDIN: Record<string, LinkedInSelectors> = {
  en: {
    loginUrl: /^\/(?:authwall|login|uas\/login|signup|checkpoint\/(?:lg|rm|rp)\b)/i,
    blockedUrl: /^\/checkpoint\//i,
    loginPassword: 'input[name="session_password"], input[type="password"][autocomplete="current-password"]',
    blockedText: /(quick security check|verify (?:your identity|it['’]s you|you['’]re (?:a )?(?:human|not a robot))|account has been (?:temporarily )?(?:restricted|suspended)|temporarily restricted your account|access to your account has been|unusual activity)/i,
    goneText: /(this (?:post|page|content|link) (?:cannot be displayed|can['’]t be displayed|isn['’]t available|is not available|doesn['’]t exist|is no longer available|was (?:deleted|removed)|has been (?:deleted|removed))|(?:post|page|content) (?:not found|unavailable))/i,
    dialog: '[role="dialog"], dialog[open]',
    titleNoise: [/^\(\d+\+?\)\s*/, /\s*\|\s*LinkedIn\s*$/i],
    adminTitleNoise: /\s*[:|]\s*(?:company\s+|showcase\s+)?(?:page\s+)?(?:admin|dashboard|posts|overview|about)\b.*$/i,

    meMenu: { selector: BUTTON, text: /^me$/i, aria: /^(?:me|view profile menu|account menu)$/i },
    adminHref: /\/company\/([\w-]+)\/admin(?:[/?#]|$)/,
    pageHref: /\/company\/([\w-]+)\/?(?:[?#]|$)/,
    manageHeading: /^(?:manage|pages you manage|my pages)\s*$/i,
    memberView: 'a[href*="/company/"][href*="viewAsMember"]',
    pagePrefix: /^(?:company|page|showcase page|organization)\s*:\s*/i,
    notAName: /^(?:manage|admin|dashboard|view (?:page|as)|page (?:posts|notifications|activity|analytics|admin)|notifications?|activity|analytics|create|try|see all|edit|inbox|visitors|followers|posts?|ads?|\d+)\b/i,

    startPost: { selector: `${BUTTON}, a`, text: /^start a post\b/i, aria: /^(?:start|create) a post\b/i },
    create: { selector: BUTTON, text: /^\+?\s*create$/i, aria: /^create$/i },
    createPost: { selector: `${BUTTON}, a, [role="menuitem"]`, text: /^(?:(?:start|create) a post|post(?!\s+an?\b))\b/i, aria: /^(?:start|create) a post\b/i },
    box: '[contenteditable="true"][role="textbox"], [contenteditable="true"][aria-label], [contenteditable="true"][data-placeholder]',
    otherBox: /(comment|repl(?:y|ies)|message|search)/i,
    audienceButton: /^post to\b/i,
    audiencePublic: /\banyone\b/i,
    audienceLimited: /\b(connections(?: only)?|group(?: members)?|targeted(?: audience)?|only me|no one)\b/i,
    addMedia: { selector: BUTTON, text: /^(?:add media|media|add (?:a )?photos?(?: or videos?)?|photos?)$/i, aria: /^(?:add media|media|add (?:a )?photos?(?: or videos?)?|photos?)$/i },
    uploadFromComputer: { selector: `${BUTTON}, label`, text: /^(?:upload from computer|select files?(?: to (?:upload|begin))?|choose files?)$/i, aria: /^(?:upload from computer|select files?(?: to (?:upload|begin))?)$/i },
    fileInput: 'input[type="file"]',
    acceptsImage: /image|\.(?:jpe?g|png|gif|webp)/i,
    acceptsVideo: /video|\.(?:mp4|webm|mov)/i,
    next: { selector: BUTTON, text: /^(?:next|done)$/i, aria: /^(?:next|done)$/i },
    mediaControl: /^(?:edit|remove|delete|replace)\s+(?:the\s+)?(?:media|photos?|images?|videos?|attachment|content)\b/i,
    mediaError: /(couldn['’]t (?:be )?(?:upload|add)(?:ed)?|upload failed|failed to upload|unsupported (?:file|format|media)|(?:(?:file|image|video|photo) )?(?:file|type|format|image|video|photo)s? (?:isn['’]t|aren['’]t|is not|are not|not) supported|(?:file|image|video|photo)s? (?:is |are |was )?too (?:large|big|long|short|small)|exceeds the (?:maximum|limit)|unable to (?:upload|process|add))/i,
    suggestions: '[role="listbox"], [role="option"]',
    post: { selector: BUTTON, text: /^post$/i, aria: /^post$/i },

    notice: '[role="alert"], [role="status"], [role="alertdialog"], [aria-live="polite"], [aria-live="assertive"]',
    viewPost: /^view (?:your )?post$/i,
    posted: /(post successful|successfully posted|your post (?:is live|was (?:shared|posted)|has been (?:shared|posted)|is now live)|post (?:shared|published))/i,
    postFailed: /(post(?:ing)? (?:was )?(?:unsuccessful|failed)|couldn['’]t (?:be )?(?:post|posted|share|shared)|unable to (?:post|share)|something went wrong|please try again|cannot post duplicate|already (?:posted|shared) (?:this|that)|reached (?:the|your) .{0,30}limit)/i,
    uploading: /\b(uploading|posting|processing)\b/i,

    postUrn: [/urn:li:(activity|share|ugcPost):(\d{6,30})/i, /[-_](activity|share|ugcPost)-(\d{15,30})(?:[-/?#]|$)/i],
    postLink: 'a[href*="/feed/update/"], a[href*="/posts/"]',
    urnAttributes: ["data-urn", "data-id", "data-activity-urn", "data-entity-urn"],
    emptyList: /(nothing to see for now|hasn['’]t posted|no posts? (?:yet|to (?:show|display))|you haven['’]t posted|there are no posts)/i,

    // the number and its word may sit in two elements next to each other: a space between them isn't needed
    reactions: [new RegExp(`^${N}\\s*reactions?\\b`, "i"), new RegExp(`^${N}\\s*(?:people|members?)\\s+reacted\\b`, "i"), new RegExp(`^${N}\\s*likes?\\b`, "i")],
    reactionsOthers: new RegExp(`\\band\\s+${N}\\s+others?\\b`, "i"),
    comments: [new RegExp(`^${N}\\s*comments?\\b`, "i")],
    reposts: [new RegExp(`^${N}\\s*(?:reposts?|shares?)\\b`, "i")],
    impressions: [new RegExp(`^${N}\\s*(?:organic\\s+)?impressions?\\b`, "i"), new RegExp(`\\bimpressions?\\s*:?\\s*${N}(?![\\w%])`, "i")],
    analyticsLink: 'a[href*="/analytics/post-summary/"]',

    comment: '[data-id*="urn:li:comment"], [data-urn*="urn:li:comment"], [data-entity-urn*="urn:li:comment"], [id*="urn:li:comment"]',
    commentUrn: /urn:li:(?:fsd_)?comment:\((?:urn:li:)?(?:activity|ugcPost|share):\d+,\s*(\d+)/i,
    replyMark: /[-_]reply(?:\s|$)/i,
    personLink: 'a[href*="/in/"], a[href*="/company/"], a[href*="/showcase/"], a[href*="/school/"]',
    nameInLabel: [/^reply to\s+(.+?)['’]s\s+(?:comment|reply)/i, /^(?:view\s*:?\s*)(.+?)['’]s?\s+(?:profile|page)\b/i, /^(?:open |view )?options for\s+(.+?)['’]s\s+(?:comment|reply)/i],
    commentText: '[dir="ltr"], [dir="rtl"], [dir="auto"], p',
    commentNoise: /^(?:reply|like|react|…?\s*(?:see )?more|author|edited|(?:•\s*)?(?:1st|2nd|3rd\+?|you)|following|\d+\s*(?:s|m|h|d|w|mo|yr)s?|\d[\d.,]*\s*(?:reactions?|likes?|repl(?:y|ies)|impressions?))$/i,
    replyButton: { selector: BUTTON, text: /^reply$/i, aria: /^reply\b/i },
    replyBoxLabel: /(comment|reply)/i,
    replySubmit: { selector: BUTTON, text: /^(?:reply|post|comment|send)$/i, aria: /^(?:reply|post|post (?:reply|comment)|send)$/i },
    identitySwitch: { selector: BUTTON, aria: /(switch(?:ing)? (?:your )?identity|change (?:your )?identity|(?:comment|react|interact)(?:ing)?\b.{0,60}\bas\b|identity)/i },
    identityOption: '[role="radio"], [role="menuitemradio"], [role="menuitem"], [role="option"], label, button',
    identitySave: { selector: BUTTON, text: /^(?:save|done|apply)$/i, aria: /^(?:save|done|apply)$/i },
    pictureNoise: [/^(?:photo|profile photo|picture|profile picture|logo|company logo|avatar)\s+(?:of|for)\s+/i, /(?:['’]s)?\s+(?:profile photo|profile picture|photo|picture|company logo|logo|avatar)$/i, /,\s*(?:open to work|hiring)\b.*$/i, /^view\s+/i, /['’]s?\s+(?:profile|page)\b.*$/i],
  },
};

export const SUPPORTED_LANGS = Object.keys(LINKEDIN);
