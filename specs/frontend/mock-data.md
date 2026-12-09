# Mock data

The goal is that the user can click through every feature and **see how it works** without a backend.
All mock data lives in `web/src/mocks/`. Components get data only through `web/src/lib/api`, never by importing fixtures.

## Demo scenario
- **Workspace**: "Fashion Store", a women's clothing boutique in Austin. Region: United States, USD, America/Chicago, en-US, caption languages English (default) + Spanish, market pack Global. Plan: Growth. Mode: Approval (Instagram), Autopilot (Facebook text posts).
- **Team**: Owner (Nadia), Editor (Rafi), Approver on Telegram.
- **Accounts**: Facebook Page "Fashion Store" (connected), Instagram @fashionstore.shop (connected, token expiring in 5 days), and the other platforms as `coming_soon`.
- **Products**: 12 items (summer dresses, tunics and tops, scarves), with price in the workspace currency (USD), sizes, colours, stock (2 out of stock) and photos (placeholder images).
- **Campaign**: "Summer Collection", with 10 slots across 2 weeks.
- **Posts**: about 25 in every lifecycle state: idea → draft → in review → approved → scheduled → publishing → published / failed / needs reconnect.
- **Research**: 8 findings (verified, estimated and AI suggestion), 3 competitors and 2 seasonal events from the market calendar (Earth Day 22 Apr, Mother’s Day 10 May).
- **Metrics**: 8 weeks of history per platform, top posts and a best-time heatmap.
- **Telegram**: a message history with previews, button taps and a free-text instruction ("make the caption shorter and add the price").

### Added in F1 (needed by the design plan, see `../design/design-plan.md` §8)
- **Demo clock** (approved 2026-12-07): a fixed "now" of **Monday 6 April 2026, 10:00 workspace time (America/Chicago)**, so the Summer Collection weeks and the Mother’s Day lead-up are visible and screenshots stay stable. Eid al-Adha (around 27 May 2026, date to check) is the upcoming event.
- **Captions per language**: every post has a caption for each workspace caption language (English and Spanish in the demo) (A/B variants for the post being edited).
- **Quality checks** per post: score (0–100) and checks (price matches, product unchanged, ratio, length, banned words, tone) with pass / warning / fail.
- **Best-time data**: a 7 × 24 score grid per platform (used by the analytics heatmap and the calendar drag hint).
- **Audit events**: who did what, where (web / Telegram / AI), when.
- **Notifications** list (approvals waiting, published, failed, token expiring).
- **Video project**: scenes (time range, product photo, text overlay, transition), templates (Showcase, Lookbook, Slideshow, Tips), a licensed music list (title, mood, length), render job states.
- **Automation rules**: mode per platform, allowed formats, minimum quality score, topics that need approval, max posts a day, quiet hours, report schedule, pause state.
- **Onboarding draft**: partly filled workspace, tone samples (English/Spanish), a region choice (country → currency and time zone), 3 starter products with AI tags, the mock OAuth Pages/accounts list, a Telegram link code. **Business-type starters** (`onboarding.starters`): one per "What do you sell?" option (clothing, food, beauty, fitness, electronics, something else), each with an example shop name, about, audience, colours, 3 products (name, category, price, detail, picture shape, tags), a caption hook and facts (English/Spanish) 7 post ideas, and option lists for step 1 (`special`, `buyers`, default `pick`; shared `who` and `ages`), so onboarding examples match the business.
- **Publishing jobs**: step progress (Check account → Prepare → Upload → Processing → Publish → Confirm), attempt history, failure reasons in plain words, published links.
- **Research extras**: sources (name + fake URL) per finding, competitor metrics (posts a week, top formats, themes), suggested content mix.
- **Insights** with evidence and a link to the plan change they caused; a weekly report (as sent on Telegram).
- **Campaigns**: Summer Collection (active), one finished (Spring Clearance) and one draft (Mother’s Day Gift Edit), plus the sequence template.
- **Agency**: 3 more client workspaces (a restaurant, a salon, a gym) with waiting / failed counts and plan usage.
- **Billing**: plans in USD (monthly/yearly; billing currency is separate from the workspace currency), credit examples, usage, a mock payment method and 6 invoices.
- **Settings**: notification matrix (event × channel), region & languages (country, time zone, currency, number/date format, week start, caption and interface languages) and the market-pack list (Global active; Bangladesh, India, Gulf coming soon).
- **Registries**: `languages` (caption/interface flags), `markets` (market packs), `workspace.region`, `billing` (see `../product/markets.md`).
- **Telegram messages** reference post IDs and button definitions, so a tap in the simulator changes that post's state.

## Model (TypeScript types in `web/src/mocks/types.ts`, kept close to `docs/architecture.html` §18 Data model)
Workspace · Member · BrandKit · Product · SocialAccount · Campaign · PlanSlot · ContentItem · PlatformVersion · MediaAsset · QualityCheck · Approval · PublishJob · PostResult · Metric · ResearchFinding · Insight · TelegramMessage
Added in F1: Competitor · SeasonalEvent · BestTimeGrid · AuditEvent · Notification · VideoProject · VideoScene · MusicTrack · AutomationRules · Plan (billing) · Invoice · Usage

## Mock API behaviour
- The same function names the real API will have (e.g. `api.posts.list()`, `api.posts.approve(id)`, `api.accounts.connect("instagram")`).
- Realistic delays (300–1200 ms) so loading states are visible.
- State is kept in memory with an optional localStorage persist, plus a "Reset demo data" button.
- **Scenario controls** (a dev panel, hidden by a toggle): advance time to the next publish, fail the next publish, expire the Instagram token, simulate a slow video processing, and force empty / error states for the current page.
- The platform `mock` adapter (see `../platforms/plugin-contract.md`) drives connect, publish and status.
