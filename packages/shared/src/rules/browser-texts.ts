/* (X1) Every customer-facing sentence of the browser route (Accounts page, install guide, risk notice, privacy page,
   job errors in the queue and on Telegram), by interface language. English is the only interface language today; a new
   language adds its own entry here and `browserTexts` picks it (falls back to English). Placeholders: {platform} =
   the platform's registry name, {platforms} = a list of registry names (browser-route.ts `riskPlatformNames`,
   `browserPlatformNames`), {account} = the account's name, {min} = a version, {n} = a count. No platform is named here. */
import { BRAND } from "../brand";

export type BrowserTexts = {
  routeTitle: string;
  routeApi: string;
  routeApiHelp: string;
  routeBrowser: string;
  routeBrowserHelp: string;
  routeDefault: string;
  riskTitle: string;
  riskBody: string[];
  riskCheckbox: string;
  riskConfirm: string;
  /** (LI1) The notice shown when someone connects a platform whose rules need their own notice (manifest
   *  `browser.notice`), before anything opens that platform; and the steps of connecting it through the browser. */
  notice: { title: string; body: string[]; rules: string; checkbox: string; confirm: string; decline: string };
  connect: {
    title: string;
    /** The card of a platform that has no official login here. */
    viaBrowser: string;
    pairTitle: string;
    pairBody: string;
    offlineTitle: string;
    offlineBody: string;
    updateTitle: string;
    updateBody: string;
    lookTitle: string;
    lookBody: string;
    look: string;
    lookAgain: string;
    looking: string;
    /** A look that ended without an account: `loggedOut`, `nothing` (it looked and found none), an error code, or
     *  `other` (any other code). */
    failed: Record<string, string> & { loggedOut: string; nothing: string; other: string };
    pickTitle: string;
    pickBody: string;
    pick: string;
    done: string;
    anotherBrowser: string;
  };
  /** (LI1) Under the route setting, when an account is linked on a platform that only goes through the browser. */
  alwaysBrowser: string;
  /** (LI1) A browser was paired for a platform with a notice of its own, and the general notice is still to be read. */
  riskFirst: string;
  riskOpen: string;
  connectTitle: string;
  connectIntro: string;
  installSteps: { title: string; body: string; image: string }[];
  updateSteps: string;
  /** Debugger mode (2026-12-22): the browser's own bar while a post goes out. */
  debuggerNotice: string;
  codeLabel: string;
  codeHelp: string;
  newCode: string;
  waitingForPair: string;
  devicesTitle: string;
  noDevices: string;
  online: string;
  offline: string;
  lastSeen: string;
  outdated: string;
  disconnectDevice: string;
  disconnectConfirm: string;
  pause: string;
  resume: string;
  pausedNote: string;
  switchedOff: string;
  scan: string;
  scanned: string;
  candidatesTitle: string;
  candidatesEmpty: string;
  link: string;
  linked: string;
  linkedVia: string;
  health: { ok: string; noBrowser: string; notFound: string; paused: string; off: string; loggedOut: string };
  waitingNote: string;
  capNote: string;
  fromPage: string;
  privacyTitle: string;
  privacy: string[];
  errors: Record<string, string>;
  /** (R0) Keep the browser running with its windows closed, and start it with the computer. */
  keepRunningTitle: string;
  keepRunningIntro: string;
  keepRunningSteps: { title: string; body: string }[];
  /** (R0) The notice about 1 hour before a browser post when no browser that can post it is online. {time} = the
   *  post's time in the workspace's region, {platform} = registry names, {account} = the account's name. */
  reminder: { offline: string; account: string };
  /** (R0) A browser post that missed its time because no browser was online: the three choices and what they say. */
  missed: { title: string; help: string; postNow: string; nextTime: string; skip: string; postNowDone: string; movedDone: string; skippedDone: string; noTime: string };
};

const en: BrowserTexts = {
  routeTitle: `How ${BRAND.name} posts`,
  routeApi: "Official connection",
  routeApiHelp: `${BRAND.name} posts through each platform's official connection. Needs the platform's approval for ${BRAND.name}.`,
  routeBrowser: `Your browser (${BRAND.name} extension)`,
  routeBrowserHelp: `${BRAND.name} posts from your own Chrome or Brave, where you are already logged in. The browser must be open.`,
  routeDefault: `${BRAND.name}'s default`,
  riskTitle: "Before you post from your browser",
  riskBody: [
    `The ${BRAND.name} extension posts for you in your own browser, as if you clicked the buttons yourself.`,
    "{platforms} don't allow automated posting from a browser in their rules. They can limit or block an account that does it. We post slowly and only a few times a day to keep that risk low, but we can't remove it.",
    "Posts only go out while your computer is on and Chrome or Brave runs with the extension. About an hour before a post we tell you if no browser is online; if it still can't go out, it waits and then asks you: post now, move it to the next good time, or skip it.",
    `When a platform changes its pages, posting can stop until we update the extension. ${BRAND.name} then stops and tells you; it never guesses.`,
    `The extension never reads or sends your passwords or cookies. It sends ${BRAND.name} only the link of each post, its numbers and short error messages.`,
  ],
  riskCheckbox: `I understand the risks and want ${BRAND.name} to post from my browser.`,
  riskConfirm: "Post from my browser",
  notice: {
    title: "Before you connect {platform}",
    body: [
      `${BRAND.name} works with {platform} through your own Chrome or Brave, where you are already logged in, as if you clicked the buttons yourself. It never asks for your password and never reads your cookies or private messages.`,
      "{platform}'s rules don't allow tools or browser extensions that automate activity, and this is one. {platform} can limit or close an account that uses one.",
      `We keep that risk low, but we can't remove it. ${BRAND.name} posts only what you approved or scheduled, a few times a day at most, slowly and one thing at a time. It reads only the accounts you can post as and the results and comments of your own posts, and it stops as soon as {platform} shows a warning.`,
      `It's your choice. Everything else in ${BRAND.name} works without {platform}, and you can disconnect it at any time.`,
    ],
    rules: "Read {platform}'s rule",
    checkbox: `I understand the risk and want ${BRAND.name} to use {platform} from my browser.`,
    confirm: "Continue",
    decline: "Not now",
  },
  connect: {
    title: "Connect {platform}",
    viaBrowser: "Connects through your own browser. Never your password.",
    pairTitle: "First connect your browser",
    pairBody: `${BRAND.name} posts to {platform} from your own Chrome or Brave. Install the ${BRAND.name} extension there and pair it with a code.`,
    offlineTitle: "Open your browser",
    offlineBody: `Your browser with the ${BRAND.name} extension isn't online. Open Chrome or Brave on that computer; this step goes on by itself.`,
    updateTitle: "Update the extension",
    updateBody: `The ${BRAND.name} extension in your browser is too old for {platform}. Update it to version {min} or newer; this step goes on by itself.`,
    lookTitle: "Log in to {platform}",
    lookBody: `In the browser with the ${BRAND.name} extension, log in to {platform} as the person who will post. Then look for the accounts you can post as. A window opens there for a few seconds.`,
    look: "Find my accounts",
    lookAgain: "Look again",
    looking: "Looking in your browser…",
    failed: {
      loggedOut: "You're logged out of {platform} in that browser. Log in there, then look again.",
      nothing: "No account was found. Make sure you are logged in to {platform} in that browser as someone who manages the account, then look again.",
      blocked_by_platform: "{platform} asked for a security check in that browser. Finish it there, then look again.",
      unsupported_language: `The ${BRAND.name} extension only knows {platform} in English for now. Switch {platform}'s language to English, then look again.`,
      ui_changed: `{platform}'s page looked different from what ${BRAND.name} knows, so the extension stopped. We need to update it; please try again later.`,
      busy: "That browser was busy with another job. Look again in a minute.",
      paused: `Posting is paused in the ${BRAND.name} extension. Resume it there, then look again.`,
      other: "The look didn't finish. Keep the browser open, then look again.",
    },
    pickTitle: `Where should ${BRAND.name} post?`,
    pickBody: "Pick one. You can change it later in Settings → Accounts.",
    pick: "Post here",
    done: "Approved posts for {platform} go out from your browser at their time.",
    anotherBrowser: "Connect another browser",
  },
  alwaysBrowser: "Posts for {platforms} always go out from your own browser.",
  riskFirst: "To post to {platforms} from your browser too, read the notice about that first.",
  riskOpen: "Read the notice",
  connectTitle: "Connect your browser",
  connectIntro: `Install the ${BRAND.name} extension in Chrome or Brave on a computer that is often on, then pair it with a code.`,
  installSteps: [
    { title: "Download the extension", body: `Download the ${BRAND.name} extension file (a .zip) we sent you.`, image: "install-1-download.png" },
    { title: "Unzip it to a folder you keep", body: "Unzip it into a folder you won't delete or move. Your browser loads the extension from there.", image: "install-2-unzip.png" },
    { title: "Open the extensions page", body: "In Chrome go to chrome://extensions. In Brave go to brave://extensions.", image: "install-3-extensions.png" },
    { title: "Turn on Developer mode", body: "Switch on Developer mode at the top right of that page.", image: "install-4-developer.png" },
    { title: "Load the folder", body: "Click “Load unpacked” and pick the folder you unzipped.", image: "install-5-load.png" },
    { title: "Pin the extension", body: `Click the puzzle piece next to the address bar and pin ${BRAND.name}, so you can see it.`, image: "install-6-pin.png" },
    { title: "Pair it", body: `Click the ${BRAND.name} icon, type the code below and press Pair.`, image: "install-7-pair.png" },
  ],
  updateSteps: `To update: unzip the new file into the same folder (replace everything), then click Reload on ${BRAND.name} in the extensions page. The extension tells you when an update is needed.`,
  debuggerNotice: `While posting, Chrome shows “${BRAND.extension} started debugging this browser”. That's normal: ${BRAND.name} uses it only to keep its own posting window working while it's behind your other windows, and it goes away when the post is done.`,
  codeLabel: "Your pairing code",
  codeHelp: "Type this code in the extension. It works once and lasts 10 minutes.",
  newCode: "Show a pairing code",
  waitingForPair: "Waiting for the extension…",
  devicesTitle: "Connected browsers",
  noDevices: "No browser is connected yet.",
  online: "Browser online",
  offline: "Browser offline",
  lastSeen: "last seen",
  outdated: "Please update the extension (version {min} or newer is needed).",
  disconnectDevice: "Disconnect this browser",
  disconnectConfirm: "This browser stops posting for this workspace. You can pair it again later.",
  pause: "Pause browser posting",
  resume: "Resume browser posting",
  pausedNote: "Browser posting is paused. Due posts wait, and fail if it stays paused.",
  switchedOff: `Browser posting is switched off by ${BRAND.name} for now. Your posts wait; we'll tell you when it's back.`,
  scan: "Find my Pages and accounts",
  scanned: "Looking in your browser…",
  candidatesTitle: "Found in your browser",
  candidatesEmpty: "Nothing found yet. Make sure you are logged in to {platform} in the browser with the extension, then look again.",
  link: "Post here",
  linked: "Posting here",
  linkedVia: "Linked through your browser",
  health: {
    ok: "Ready: a browser with this account is online.",
    noBrowser: `No browser is online. Open Chrome or Brave with the ${BRAND.name} extension.`,
    notFound: "The online browser can't see the {account} account linked here. Log in to {account} as someone who manages it, then look again, or post to an account found above.",
    paused: "Browser posting is paused.",
    off: `Browser posting is switched off by ${BRAND.name} for now.`,
    loggedOut: "You're logged out of {platform} in your browser.",
  },
  waitingNote: "Waiting for your browser",
  capNote: "Today's posting limit for this account is reached. Waiting for room",
  fromPage: "from the page",
  privacyTitle: `${BRAND.name} browser extension: privacy`,
  privacy: [
    `What it does: the ${BRAND.name} extension posts the posts you approved in ${BRAND.name} to the accounts you linked on {platforms} from your own browser, and reads the numbers of those posts (views or reach, likes, comments, shares where the page shows them).`,
    `What it reads: only the {platforms} pages it opens itself for a ${BRAND.name} job, and the list of Pages, accounts and profiles you can post as. It opens a platform with its own notice only after you accepted that notice.`,
    "Trend reading (only if you turn it on): a few times a day, slowly, it opens the public hashtag pages, Explore and competitors you picked in a background window, scrolls them and reads the top posts' visible numbers and a short part of their public caption. It never clicks, types, likes, follows or comments there, and it stops at once if the platform shows a check, a warning or a login page.",
    "Insights reading (only if you turn it on): about every two days, slowly and in the same way, it opens your own Page's or account's insights pages, your own profile and a few of your own posts, and reads only the totals they show about your own account: reach, followers, when your followers are online, content types and your top posts. Never anything about one follower.",
    "Comment replies (only if you turn the comment helper on): every few hours, slowly, it opens a few of your own recent posts and reads their new comments: the text and the commenter's display name. It types a reply only after you approved that reply, and only as the account you linked.",
    `What it sends to ${BRAND.name}: the link and id of each post it made, the numbers it read, the names, ids and pictures of your Pages and accounts, for trend reading each top post's link, format, numbers, a caption snippet of at most 150 characters without @mentions, its hashtags and sound name, for comment replies the comments' text and display names, for insights reading your own account's totals, hourly online scores, content-type shares and your own top posts' links and numbers, the extension's version and your browser's name, and short error messages.`,
    "What it never sends: your passwords, cookies, messages, who liked a post, other people's profiles, screenshots or the content of any page.",
    `Where it goes: only to ${BRAND.name}'s own server, over an encrypted connection. We don't sell or share it.`,
    `How to stop: press “Disconnect this browser” in ${BRAND.name} (Settings → Accounts) or in the extension, then remove the extension from your browser.`,
  ],
  errors: {
    browser_offline: `No browser with the ${BRAND.name} extension was online, so nothing was posted. Open Chrome or Brave with the ${BRAND.name} extension, then choose: Post now, Move to the next good time or Skip.`,
    account_not_in_browser: `No online browser is logged in to {account} on {platform}, so nothing was posted. Log in there in the browser with the ${BRAND.name} extension, then choose: Post now, Move to the next good time or Skip.`,
    browser_paused: "Browser posting is paused, so nothing was posted. Resume it in Settings → Accounts, then choose: Post now, Move to the next good time or Skip.",
    browser_off: `Browser posting is switched off by ${BRAND.name} for now, so nothing was posted. Press Retry later.`,
    ui_changed: `{platform}'s page looked different from what ${BRAND.name} knows, so it stopped and nothing was posted. We need to update the extension; you can post this one yourself or press Retry later.`,
    window_hidden: `The ${BRAND.name} posting window was hidden or covered. Keep it open until it finishes, then press Retry. Nothing was posted.`,
    not_logged_in: `You're logged out of {platform} in the browser with the ${BRAND.name} extension. Log in there, then press Retry.`,
    wrong_account: "The browser is logged in to another {platform} account than {account}. Switch to {account} there, then press Retry.",
    account_not_found: "The browser couldn't open {account} on {platform}, so nothing was posted. Look for your Pages again (Settings → Accounts → Find my Pages and accounts), then press Retry.",
    upload_failed: "{platform} didn't take the file in your browser. Nothing was posted.",
    media_unsupported: "{platform} didn't accept this file in your browser. Try another photo or video.",
    unsupported_format: `The ${BRAND.name} extension can't post this kind of post on {platform} yet. Post it yourself or change the format.`,
    unsupported_language: `The ${BRAND.name} extension only knows {platform} in English for now. Switch {platform}'s language to English, then press Retry.`,
    limited_audience: "{platform} is set to show new posts to a limited group only, so nothing was posted. Open {platform}, start a post and set who can see it to everyone, then press Retry.",
    blocked_by_platform: "{platform} asked for a security check or blocked the action. Open {platform} in your browser, finish it, then press Retry.",
    daily_cap: "Today's posting limit for this account in your browser is reached. It goes out when there's room.",
    paused: `Posting is paused in the ${BRAND.name} extension. Resume it there, then press Retry.`,
    busy: "The browser was busy with another post. Trying again soon.",
    timeout: "The browser took too long, so we don't know yet if it posted. We'll check before trying again.",
    expired: "No browser took this in time. Nothing was posted.",
    cancelled: "This was cancelled. Nothing was posted.",
    internal: "Something went wrong in the extension. Nothing was posted.",
    after_submit: "The browser stopped right after pressing Post, so we don't know yet if it posted. We'll check before trying again.",
  },
  keepRunningTitle: "Keep posting with the window closed",
  keepRunningIntro: `Posts go out only while your computer is on and the browser runs with the ${BRAND.name} extension. These settings keep it running without an open window.`,
  keepRunningSteps: [
    { title: "Let the browser run in the background", body: `Chrome: open chrome://settings/system and turn on “Continue running background apps when Google Chrome is closed”. Brave: open brave://settings/system and turn on “Continue running background apps when Brave is closed”. Closing the last window then keeps ${BRAND.name} working; the browser's icon stays next to the clock. Choose Exit there only when you want posting to stop.` },
    { title: "Start the browser with your computer", body: "With that setting on, the extension asks the browser to start when you sign in and stay in the background. If it doesn't start by itself on Windows: press Windows + R, type shell:startup, press Enter and put a shortcut to Chrome or Brave in that folder. On a Mac: System Settings → General → Login Items → add Chrome or Brave." },
    { title: "Keep the computer awake at posting times", body: "A sleeping computer can't post. On Windows: Settings → System → Power & battery → Screen, sleep & hibernate timeouts, and set the sleep time to Never while plugged in (or keep it awake around your posting times)." },
  ],
  reminder: {
    offline: `Open Chrome or Brave with the ${BRAND.name} extension on your computer so your {time} post on {platform} can go out.`,
    account: `Log in to {account} on {platform} in the browser with the ${BRAND.name} extension so your {time} post can go out.`,
  },
  missed: {
    title: "No browser was online, so this post didn't go out. Nothing was posted.",
    help: `Open Chrome or Brave with the ${BRAND.name} extension, then choose:`,
    postNow: "Post now",
    nextTime: "Move to the next good time",
    skip: "Skip",
    postNowDone: "“{title}” goes out as soon as your browser is online.",
    movedDone: "“{title}” moved to {time}.",
    skippedDone: "Skipped “{title}”. It's back in your drafts.",
    noTime: "No good time is free in the next days. Pick a time yourself.",
  },
};

const ALL: Record<string, BrowserTexts> = { en };

export function browserTexts(lang?: string | null): BrowserTexts {
  const base = (lang ?? "en").toLowerCase().split(/[-_]/)[0];
  return ALL[base] ?? en;
}

/** Fills {placeholders}. */
export function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
