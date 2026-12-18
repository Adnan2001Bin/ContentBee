# Pages and routes

This list is the source of truth for wireframes (F2) and the frontend chunks (F4–F11). The blueprint wireframes in `docs/wireframes.html` show the first idea of each screen and the decision boxes that apply to it. The design references may add or remove sections. Record changes here.

| # | Page | Route | Chunk | Blueprint screen |
|---|---|---|---|---|
| 1 | Landing page | `/` | F4 | `s-landing` |
| 2 | Pricing | `/pricing` | F4 | `s-billing` (plans) |
| 3 | Login / Sign up | `/login`, `/signup` | F4 | – |
| 4 | Onboarding wizard | `/onboarding` | F5 | `s-onboarding` |
| 5 | Home dashboard | `/app` | F5 | `s-dashboard` |
| 6 | Business brain (profile, brand kit, products) | `/app/brand` | F6 | `s-brand` |
| 7 | Research | `/app/research` | F7 | `s-research` |
| 8 | Content calendar | `/app/calendar` | F7 | `s-calendar` |
| 9 | Campaigns (list + detail) | `/app/campaigns`, `/app/campaigns/[id]` | F7 | `s-campaign` |
| 10 | Content studio: post editor | `/app/studio/[postId]` | F8 | `s-editor` |
| 11 | Content studio: video | `/app/studio/[postId]/video` | F8 | `s-video` |
| 12 | Approvals inbox | `/app/approvals` | F9 | `s-approvals` |
| 13 | Telegram preview (simulator) | `/app/telegram` | F9 | `s-telegram` |
| 14 | Automation (Autopilot rules) | `/app/automation` | F9 | `s-automation` |
| 15 | Connected accounts | `/app/accounts` | F10 | `s-accounts` |
| 16 | Publishing queue | `/app/queue` | F10 | `s-queue` |
| 17 | Analytics & learning | `/app/analytics` | F11 | `s-analytics` |
| 18 | Settings (workspace, team, roles, notifications) | `/app/settings` | F12 | `s-settings` |
| 19 | Billing | `/app/billing` | F12 | `s-billing` |
| 20 | Agency: workspace switcher | (in the app shell) | F12 | `s-settings` / `ui-agency` |

## What each page must show working (with mock data)
- **Landing**: hero, the 7-step loop, problems → solutions, the platform strip (from the registry, showing "coming soon"), how approval works, pricing teaser, FAQ and CTA. The final sections come from the F1 research.
- **Onboarding**: steps for business info → brand kit → products → connect Facebook/Instagram (mock OAuth) → Telegram link → choose mode → first plan generated (a progress animation; A5 re-test: on the real API the strategy agent plans the week from the draft, with the rule planner as fallback; each post has a reason, a pillar and its product linked; the plan screen says posts come on Telegram only when Telegram was linked, else that they wait for approval in ContentBee).
- **Home**: this week's plan, items waiting for approval, publishing status, top insight, account health, and quick actions.
- **Business brain**: edit the profile, brand kit (logo, colours, tone, banned words, languages) and product library (CRUD, photos, price in the workspace currency, stock: empty = "not counted" and still promoted, 0 = out of stock).
- **Research**: trend cards with VERIFIED / ESTIMATED / AI SUGGESTION labels, competitor snapshot, opportunities, and a "use in plan" action.
- **Calendar**: week/month view, drag to reschedule, filter by platform (from the registry), status colours, and opening a slot.
- **Campaigns**: create a campaign (theme, dates, products, goal), see its generated sequence (teaser → launch → showcase → reminder → last chance).
- **Post editor**: one content item with tabs per platform version, caption editor with limits from the manifest, media picker, live platform preview, quality-gate results, schedule, and send for approval.
- **Video**: template picker, scenes, text overlays, music (licensed list), a render progress simulation, and a preview.
- **Approvals**: inbox with approve / edit / reject / "another image", bulk approve, and an audit trail.
- **Telegram simulator**: chat UI showing what the bot sends (preview + buttons). Tapping a button changes the post state in the app.
- **Automation**: Approval ↔ Autopilot per platform, rules (allowed formats, quiet hours, max posts a day, topics needing approval), and pause all.
- **Accounts**: connect cards generated from the registry. Facebook and Instagram can be connected with mock OAuth, and the others show "Coming soon". Health states: connected, expiring, needs reconnect.
- **Queue**: upcoming, publishing (with the step progress from architecture §15), published (with link), and failed (with reason + retry). The scenario controls can simulate each one.
- **Analytics**: KPIs, charts per platform, top posts, best times heatmap, learning insights with "why", and a weekly report preview.
- **Settings / Billing / Agency**: team and roles, notification channels, plan and usage, invoices (mock), and a workspace switcher for agencies.

## Changes from F1 (design research), 2026-12-07
The full layout of every page is in `../design/design-plan.md` §7. Sections added or removed, and why:
- **All app pages**: a language & region menu (globe) and light/dark toggle in the top bar; a **mobile bottom tab bar** (Home, Calendar, Create, Approvals, More). *Why: most owners use a phone; region and languages are per workspace.*
- **Landing**: final sections are hero with layered product UI → platform strip → "Sound familiar?" problems → weekly loop (pinned scroll story) → feature bento → approve-from-your-phone (Approval vs Autopilot) → one post start to finish → **use-case cards** → pricing teaser → FAQ → CTA. **Removed: testimonials and customer logos** until real customers exist. *Why: fake social proof hurts trust; the strongest references prove value by showing the real product.*
- **Login / Sign up**: language toggle added.
- **Onboarding**: a **live "business brain" preview** next to every step, and a **first-plan generation moment** at the end. *Why: builds trust early and shows value before the dashboard.*
- **Home**: results tile with KPI sparklines added; mobile order starts with "Needs you".
- **Business brain**: **Competitors** tab added (was only in Research). *Why: the owner should be able to add and edit competitors where the other business facts live.*
- **Research**: **seasonal events timeline** and **suggested content mix** added.
- **Calendar**: **List view** (the default on mobile) and a **"Best times" toggle** added; month view shows image thumbnails (Instagram grid feel). *Why: phone use, and owners ask "when should I post?".*
- **Campaigns**: a 3-step "new campaign" drawer with an AI-proposed sequence the owner can reorder.
- **Post editor**: **language tabs (one per workspace caption language) + Add language** and AI rewrite chips; quality gate and schedule moved into one "ready to go" area.
- **Approvals**: "handled on Telegram" banner; mobile one-card-at-a-time view.
- **Telegram simulator**: a **live "what happened in the app" event log** next to the chat. *Why: makes the Telegram ↔ app link visible in the demo.*
- **Automation**: a **"what this means next week"** summary (how many posts would auto-publish under the current rules).
- **Accounts**: **capabilities panel** per platform (formats, limits, requirements) generated from the manifest.
- **Agency**: an **"All clients" overview** inside the workspace switcher (approvals waiting, failures, next post per client); the current client's name is always shown in the top bar. No new route.

## Changes from F2 (wireframes), 2026-12-07
The wireframes are in `../../design/wireframes/` (start at `index.html`). Sections added or changed compared with design-plan §7, and why:
- **App shell**: the sidebar has a **Create** group (Post editor, Video studio) between Plan and Approve. *Why: the studio needs a way in besides opening a post; it matches the weekly loop order.* The Queue item shows a red count for failed or needs-reconnect posts.
- **Home**: the page header has **Pause** and **Weekly report** (the top bar already has + Create, so a second Create button was removed). "Publishing now" and "Next up" share one tall tile.
- **Calendar**: added a **campaign filter**, a **status-colour legend** popover, a "now" line, past hours hatched, and holiday tags (from the market calendar) in the day header. Dropping a post on a weak hour shows a hint with **Keep / Move to the best time**.
- **Approvals**: added **keyboard shortcuts** (A approve, R reject, J/K next) and an **Activity** timeline per post (who did what, in the app or on Telegram). Posts with failed checks show **Fix in editor** instead of Approve.
- **Landing**: a light/dark toggle in the marketing nav; the "Approve from your phone" chat has a Replay button. *Why: design-plan §2 asks for a polished dark mode everywhere; the replay makes the demo watchable twice.*
- **Pricing**: a **credit calculator** (slider) in "What counts as a credit?" that marks the smallest plan that fits. Add-on prices, payment methods and VAT note are labelled mock until the billing decision.
- **Login / Sign up**: password strength bar on sign-up and an email-link option; the "check your email" screen has a resend countdown.
- **Onboarding**: Step 4 also shows the "permission denied" path of the mock official login.
- **Research**: an **audience heatmap** in the Audience tab and a "You" row in the competitor table. *Why: a competitor table means little without your own numbers next to it.*
- **Campaigns**: **ready-made sequence templates** (Sale, New arrivals, Festival, Giveaway) under the list; out-of-stock products show "Swapped out" in a campaign.
- **Post editor**: platforms the post isn't on show **+ Add** in the version tabs; the preview has its own light/dark switch; failed checks offer one-tap fixes ("Use $98", "Remove it").
- **Video studio**: a short **checks list** under the player (product unchanged, size, length, music licensed, price).
- **Telegram simulator**: a **"Try it" panel** that makes the bot send other message types (new post, published, evening report, failure with retry), and the not-linked / bot-blocked states.
- **Automation**: the paused state turns the top-bar mode chip amber; "What this means" gives the reason for each of next week's posts.
- **Accounts**: a demo switch (Today / After 11 Apr) to show the needs-reconnect state, and which upcoming posts depend on each connection.
- **Queue**: summary tiles above the tabs (publishing now, next up, published, failed).
- **Analytics**: a Reach / Engagement switch on the chart and a **"Why?" drawer + Undo** on each AI insight. *Why: the owner can reverse a plan change they disagree with.*
- **Billing**: the empty state is a free trial with days left.
- **Agency**: a full **All clients** page (also reached from the switcher) with a "You're working in" banner; the current client's name and colour now show in the top bar on every screen size.

## Changes for the international product, 2026-12-07
ContentBee is international (see `../product/markets.md`). Region, languages, currency and holidays are read from the workspace region, the language registry and market packs; nothing is hard-coded to one country.
- **All app pages**: the top-bar EN/বাং toggle is replaced by a **language & region menu** (globe): interface language (English), caption languages, the region line, and a link to Settings → Region & languages. Prices are formatted from the region (Intl).
- **Landing / Pricing / Login**: the language switch is a globe "EN" menu. Copy is for small businesses everywhere ("captions in 7 languages", read from the registry). Plans are in USD, payment by card, and a note says local currencies and payment methods come with market packs. The pricing card "Pay in taka, your way" is now "Pay by card"; add-ons carry "mock" badges. Landing "Made for shops like yours" is now "Built for small businesses everywhere".
- **Onboarding**: step 1 adds **"Where do you sell?"** (country → currency and time zone) and caption languages from the registry; tone samples show one bubble per caption language; they are a fixed "Example of the tone" (not the AI) about the business's own first product (its price only if typed) or a neutral "our newest product" with no price.
- **Onboarding, business type**: "What do you sell?" drives the examples. The options and their example data come from `MOCK.onboarding.starters` (later: a business-type registry). Changing it swaps the example products and pictures (step 3), colours and tone samples (step 2), the brain preview, the logo file name and the first-week plan (step 7). Name, about and audience are replaced only while they still hold the previous example, so typed text is never lost.
- **Onboarding, products and connect**: step 3 lets the owner **add** a product (empty row, Add photo slot, AI fills the rest) and **remove** any product (Undo in the toast; empty state when none are left). Step 4's connect window shows a 3-step guide (log in on the platform, allow access, choose the Page or account) and lists the Pages the platform returns for this business.
- **Business brain**: the profile has a read-only **Region** field (links to Settings); the brand kit's Languages card has caption-language chips + **Add language**; "Bangla digits" is now **"Prices in captions"**; a product's "Name in Bangla" is now one name field per extra caption language.
- **Research**: the region comes from the workspace; seasonal events come from the market's holiday calendar (demo: Earth Day, Mother's Day), and the top opportunity links to its campaign.
- **Calendar**: holiday tags in day headers come from the market calendar; a 4th week is shown so the next holiday is visible.
- **Campaigns**: the "Festival" template/type is renamed **"Holiday"**.
- **Post editor**: caption language tabs come from the workspace languages, with **+ Add language** (AI translates); the AI chip "Translate to Bangla" is now **"Translate"**; price fixes use the region currency.
- **Approvals**: a caption-language switch above the previews.
- **Telegram / Video studio**: the language quick reply and the voice-over languages follow the workspace caption languages.
- **Settings**: the tab is renamed **"Region & languages"** (`?tab=region`): country, time zone, currency, number/date format, week start, caption languages, interface language, and a new **Market packs** card (Global active; Bangladesh, India and Gulf coming soon with what they add). "WhatsApp for orders" is now "Phone for orders".
- **Billing**: prices in the billing currency (USD), a card payment method, a **Tax** row ("sales tax or VAT where it applies", mock) and a **Local payment methods** row pointing to market packs.
- **Agency**: each client row shows its region (clients can be in different countries); the New workspace modal has a "Country and currency" field.

## A3 browser-test fixes, 2026-12-16
- **Post editor**: the header's quality line and "Ready to go" follow the AI review ("Needs a person", never "All good" while it needs one); "Written N times to pass" only when it passed ("Written N times, still needs a person" otherwise); after Send the toast says "Scheduled by Autopilot" (with a calendar link) when Autopilot scheduled it, else "Sent for approval". A giveaway post (title or campaign is a giveaway, from the registry's words) shows a **Giveaway details** panel (`#giveaway`: Prize, How to enter, Last day to enter), saved with the draft; until it is saved complete a warning band says so with "Add giveaway details", and Write it waits.
- **Calendar post sheet**: Write it on a giveaway post without details shows the reason with an "Add giveaway details" action that opens the editor at the panel.
- **New campaign**: type Giveaway asks for **Prize** and **How to enter** in step 1 (the last day is the campaign's end date).
- **Approvals**: "waiting" means in review without changes asked for (the sidebar count uses the same rule); a waiting post whose time has passed stays in the inbox marked **Time passed** with "Pick a new time" (no Approve, not selectable for bulk approve).

## Built in F4 (frontend), 2026-12-09
- **Landing** matches wireframe 01. All data (hero post, week, products, scores, analytics, automation, plans, FAQ) comes from the mock API; the hero, loop and approve sections show placeholders while loading and still render text if data fails. The demo button opens a video placeholder with chapters.
- **Pricing** matches wireframe 02. The comparison table rows come from the plans' feature lists (each feature is ticked from the first plan that lists it), plus allowance and platform rows. The popular plan comes first on phones.
- **Log in / sign up** is one page at `/login` and `/signup`; the switch changes the URL without a reload. `/signup?plan=<id>` shows the chosen plan. "Forgot password?" and "Email me a login link" both lead to a "Check your email" screen with a 45-second resend timer and a demo "pretend I clicked the link" button. The brand panel (from 1280 px) plays a short Telegram loop and stays still with reduced motion.

## Onboarding changes (user review), 2026-12-12
- **Step 1**: caption languages, "What makes your shop special?" and "Who buys from you?" are grids of equal-size option tiles (checkbox look; Mostly is a 3-way radio), each with a title, a one-line hint and a counter (n selected / n of 4). Only **English** (the region language) is selected by default; the first picked is the default. **Bangla (বাংলা)** is a caption language; languages that are not available yet are not listed at all (no "(soon)" chips). Choosing Bangla shows Bangla sample captions in the brain preview and on step 2.
- **Step 2 (brand editor)**: **Logo** card: drop or browse (PNG, JPG, SVG, WebP, up to 2 MB), upload status, file name, type, size in px and KB, transparency note, Replace and Remove, previews on a light and a dark background, an optional separate logo for dark backgrounds, and the switch "Automatically include logo in generated graphics" (becomes the workspace's logo-on-posts setting). **Brand colours**: up to 6 cards (swatch, role, HEX, Primary check); roles are Primary, Secondary, Accent, Background, Text, only Primary is required and there is exactly one. Clicking a card opens an editor popover (name, HEX with colour picker and copy, role, Remove, Cancel, Save); duplicates are refused. Colours read from an uploaded logo appear as suggestions to add or dismiss ("Found in your logo"). **Brand preview**: an example post (logo, accent badge, headline, text, primary button, product image) in the palette, with text colours adjusted to stay readable. The business brain shows the logo, palette and primary live. Every change is autosaved as the draft, so a refresh or leaving the page keeps it.
- **Step 3 (products, "Let's get to know your products")**: **Upload products**: drag and drop or browse (JPG, PNG, WebP; up to 10 photos per batch, 10 MB each), per-photo progress, thumbnails, remove, errors with Retry. With more than one photo the owner chooses **different products** or **one product** (front, back, side, lifestyle); nothing is assumed. **AI product recognition** (mock) suggests name, category, product type, colour (read from the photo), a material only when likely and marked "Possibly …", a description and tags; every value is editable and only fields the AI actually filled carry a small AI mark. It never fills price, stock, sizes or SKU. Each product is a card: status (Analysing, Ready for review, Needs attention, Manual entry), Duplicate, Delete (Undo), a photo gallery (main photo, Replace, Remove, make another photo the main one, add more photos, up to 8), name, a **searchable category** list with "Add new category", price in the **region currency** (empty until typed), tag chips (tap an AI tag to confirm, remove, add), description, and a collapsible **More product details** (sizes, colours, stock availability, product URL, SKU). Products are optional: empty state with "Use example photos" and "Add by hand", and **Skip for now**. Missing prices never block Continue; posts about an unpriced product don't mention a price. The brain panel lists the first products (photo, name, category, price or "No price") and the product and photo count. Everything autosaves with the draft (photos as small JPEG copies).

## Built in F11 (frontend), 2026-12-09
- **Analytics** matches wireframe 17. The filter row (period 7 / 30 / 90 days, platform chips, "Updated today 06:00") sticks under the top bar and scopes everything below. KPIs show the change against the previous period and a sparkline. The line chart switches Reach / Engagement, uses the platform colours from the registry, marks campaigns, labels each line's last value, and has a crosshair tooltip (also with the arrow keys) and a "Show as table" view. What the AI learned shows 3 insights; Why? opens a drawer with the label's meaning, the evidence and the plan change, with Undo / Bring it back. Top posts link to the editor. The best-time heatmap follows the region's first weekday and time format and lists the 3 best slots. Export downloads the numbers as CSV. A new workspace (forced Empty) sees "Results appear after your first week" with day progress.

## Built in F10 (frontend), 2026-12-09
- **Connected accounts** match wireframe 15. One card per enabled platform from the registry: health badge, a band for expiring or ended access with Reconnect, the account, followers, last post, posting mode (links to Automation), access left of 60 days and how many upcoming posts need it. Connect, Reconnect and Refresh access all open the same official-login dialog as onboarding (Log in → Allow → Choose → Done); Cancel at Allow shows "Nothing was connected". Disconnect asks first. The demo switch (Today / After <token end>) shows the ended state. Coming soon is one row with Notify me.
- **Publishing queue** matches wireframe 16. Tiles open their tab. Upcoming is grouped by day with Publish now (runs the six steps per platform live, then confirms) and Edit; Published shows a link per platform and first-24 h results; Failed shows what happened, the tracker, the attempt history, Retry now, Smaller image and Edit post; posts on hold for a login show Reconnect and Change time. The tab is kept in the URL.

## Built in F9 (frontend), 2026-12-09
- **Approvals** match wireframe 12. Tabs Waiting / Changes / Approved / All (counts), a platform filter from the registry, Select all + Approve selected (posts with issues or changes asked can't be selected). The post shows one preview per platform version, a caption-language switch, the quality checks, and Approve, or **Fix in editor** when changes were asked for. Reject opens reason chips (Wrong product, Tone, Image, Timing, Price or offer, Other) the AI learns from. Approved posts have Undo approval until they publish. Keys: A approve, R reject, J/K next/previous. On phones the list comes first and the post has Previous / Next.
- **Telegram preview** matches wireframe 13. Every button works on the same mock posts as the app, and the "In the app" log shows each change. Quick replies come from the workspace caption languages. Try it sends a new post, a published message, the evening report or a failed post. Forcing Empty shows the not-linked state (code + scan); Error shows "Your bot can't reach you on Telegram". Reset chat clears the chat but keeps the posts.
- **Automation** matches wireframe 14 without quiet hours and report rules. Approval / Autopilot cards set every platform; the table sets one. Rules: formats Autopilot may post, minimum quality (70–100), max posts a day (capped by the lowest platform limit), Always ask me about (topics). A line shows how the next 7 days would go with these rules. Pause all uses the region pause options; a banner offers Resume.

## Built in F8 (frontend), 2026-12-09
- **Post editor** matches wireframe 10 without the removed parts (no A/B, CTA or link fields). Each platform keeps its own version (captions per language, hashtags, image ratio). The quality gate runs live in the page and again when sending; failed checks block "Send for approval", warnings don't. The checks list has a platform switch when the post is on more than one platform. On phones, Edit / Preview switch the columns and Save / Send sit in a bar above the tab bar.
- **New post** (`/app/studio/new`, the sidebar's Post editor): three starts (Let the AI write it, Start from a product, Write it yourself). It lands on the best free hour of the chosen day (`?date=`) or tomorrow.
- **Video studio** matches wireframe 11 (storyboard, player, one row of options). `/app/studio/new/video` first asks which upcoming product post gets the reel. Changing the template re-plans the scenes; other changes ask for a re-render. "Use video" makes the post a reel and keeps only platforms that take reels. (A8, real API with the video engine) "Make my video" and Re-render start a job: a progress ring ("Making your video", the real percentage; the first make shows it before the scenes exist) refreshed by the live stream (the `video` key on `ai.*` events) and a 3-s poll; "Leave and notify me" stays, Cancel only in the demo; then the player is the real MP4 (`<video>` with the cover as poster and the subtitles as a WebVTT track), a line with code's label, length, size and file size, and the checks come from the render (product frames, each platform's fit, the music). A failed render shows its sentence; "Use video" waits for a finished video. The demo keeps the simulation. (A8 re-test 2) The render on the post reads "On the post" (Use video disabled); Re-render keeps the scenes and track. With the engine off and a file made before: "Video making is off here, so new renders can't be made. The current video is fine and can go on the post." with the file's own checks; Re-render disabled. Editor and Approvals: a newer unused render shows "New video ready: use it?" with the new video, "Use the new video" / "Keep the current one" (both server actions; edit role); the post keeps playing its own video until then.
- **Product sheet** (A8, A7 follow-ups): with a cut-out shown, the choice reads "Yes, only my product" / "No, show my whole photo" with a larger preview (160 px, 128 on phones); Cancel puts back the choice the sheet opened with; a photo not read because the AI budget is used up says so ("The AI didn't read this photo: …") instead of an empty name.

## Built in F7 (frontend), 2026-12-09
- **Research** matches wireframe 07: "Use in plan" and the idea chips add AI idea posts to the coming days (shown on the calendar) and can be taken back. The seasonal event and its days-to-go come from the region's holiday calendar.
- **Calendar** matches wireframe 08. The week view shows 08:00–22:00. Besides dragging, a post can be moved from its drawer with a day and time (keyboard and phone friendly). "Generate next week" fills each day that has fewer than two posts with an AI idea at the day's best free hour. (A5) On the real API the strategy agent plans it as a job; the toast says when the simple plan stood in and why, or that posting is paused; an idea's drawer shows "Why this post". New-campaign proposals and campaign slots show "Why:"; (A5 re-test) each step keeps its date and role, and the arrows swap a post only with the nearest post of the same step. After Delete in the drawer the deleted post isn't fetched again. `?date=` opens a week (Home links here).
- **Campaigns** match wireframe 09. The new campaign drawer has 6 types; the AI's plan can be reordered with up/down buttons, which (A5 re-test) swap a post only with another post of the same step (each step keeps its date and role), or trimmed before "Create N posts". New campaigns start as drafts; (A4 fix) the status then follows the dates: a draft until its start ("Starts …" on the card, "Goes live on …" on the detail), active from start to end, finished after. Detail actions: Fill empty slots with AI (draft), N posts need you (active), See results (finished), Edit, Pause/Resume, Duplicate.

## Built in F6 (frontend), 2026-12-09
- **Business brain** matches wireframe 06. The tab is kept in the URL (`?tab=kit`, `?tab=products`). There is no Save button: Profile and Brand kit save as you type, and the header shows "Saving…", "Saved just now" or "Not saved · Try again". The region is read-only here and links to Settings. Products open in a right drawer (a bottom sheet on phones); a new product starts by reading a photo, and the price field stays empty until the owner types it. Deleting a product shows an Undo toast. The AI's note names only the fields it filled ("couldn't read a product" when none). Under the photos, the main photo's "How images show this photo" box (A7 browser test): "See the cut-out" makes it and shows it on a checkerboard with "Is this only your product?"; radios "Use the cut-out" / "Show this photo framed" (saved per photo at once, toast; the default follows the edge check and the note says why); "Let the edge check decide" clears the choice. The studio's "Product untouched" badge sits under the image.

## Built in F5 (frontend), 2026-12-09
- **Onboarding** matches wireframe 04. Countries come from `api.regions.list()` (the workspace region first); picking one sets prices and the time zone. Caption languages come from the language registry for the workspace's market packs; languages from packs not yet enabled show as "(soon)". The brain preview is a sheet under 1100 px ("Preview · n%"). The step can be opened from the URL (`?step=4`). The connect dialog walks Log in → Allow access → Choose your Page/account; Cancel at "Allow" shows "Nothing was connected" with Try again. On step 7 the answers are written to the workspace as soon as the plan is ready.
- **Home** matches wireframe 05, header with **Pause** only (no Weekly report, as in the simplified wireframe). Pause options follow the region ("Until Monday" is the region's first weekday; "Until tomorrow 08:00" in the region's time format). Posts with failed checks show **Fix** instead of Approve. A saved onboarding draft shows a "Finish setting up" banner; a workspace with no posts shows the setup checklist and "No posts yet".

## Simplification for the starting phase, 2026-12-08
Every page keeps only its main job; these parts were removed from the wireframes (build them later only if asked):
- **Landing**: problem flip cards, story timeline, use-case cards, 3 feature cards. Now: hero, platform strip, the weekly loop (7 steps, sticky screen), 4 features, "Approve between customers" (Telegram phone + Approval/Autopilot switch), pricing, 4 FAQs, CTA. (The loop and the approve section were restored on 2026-12-09 at the user's request.)
- **Pricing**: usage calculator, top-ups, payment section; comparison table cut to 14 rows.
- **Home**: Account health, Quick actions, separate insight card (now one line in "Last 30 days"). Layout: Needs you + Publishing now (with Next up, restored 2026-12-09), This week, Last 30 days.
- **Business brain**: Competitors tab, "How the AI uses this", AI suggestion card, calls to action, per-platform language rows. Hours and delivery fold away.
- **Research**: tabs, legend, competitor table, content mix, audience heatmap, coming-up timeline. Findings are one-line rows with Why?.
- **Campaigns**: "Results so far" panel. **Calendar**: shorter drawer and texts.
- **Post editor**: A/B variants, CTA and link fields, crop chips, alt text, video panel (now a "Make a reel" button), followers-online chart.
- **Video studio**: right-hand panel and timeline; one row of options (template, text style, music, subtitles).
- **Approvals**: activity timeline, reject-reason box. **Telegram**: "What the buttons do"; the app log is compact.
- **Automation**: "What this means", quiet hours and report rules, extra columns.
- **Accounts**: capabilities side panel; coming soon is one row. **Analytics**: per-platform cards, by-format and by-pillar charts, weekly report.
- **Settings**: plan card, role table, Telegram explainer, market-pack cards (one line). **Billing**: plan comparison table, extra rows. **Agency**: plan usage card, next-post tile, sort.
- **Onboarding step 1, options instead of text boxes (2026-12-09)**: "What makes your shop special?" is a set of option chips (pick up to 4) and "Who buys from you?" is Mostly (Women / Men / Everyone), Age chips and buyer Type chips. Options come from the business type (`MOCK.onboarding.starters[].special / buyers / pick`, shared `who` and `ages`); each list has **Add your own**. Changing the business type loads that type's suggested options. The brain shows both as one line each.

## A4 (2026-12-16)
- **Research**: "Run again" starts the research job and plays its steps meanwhile ("Usually under a minute"); the toast says how many findings changed. A simple-version report shows a banner with the reason (AI off, budget used up, AI couldn't finish). The Why? drawer lists the sources code checked (link, host, date or "Date not given", the quoted words) and what the label is based on; an AI suggestion says "No source: this is the AI's idea." A "Similar businesses" list shows competitor notes from public pages (ESTIMATED), with a link.
- **Post editor**: a post Autopilot scheduled shows a disabled "Scheduled" button (and a note) until it's edited. The demo beaker sits above the phone action bar.
- **Approvals**: a past post that still needs a person stays in its tab with "Time passed".


- **A4 browser-test fixes (2026-12-16):** Research's Why? drawer shows, per web source, what code saw when it opened the page itself ("We found these words on the page." / "We opened the page but couldn't find the quoted words on it." / "We couldn't open the page to check it." / "We didn't open this page to check it."), the page's own date, and "How sure are we?" from the sources (`howSure`: "we counted" only for the business's own numbers). Run again: the first step is "Starting this week's research"; a run that wrote no AI report shows at once with "No new research: …, so this week's report stays" or "Simple version made: …"; a kept report keeps its "Updated" time. Post editor: Undo after a rewrite chip or an option, with nothing else changed, leaves the editor saved (Write again works without a Save).
- **A6 fixes (2026-12-16):** Research with no report yet (a fresh workspace, or forced Empty) shows no week number and no "Updated" time: "No report yet · runs every <weekday>". The calendar's "best" hour (drag hint and the drawer's time list) reads the planner's grid for the post's own platforms (`planGrid`: own data, else the starting guess), so it matches the post's reason. The campaign Fill-slots toast and the "new posts planned" notice use plural rules ("It comes to you for approval" for one post).
