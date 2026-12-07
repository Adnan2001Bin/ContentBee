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
- **Onboarding**: steps for business info → brand kit → products → connect Facebook/Instagram (mock OAuth) → Telegram link → choose mode → first plan generated (a fake progress animation).
- **Home**: this week's plan, items waiting for approval, publishing status, top insight, account health, and quick actions.
- **Business brain**: edit the profile, brand kit (logo, colours, tone, banned words, languages) and product library (CRUD, photos, price in BDT, stock).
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
- **All app pages**: EN / বাং language toggle and light/dark toggle in the top bar; a **mobile bottom tab bar** (Home, Calendar, Create, Approvals, More). *Why: most owners use a phone; Bangla is a first-class language.*
- **Landing**: final sections are hero with layered product UI → platform strip → "Sound familiar?" problems → weekly loop (pinned scroll story) → feature bento → approve-from-your-phone (Approval vs Autopilot) → one post start to finish → **use-case cards** → pricing teaser → FAQ → CTA. **Removed: testimonials and customer logos** until real customers exist. *Why: fake social proof hurts trust; the strongest references prove value by showing the real product.*
- **Login / Sign up**: language toggle added.
- **Onboarding**: a **live "business brain" preview** next to every step, and a **first-plan generation moment** at the end. *Why: builds trust early and shows value before the dashboard.*
- **Home**: results tile with KPI sparklines added; mobile order starts with "Needs you".
- **Business brain**: **Competitors** tab added (was only in Research). *Why: the owner should be able to add and edit competitors where the other business facts live.*
- **Research**: **seasonal events timeline** and **suggested content mix** added.
- **Calendar**: **List view** (the default on mobile) and a **"Best times" toggle** added; month view shows image thumbnails (Instagram grid feel). *Why: phone use, and owners ask "when should I post?".*
- **Campaigns**: a 3-step "new campaign" drawer with an AI-proposed sequence the owner can reorder.
- **Post editor**: **language tabs (EN / বাং)** and AI rewrite chips; quality gate and schedule moved into one "ready to go" area.
- **Approvals**: "handled on Telegram" banner; mobile one-card-at-a-time view.
- **Telegram simulator**: a **live "what happened in the app" event log** next to the chat. *Why: makes the Telegram ↔ app link visible in the demo.*
- **Automation**: a **"what this means next week"** summary (how many posts would auto-publish under the current rules).
- **Accounts**: **capabilities panel** per platform (formats, limits, requirements) generated from the manifest.
- **Agency**: an **"All clients" overview** inside the workspace switcher (approvals waiting, failures, next post per client); the current client's name is always shown in the top bar. No new route.
