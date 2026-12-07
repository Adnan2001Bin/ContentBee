# Mock data

The goal is that the user can click through every feature and **see how it works** without a backend.
All mock data lives in `web/src/mocks/`. Components get data only through `web/src/lib/api`, never by importing fixtures.

## Demo scenario
- **Workspace**: "Fashion Store", a women's clothing shop in Dhaka. Plan: Growth. Mode: Approval (Instagram), Autopilot (Facebook text posts).
- **Team**: Owner (Nadia), Editor (Rafi), Approver on Telegram.
- **Accounts**: Facebook Page "Fashion Store" (connected), Instagram @fashionstore.bd (connected, token expiring in 5 days), and the other platforms as `coming_soon`.
- **Products**: 12 items (summer dresses, kurtis, scarves), with price in BDT, sizes, colours, stock (2 out of stock) and photos (placeholder images).
- **Campaign**: "Summer Collection", with 10 slots across 2 weeks.
- **Posts**: about 25 in every lifecycle state: idea → draft → in review → approved → scheduled → publishing → published / failed / needs reconnect.
- **Research**: 8 findings (verified, estimated and AI suggestion), 3 competitors and 2 seasonal events (e.g. Pohela Boishakh, Eid).
- **Metrics**: 8 weeks of history per platform, top posts and a best-time heatmap.
- **Telegram**: a message history with previews, button taps and a free-text instruction ("make the caption shorter and add the price").

## Model (TypeScript types in `web/src/mocks/types.ts`, kept close to `docs/architecture.html` §18 Data model)
Workspace · Member · BrandKit · Product · SocialAccount · Campaign · PlanSlot · ContentItem · PlatformVersion · MediaAsset · QualityCheck · Approval · PublishJob · PostResult · Metric · ResearchFinding · Insight · TelegramMessage

## Mock API behaviour
- The same function names the real API will have (e.g. `api.posts.list()`, `api.posts.approve(id)`, `api.accounts.connect("instagram")`).
- Realistic delays (300–1200 ms) so loading states are visible.
- State is kept in memory with an optional localStorage persist, plus a "Reset demo data" button.
- **Scenario controls** (a dev panel, hidden by a toggle): advance time to the next publish, fail the next publish, expire the Instagram token, simulate a slow video processing, and force empty / error states for the current page.
- The platform `mock` adapter (see `../platforms/plugin-contract.md`) drives connect, publish and status.
