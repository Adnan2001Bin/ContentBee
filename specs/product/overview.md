# Product overview

The full explanation is in `docs/architecture.html` (20 sections). This page is the short version for quick context.

## What ContentBee does
An AI marketing team for small businesses. The owner sets up the business once: profile, brand kit, products and connected accounts. After that ContentBee runs a weekly loop:

1. **Research**: trends, competitors, the account's own results, and seasonal events.
2. **Plan**: a weekly content calendar and campaigns (e.g. "Eid Sale", "Summer Collection").
3. **Create**: captions per platform, images (from real product photos) and short videos.
4. **Quality gate**: checks facts, brand, platform rules and safety.
5. **Approve**: by Telegram or the dashboard (Approval mode), or automatically (Autopilot, with rules).
6. **Publish**: through official platform APIs at the best time.
7. **Learn**: collect metrics, report on Telegram, and improve the next plan.

## Users
Online sellers (Facebook and Instagram shops), local businesses (restaurants, salons, gyms), companies without a marketing team, and agencies that manage many client workspaces.

## Key ideas
- **Business brain**: one shared memory (profile, brand kit, product library, history) that every AI agent reads.
- **One content item → many platform versions**: content is made once and adapted per platform at the end.
- **Platform plug-ins**: see `../platforms/plugin-contract.md`. The first release covers Facebook Pages and Instagram.
- **Telegram-first approvals**: approve, edit, reject, ask for another image, or send free-text instructions.
- **Honest research labels**: VERIFIED, ESTIMATED or AI SUGGESTION.

## Demo business (used in mock data and examples)
**"Fashion Store"**, a women's clothing shop in Dhaka, Bangladesh. It has a Facebook Page and an Instagram business account, captions in Bangla and English, and a "Summer Collection" campaign. Details are in `../frontend/mock-data.md`.
