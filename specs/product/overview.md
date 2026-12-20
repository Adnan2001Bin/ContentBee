# Product overview

The full explanation is in `docs/architecture.html` (20 sections). This page is the short version for quick context.

## What ContentBee does
An AI marketing team for small businesses. The owner sets up the business once: profile, brand kit, products and connected accounts. After that ContentBee runs a weekly loop:

1. **Research**: trends, competitors, the account's own results, and seasonal events.
2. **Plan**: a weekly content calendar and campaigns (e.g. "Summer Collection", "Mother’s Day Gift Edit").
3. **Create**: captions per platform and images (from real product photos). **Videos are the owner's own** (owner decision 2026-12-20): the owner uploads a product video; ContentBee writes its caption and hashtags, checks it against each platform's rules (length, shape, size, file type, codec per Reel / feed video) and posts it as uploaded as a Reel or video. ContentBee does not make videos (the A8 video maker is switched off behind `VIDEO_MAKER_ENABLED`, default off).
4. **Quality gate**: checks facts, brand, platform rules and safety.
5. **Approve**: by Telegram or the dashboard (Approval mode), or automatically (Autopilot, with rules).
6. **Publish**: through official platform APIs at the best time.
7. **Learn**: collect metrics, report on Telegram, and improve the next plan.

## Users
Small businesses in any country: online sellers (Facebook and Instagram shops), local businesses (restaurants, salons, gyms), companies without a marketing team, and agencies that manage many client workspaces.

## Key ideas
- **Business brain**: one shared memory (profile, brand kit, product library, history) that every AI agent reads.
- **One content item → many platform versions**: content is made once and adapted per platform at the end.
- **Platform plug-ins**: see `../platforms/plugin-contract.md`. The first release covers Facebook Pages and Instagram.
- **International by design**: language, currency, time zone, holidays and payment methods come from the workspace region and **market packs** (`markets.md`). Global is the default; local packs (e.g. Bangladesh) are added when needed.
- **Telegram-first approvals**: approve, edit, reject, ask for another image, or send free-text instructions.
- **Honest research labels**: VERIFIED, ESTIMATED or AI SUGGESTION.

## Demo business (used in mock data and examples)
**"Fashion Store"**, a women's clothing boutique (demo region: United States, USD, Central Time). It has a Facebook Page and an Instagram business account, captions in English and Spanish, and a "Summer Collection" campaign. Details are in `../frontend/mock-data.md`.
