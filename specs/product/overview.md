# Product overview

**TrendBerry, your AI social media assistant** (trendberry.tech; until BR1, 2026-12-26, the product was called ContentBee and the
code still uses that name inside: see `../README.md` "Names"). Tagline: Plan • Create • Grow.

The full explanation is in `docs/architecture.html` (20 sections). This page is the short version for quick context.

## What TrendBerry does
An AI marketing team for small businesses. The owner sets up the business once: profile, brand kit, products and connected accounts. After that TrendBerry runs a weekly loop:

1. **Research**: trends, competitors, the account's own results, and seasonal events.
2. **Plan**: a weekly content calendar and campaigns (e.g. "Summer Collection", "Mother’s Day Gift Edit").
3. **Create**: captions per platform; **photos are the owner's own** (owner decision 2026-12-24): product photos from the library or an upload, posted exactly as uploaded (never cropped, resized for looks or written on); TrendBerry warns when a photo doesn't fit a platform's shape or size, asks for a photo when a planned post has none, and a post approved without one goes out as a text post where the platform allows it. TrendBerry does not make images (the A7/A7.5 image engine is switched off behind `IMAGE_ENGINE_ENABLED`, default off). **Videos are the owner's own** (owner decision 2026-12-20): the owner uploads a product video; TrendBerry writes its caption and hashtags, checks it against each platform's rules (length, shape, size, file type, codec per Reel / feed video) and posts it as uploaded as a Reel or video. TrendBerry does not make videos (the A8 video maker is switched off behind `VIDEO_MAKER_ENABLED`, default off).
4. **Quality gate**: checks facts, brand, platform rules and safety.
5. **Approve**: by Telegram or the dashboard (Approval mode), or automatically (Autopilot, with rules).
6. **Publish**: through official platform APIs at the best time.
7. **Learn**: collect metrics, report on Telegram, and improve the next plan.

## Users
Small businesses in any country: online sellers (Facebook and Instagram shops), local businesses (restaurants, salons, gyms), software and online services (BT1: plans and features with a sign-up or trial link instead of products in stock), companies without a marketing team, and agencies that manage many client workspaces.

## Key ideas
- **Business brain**: one shared memory (profile, brand kit, product library, history) that every AI agent reads.
- **One content item → many platform versions**: content is made once and adapted per platform at the end.
- **Platform plug-ins**: see `../platforms/plugin-contract.md`. The first release covers Facebook Pages and Instagram.
- **International by design**: language, currency, time zone, holidays and payment methods come from the workspace region and **market packs** (`markets.md`). Global is the default; local packs (e.g. Bangladesh) are added when needed.
- **Telegram-first approvals**: approve, edit, reject, approve as a text post when a photo is missing, or send free-text instructions.
- **Honest research labels**: VERIFIED, ESTIMATED or AI SUGGESTION.

## Demo business (used in mock data and examples)
**"Fashion Store"**, a women's clothing boutique (demo region: United States, USD, Central Time). It has a Facebook Page and an Instagram business account, captions in English and Spanish, and a "Summer Collection" campaign. Details are in `../frontend/mock-data.md`.
