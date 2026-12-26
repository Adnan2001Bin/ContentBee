# TrendBerry demo script (frontend with mock data)

A click-by-click walkthrough of the whole product, for showing a reviewer or checking the build yourself.
Everything runs on mock data in the browser: no real accounts, posts, AI or payments. It takes about 15 minutes.

## Before you start
1. In `apps/web/`, run `pnpm dev` and open http://localhost:3100.
2. The **scenario panel** is the round flask button (bottom right; bottom left on phones). Use it to:
   - **Keep changes after reload**: turn it on before the demo so a page reload doesn't reset the data.
   - **State**: show any page as Loading, Empty or Error.
   - **Signed in as**: be the Owner, an Approver, an Editor or a Viewer.
   - **Fail the next publish**, **Expire the Facebook login**, **Reset the demo**.
3. The demo clock is fixed at Monday 6 April 2026, 10:00 in the workspace's time zone, so the screens always match this script.

## 1 · The website (2 min)
1. **Landing** (`/`): the hero post plays, then scroll through the weekly loop (7 steps), the features and "Approve between customers". Tap ✅ Approve on the phone.
2. Click **Pricing** in the top bar. Switch Monthly / Yearly and show the comparison table.
3. Click **Start free** on Growth. The sign-up page shows the chosen plan.

## 2 · Sign up and onboarding (3 min)
1. On **Create your account** enter a name, any email and a password of 8+ characters, then **Create account**.
2. **Step 1 · Business**: type a business name, pick a business type and country (currency and time zone follow), pick up to 4 "special" chips and who buys. The brain preview on the right fills in as you go.
3. **Step 2 · Voice**: pick a tone (e.g. Playful); the sample caption and the brain preview change with it.
4. **Step 3 · Products**: the AI "reads" the sample photos. Remove one, then **Undo**.
5. **Step 4 · Accounts**: **Connect** Facebook → **Allow** → choose the Page → **Connect this one** → **Done**. (Try **Cancel** at Allow to show "Nothing was connected".)
6. **Step 5 · Telegram**: **I've sent the code** → "Telegram linked ✓".
7. **Step 6 · Mode**: Approval (recommended) or Autopilot.
8. **Step 7 · First plan**: watch the plan being made, then **Go to my dashboard**.

## 3 · Home and the business brain (2 min)
1. **Home**: Needs you (approve one post here), Publishing now with Next up, This week, Last 30 days. Open **Why?** on the insight.
2. **Pause** → Until Monday → the banner offers Resume.
3. Sidebar → **Business brain**: edit the profile (it saves as you type), open **Brand kit**, open a product in the drawer, delete one and **Undo**.

## 4 · Plan: research, calendar, campaigns (2 min)
1. **Research**: open **Why?** on a finding, then **Use in plan**; the idea posts appear on the calendar.
2. **Calendar**: drag a post to another hour (or open it and change day/time), then **Generate next week**.
3. **Campaigns** → **New campaign** → pick a type → reorder or trim the AI's plan → **Create N posts**.

## 5 · Create: the post editor (2 min)
1. Open **New cotton tunic just landed** from the calendar (or go to `/app/studio/c08`).
2. **Rewrite with AI** → Shorter → **Undo**. Add a hashtag. Switch the caption language, **Add language** → **Translate from English**.
3. Switch the platform version tab: the caption limit and preview change per platform.
4. Open `/app/studio/c11` and click **Send for approval**: the quality gate lists the problems with one-tap fixes (Use $98, Remove it, Add 1). Fix them and send.
5. **Upload your own video** (V1, 2026-12-20; TrendBerry doesn't make videos): in the editor, Upload → pick an MP4; it plays, the post becomes a Reel and each platform's video checks show (the video studio is off).

## 6 · Approve: in the app and on Telegram (2 min)
1. Sidebar → **Telegram**: tap **✅ Approve** on a post in the chat. The "In the app" log shows the change. Try **✏️ Edit** → a quick reply.
2. Sidebar → **Approvals**: the post approved on Telegram is gone from Waiting. Open a post, switch the preview language, press **A** to approve (or **R** to reject with a reason). **Undo approval** is there until it publishes.
3. **Automation**: switch one platform to Autopilot and set the minimum quality.

## 7 · Publish: queue and accounts (2 min)
1. **Publishing queue** → Upcoming → **Publish now**: the six steps run, then "… is live on …". The Published tab has the link and first results.
2. Scenario panel → **Fail the next publish**, then **Publish now** on another post. Open **Failed**: what happened, the attempts, then **Retry now** (or **Smaller image**).
3. **Connected accounts**: Instagram shows "Ends in 5 days" → **Reconnect**. Scenario panel → **Expire the Facebook login**: posts go on hold until you reconnect.

## 8 · Results: analytics (1 min)
1. **Analytics**: switch 7 / 30 / 90 days and the platform chips; hover the chart (or use the arrow keys); **Show as table**.
2. **What the AI learned** → **Why?** → the evidence and the plan change, with **Undo**.
3. The best-time heatmap follows the region's first weekday. **Export** downloads a CSV.

## 9 · Settings, team, billing and agency (2 min)
1. **Settings** → Workspace: rename it; the switcher updates. **Team & roles**: change a role (with Undo), **Invite** a teammate. **Region & languages**: change the country; currency and formats follow. **Audit log**: every change above is listed.
2. Scenario panel → **Signed in as** → an Editor: the banner explains the role, settings are read-only and Approve is refused with a clear message. Switch back to the Owner.
3. **Billing**: **Change plan** → yearly → Agency → **Confirm change**. **Cancel plan** → **Keep**. Download a receipt.
4. **All clients**: filter **Needs attention**, then **Open Spice Route Restaurant**: everything (posts, region, currency, team) is now that client's. Switch back with the workspace switcher. **New workspace** creates a client and opens onboarding.

## Showing states
On any app page: scenario panel → **Empty** shows the first-time state, **Error** shows the error with **Try again**, **Loading** shows the skeletons. Switch back to **Normal** afterwards.
