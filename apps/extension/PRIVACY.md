# TrendBerry Publisher: privacy policy

_Last updated: 26 December 2026_

TrendBerry Publisher is a browser extension that publishes the posts you approved in TrendBerry (or that TrendBerry's
Autopilot scheduled under your rules) to the social accounts you connected (a Facebook Page, an Instagram account, a
LinkedIn Company Page or your LinkedIn profile), from your own browser, and reads the results of those posts. This page
says what it reads, what it sends, and what it never touches.

## What the extension does
- When TrendBerry sends it a job, it opens a window on facebook.com (Facebook or Meta Business Suite at business.facebook.com), instagram.com or linkedin.com, fills in the post (the caption
  and the photos or video you approved) and presses Post/Share. It does this only for the accounts you linked in
  TrendBerry.
- Once a day for a short time after a post, it opens that post's page and reads its visible numbers. For a LinkedIn
  post whose page doesn't show its impressions, it also opens your Page's own list of posts or that post's own
  analytics page.
- When you link accounts, it reads the names, ids and pictures of the Facebook Pages you manage and of the Instagram
  account logged in to this browser, so you can pick which ones TrendBerry posts to.
- LinkedIn (version 1.0.25 and later) is opened only after you accept LinkedIn's own notice in TrendBerry, and never
  before. To link it, the extension opens your LinkedIn home page (and its "Me" menu), your own profile and the admin
  view of at most five Company Pages you manage, and reads only their names, ids and pictures. It posts only to the
  Page or profile you picked, and it doesn't read LinkedIn's feed, search, jobs or messages.
- Only if you turn on trend reading in TrendBerry (version 1.0.18 and later): a few times a day, slowly, it opens the
  public pages you picked (niche hashtags, Instagram Explore, the competitors you chose) in a background window, scrolls
  them and reads the top posts' visible numbers and a short part of their public caption. It never clicks, types, likes,
  follows or comments there, and it stops at once if the platform shows a check, a warning or a login page.
- Only if you turn on insights reading in TrendBerry (version 1.0.21 and later): about every two days, slowly and in the
  same background window, it opens your own Page's or account's insights pages (Meta Business Suite insights, the
  Instagram professional dashboard), your own profile and a few of your own posts, and reads only the totals they show
  about your own account. On Instagram it first checks that the profile is the account logged in to this browser.
- Only if you turn on the comment helper in TrendBerry (version 1.0.23 and later): every few hours, slowly and in the
  same background window, it opens a few of your own recent posts and reads their new comments: each comment's text
  and the commenter's display name only. When you approve a reply in TrendBerry (never by itself), it opens that post,
  types exactly the reply you approved into that one comment's reply box, presses its reply button and checks that
  the reply shows. On Facebook (version 1.0.24 and later) the reply goes out as your Page through Meta Business Suite's
  inbox, in its Facebook comments view only (Messenger and other messages are never opened or read); it first checks
  the page would reply as your Page or account, and types nothing if it would reply as anyone else. On LinkedIn it
  first chooses your Page in LinkedIn's own "comment as" menu when the page would reply as you personally.

## What it sends to TrendBerry
Only:
- the link and id of each post it made;
- the numbers it read (likes or reactions, comments, shares, views or plays, people reached when shown);
- the names, ids and profile picture links of the accounts it found;
- for trend reading: each top post's link, format, visible numbers (likes, comments, views), a public caption snippet
  of at most 150 characters with @mentions removed, its hashtags and its sound name;
- for insights reading: your own account's totals (reach, engaged accounts, followers and their change, profile visits,
  the period), when your followers are online as a 0–100 score per hour (with your browser's time zone), the share
  of each content type, and your own top posts' links, formats and numbers. Never anything about one follower;
- for the comment helper: on your own recent posts, each comment's id, text (at most 500 characters), the commenter's
  display name and when it was written, and whether your account already answered it; after an approved reply, only
  whether the reply now shows;
- an error code and a short message when something stops it (for example "not logged in");
- the extension's version and the browser's name (Chrome, Brave…), and a name you give this browser.

## What it never does
- It never reads, stores or sends your passwords or cookies. You log in to Facebook, Instagram and LinkedIn yourself.
- It never sends screenshots, page contents, private messages, friends' or followers' details, nor who liked any post,
  and other people's comments only as above (the text and display name of comments on your own posts, with the comment
  helper on; never when reading trends or your insights; the insights pages' lists of top followers, cities or
  comments are never read). It never replies, likes, hides or deletes anything by itself.
- It uses the browser's debugger permission only to keep its own posting tab working while that window is behind your
  other windows (the page acts focused and isn't put to sleep) and to type your approved caption into the caption box
  (and an approved comment reply into that comment's reply box) the way a keyboard does. It attaches only to the tab it opened for the job,
  never reads cookies, storage, network traffic or page content through it, and detaches when the job ends. While it
  is attached, Chrome shows "TrendBerry Publisher started debugging this browser". That's normal.
- It asks for the browser's background permission only so posts can go out while no browser window is open (the
  browser starts when you sign in and keeps running with its windows closed, when its "Continue running background
  apps" setting is on). It reads or sends nothing more because of it, and quitting the browser (Exit) stops it.
- It never runs on pages it didn't open itself, and it opens only facebook.com (including business.facebook.com), instagram.com, linkedin.com and TrendBerry.
- It never sells or shares data with anyone. Data is used only to publish your posts and show their results to you.

## Where data goes and how long it stays
Everything is sent only to TrendBerry's own server over an encrypted connection (https/wss), and kept as part of your
TrendBerry workspace under TrendBerry's privacy policy. In this browser the extension keeps: its device token (to prove
it's your paired browser), the workspaces it posts for, the accounts it found, its last 10 jobs (type, platform, time,
result — no captions), the ids of jobs it finished (to never post twice) and today's post counts.

## Your control
- **Pause**: the extension's popup has Pause; TrendBerry's Settings → Accounts has "Pause browser posting".
- **Disconnect**: "Disconnect this browser" in the popup forgets the token here; "Disconnect this browser" in
  TrendBerry (Settings → Accounts) revokes it on the server.
- **Remove**: removing the extension in `chrome://extensions` (or `brave://extensions`) deletes everything it stored
  in the browser.

## Important to know
Posting through your own browser is automated use of Facebook, Instagram and LinkedIn. Meta's terms and LinkedIn's User
Agreement don't allow it, and they may limit, restrict or close an account that does it. TrendBerry tells you this and
asks you to accept it before turning the browser route on, and again before you connect LinkedIn; you can always choose
not to. It keeps posting slow (one post at a time, a few a day per account) and stops when a page looks unfamiliar
instead of guessing.

## Contact
Questions about this policy: write to TrendBerry support from the app (Settings → Help) or the support address on the
TrendBerry website.
