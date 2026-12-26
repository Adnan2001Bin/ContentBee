# Chrome Web Store listing (prepared, not submitted)

The owner submits later. Brave users install from the Chrome Web Store too. Upload
`dist/trendberry-extension-<version>-store.zip` from a production build (`EXTENSION_API_ORIGIN=https://… pnpm --filter
@contentbee/extension build`).

## Name, summary, category
- **Name:** TrendBerry Publisher
- **Summary (≤ 132 characters):** Publishes the posts you approved in TrendBerry to your own social accounts from this browser and reads their results.
- **Category:** Productivity (alternative: Social & Communication)
- **Language:** English

## Single purpose
Publishes the posts you approved in TrendBerry to your own social accounts (Facebook Page, Instagram account, LinkedIn
Company Page or profile) from this browser, and reads their results.

## Description
TrendBerry Publisher connects your browser to your TrendBerry workspace. When a post you approved (or one TrendBerry's
Autopilot scheduled under your rules) is due, the extension publishes it on your Facebook Page, Instagram account or
LinkedIn Page or profile from this browser, where you are already logged in, and then reads the post's numbers (likes,
comments, shares, views) so TrendBerry can show your results and learn what works.

- Pair it once with a code from TrendBerry (Settings → Accounts → Connect your browser).
- Keep the browser open; posts go out at their time, one at a time.
- Pause or disconnect any time from the extension or from TrendBerry.
- Optional comment helper: reads the new comments on your own recent posts and, only after you approve a reply in
  TrendBerry, types that reply under that comment. Never a reply by itself.
- LinkedIn is opened only after you accept LinkedIn's own notice in TrendBerry.
- It never asks for or reads the password of any social account.

Requires a TrendBerry account.

## Permission justifications
| Permission | Why it is needed |
|---|---|
| `storage` | Keeps the device token that proves this browser is paired, the workspaces it posts for, the accounts found, a short job log and the ids of finished jobs (so a post is never made twice). |
| `alarms` | Wakes the extension once a minute to reconnect to TrendBerry if the browser stopped it, so scheduled posts aren't missed. |
| `scripting` | Runs the posting steps (fill in the caption, attach the approved photos or video, press Post / Publish) and reads a post's public numbers, only inside the facebook.com (including business.facebook.com), instagram.com or linkedin.com window the extension opened itself for a job. |
| `background` | Lets the browser start when the person signs in to their computer and keep running after its last window is closed (only when the browser's own "Continue running background apps" setting is on), so the posts the person approved go out at their scheduled time without an open browser window. The extension does nothing extra in the background: it keeps its connection to TrendBerry and runs the person's approved jobs. |
| `debugger` | Used only to keep TrendBerry's own posting tab rendering while it is in the background. For each job it attaches to that one tab (the tab the extension opened itself for the job, never any other tab) and sends only these commands: `Emulation.setFocusEmulationEnabled` (the page acts focused), `Page.setWebLifecycleState` "active" and `Emulation.setIdleOverride` (the page isn't put to sleep), and `Input.insertText` / `Input.dispatchKeyEvent` (Enter) to type the approved caption into the caption box the extension just focused (and an approved comment reply into that comment's reply box, with Enter to send it where the page has no button), because Instagram's caption editor only accepts real typing, and `Input.dispatchMouseEvent` for a real click on that caption box and on the post button only (for a reply: the reply box and its reply button only) (Instagram keeps the caption only after a real click on Share). Without it, Facebook and Instagram don't draw their menus in a window that is behind the person's other windows, so posts fail. It never reads cookies, storage, network traffic or page content through the debugger, and detaches as soon as the job ends. Chrome shows "TrendBerry Publisher started debugging this browser" while a post goes out. |
| Host `https://*.facebook.com/*` | To list the Pages you manage (www.facebook.com), publish the approved post as your Page in Meta Business Suite's post composer (business.facebook.com, Meta's own tool for Page owners, so no profile switching is needed), find the new post's link on your Page, and read your posts' public numbers. No other subdomain is opened. |
| Host `https://*.instagram.com/*` | To publish the approved post on your Instagram account, read its link, show which account is logged in, and read your posts' public numbers. |
| Host `https://*.linkedin.com/*` | To list the Company Pages you manage and your own profile, publish the approved post as the one you picked, read its link and its numbers, and (with the comment helper on) read the comments on your own posts and type a reply you approved. Only www.linkedin.com is opened, and only after you accepted LinkedIn's notice in TrendBerry. |
| Host `<TrendBerry API origin>/*` | To pair with your TrendBerry workspace, receive publishing jobs over a secure WebSocket, download the approved photos and videos, and send back the post links and numbers. |

No remote code: all code is in the package; the server sends only data (jobs from a fixed list of eight kinds), never
code, and only links on facebook.com (www, business) / instagram.com / linkedin.com.

A version that adds a site (1.0.25 added linkedin.com) needs one more host permission. An extension installed from the
store is then switched off by Chrome until the person accepts the new permission, so say so in the release notes, or
ask for the new site with `optional_host_permissions` once customers have the store version.

## Data use disclosures (the store's privacy form)
- **Collected:** website content limited to the post links and public numbers of the user's own posts, and the names,
  ids and profile pictures of the Facebook Pages, Instagram account and LinkedIn Pages or profile the user manages ("Personally identifiable
  information": no; "Website content": yes; "Authentication information": no — no passwords or cookies).
- **Use:** only to provide the extension's single purpose (publishing the user's approved posts and showing their
  results in TrendBerry).
- **Not sold, not transferred** to third parties, not used for creditworthiness or lending, not used for advertising.
- **Privacy policy URL:** `https://trendberry.tech/privacy/extension` once the site is live (text in [PRIVACY.md](PRIVACY.md)).

## Assets to prepare before submitting
- Icon 128×128 (built: `icons/icon128.png`, the TrendBerry mark).
- At least one screenshot 1280×800 (the popup paired and the Accounts page with "Browser online").
- Small promo tile 440×280 (optional).
