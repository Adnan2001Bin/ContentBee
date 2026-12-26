# Owner track: the owner's (non-code) tasks for Phase 3

Tick each box when it is done, and note the date. Some steps take days or weeks, so start them early.
**Secrets** (App Secret, bot token, API keys) never go into chat, specs or git. Keep them in a password manager. They go into the app's `.env` file later.

## 0. Quick start: personal testing first (enough for B8)
Step-by-step record: [platforms/meta-dev-setup.md](platforms/meta-dev-setup.md).

Done 2026-12-13: app "ContentBee Dev" (App ID 2301199320814420, Development mode, use cases "Manage everything on your Page" + "Manage messaging & content on Instagram"), Page "Test Account", the owner's Instagram switched to Business and linked (Meta created a business portfolio "Adnan Bin Hossen" for the link). Test media: free Unsplash photos and a Mixkit vertical clip (links in `.env`). After the test the Instagram account went back to Personal + Private (test posts deleted); switch it to Business and relink before the next Instagram live run. Still open: reset the App Secret (it was pasted in chat) and put the new one in `.env`.
A new Meta app runs in **Development mode**. Only people with a role on the app (admin, developer, tester) can connect, using their **own** Page and Instagram account. In this mode you need no business verification, no App Review, no domain and no public privacy pages. Those come later, for real customers (Live mode, B12).
- [ ] Two-factor login on your personal Facebook account
- [x] Register as a developer at developers.facebook.com (2026-12-13)
- [x] Create an app (type: Business). The business portfolio can be linked later. (2026-12-13)
- [x] Add the products Facebook Login for Business and Instagram (the Instagram API with Facebook Login) (2026-12-13)
- [x] Save the App ID and App Secret in a password manager. They go only into `.env`. (2026-12-13)
- [ ] Add every tester's Facebook account as an app role (Roles → Testers)
- [x] Do step 7 below (test Page + linked Instagram Professional account + test media) (2026-12-13)
- [ ] Note: Meta needs an HTTPS redirect URL. Use a tunnel or staging (B8 sets it up).
- [ ] Note: while the app is in Development mode, its posts may be visible only to people with a role on the app. That is fine for testing.

Steps 1–6 below are for going Live with real customers. Start step 5 early anyway, because verification takes weeks.

## 1. Company and documents (needed for everything else)
- [ ] Company legally registered (trade licence or incorporation certificate) in the company's exact legal name
- [ ] Business bank account in the company name
- [ ] Official address and phone number that match the documents
- [ ] Scans (PDF) of the registration document and a utility bill or bank statement showing the name and address

## 2. Domain and business email
- [x] Buy the domain: **trendberry.tech** (name.com, 2026-12-26; free for the first year)
- [ ] Business email on the domain (e.g. admin@, support@), with a provider such as Google Workspace or Zoho Mail
- [ ] Access to the domain's DNS settings (needed to verify the domain with Meta)

## 3. Public pages on the domain (Meta requires them)
- [ ] Simple website: home and contact
- [ ] Privacy policy page (what data TrendBerry collects from Facebook/Instagram, why, how long it is kept, how to delete it)
- [ ] Terms of service page
- [ ] Data deletion instructions page (how a user asks for their data to be deleted)
- [ ] Ask Claude to draft these texts, then have them checked by a lawyer if possible

## 4. Meta Business Portfolio (Business Manager)
- [ ] Turn on two-factor login on your personal Facebook account
- [ ] Create a business portfolio at business.facebook.com with the company's exact legal name
- [ ] Add and verify the domain (Brand safety → Domains → add the DNS TXT record)
- [ ] Add a second admin you trust (so the business isn't locked to one person)

## 5. Meta business verification (takes days to weeks)
- [ ] Security Center → Start verification
- [ ] Enter the legal name, address, phone and website exactly as in the documents
- [ ] Upload the documents from step 1
- [ ] Confirm by email on the domain, by phone or by DNS
- [ ] Verified ✓ (date: ______)

## 6. Meta developer app
- [ ] Register as a developer at developers.facebook.com (using the same Facebook account)
- [ ] Create an app (type: Business) and connect it to the business portfolio
- [ ] Add the products: Facebook Login for Business and Instagram (the Instagram API with Facebook Login)
- [ ] Fill in the app settings: privacy policy URL, terms URL, data deletion URL, app icon, category, contact email
- [ ] Save the App ID and App Secret in a password manager (never in chat or git)
- [ ] Add the developer as an app role (Developer/Tester) when backend work starts

## 7. Test accounts for development
- [x] A test Facebook Page that you are admin of (not a real customer's Page) (2026-12-13)
- [x] An Instagram account switched to Professional (Business or Creator) and linked to that Page (2026-12-13)
- [x] A few test posts' worth of photos and a short vertical video (2026-12-13)

## 8. Telegram bot
- [ ] In Telegram, open @BotFather → `/newbot` → a name ("TrendBerry") and a username ending in `bot`
- [ ] Save the bot token in the password manager
- [ ] In BotFather, set the description, about text and profile picture (`/setdescription`, `/setabouttext`, `/setuserpic`)
- [ ] Optionally a second bot for testing (e.g. `trendberry_test_bot`)
- [ ] For B9's live check: put `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` and a random `TELEGRAM_WEBHOOK_SECRET` (24+ letters, digits, `_` or `-`) in `.env` (never in chat or git). Claude then runs the API behind an https tunnel and registers the webhook with `pnpm --filter @contentbee/api telegram:webhook <https origin>`

## 9. Payment provider (B0 result: apply to both)
Your company is in Bangladesh. Stripe does not accept Bangladesh-registered businesses, so apply to **both** of these and tell Claude which one approves you first (B11 builds for that one):
- [ ] **Paddle** (paddle.com): apply for a seller account. Official pages: Bangladesh is not on the unsupported list, payouts are USD (not BDT) by wire transfer or Payoneer, monthly, 100 USD minimum, fee 5% + 50c per transaction. Ask support whether a Bangladeshi business passes verification.
- [ ] **Polar** (polar.sh): lists Bangladesh for payouts through Stripe Connect Express. Check its payouts page for fees and payout currencies, and whether your business type is accepted.
- [ ] A **Payoneer** account (needed for Paddle payouts; check it is open to you)
- [ ] Turn on sandbox/test mode keys for B11 (Paddle's sandbox is a separate account at sandbox-vendors.paddle.com)
- [ ] Note the date and outcome of each application: ______

## 10. Hosting and services (B0 choices; needed from B1 on)
- [ ] A **VPS provider** account (a 4 vCPU / 8 GB class server for production, a smaller one for staging) in a region close to your customers; add your SSH key
- [ ] A **Cloudflare** account: DNS for the domain, proxy/caching, and **R2** object storage (create two buckets later: staging and production)
- [ ] A **GitHub** repository with Actions and the container registry (GHCR) turned on
- [ ] An **email-sending service** for app emails (candidates: Resend, Postmark, Amazon SES; B11 picks, check it can verify your domain with SPF/DKIM/DMARC)
- [ ] An **error-tracking** account (Sentry or a self-hosted alternative) and an **uptime monitor**
- [ ] A **password manager** vault entry for each secret (the app will generate the token-encryption keys in B8; they must be backed up here, losing them means every customer must reconnect)
- [x] A Google OAuth client for "Continue with Google" (G1, done 2026-12-24: Google Cloud project "contentbee", web client "ContentBee web", consent screen External in Testing; keys in `.env`). **Before launch:** add the production origin (`https://<domain>`) as an Authorized JavaScript origin and `https://<domain>/v1/auth/callback/google` as an Authorized redirect URI, fill in Branding (logo, privacy and terms links, authorized domain) and publish the app ("In production") so any Google account can sign in, not only test users.

## 11. AI providers (Phase 4; A0 plan, see `ai/README.md`)
Keys go **only in `.env`**, never in chat, screenshots or git. Set a spending limit on every provider account before putting its key in `.env`.
- [ ] **Before A1 — Anthropic (Claude):** sign up at the Claude Console (console.anthropic.com) with the company email, add billing, set a **monthly spend limit of $35** (a little above the $30 total AI cap; Phase 4 testing on Haiku 5.5 is estimated at ~$10–15 in total), create an API key named "ContentBee dev" and put it in `.env` as `ANTHROPIC_API_KEY`.
- [ ] **Before A10 — OpenAI (production text provider):** an OpenAI API account with billing and a monthly spend limit; `OPENAI_API_KEY` in `.env`.
- [ ] **Before A7:** a background-removal key (`CUTOUT_API_KEY`, e.g. Photoroom) with a spending limit, and ~10 real product photos. No Gemini (decided 2026-12-17: scene library for testing, OpenAI images for production).
- [ ] **Before A7 — background removal:** a Photoroom API account (its sandbox gives 1,000 free watermarked editing calls a month, enough for the A7 comparison; paid: Basic $0.02 a cut-out, Plus $0.10 an edited image) with a spending limit; `CUTOUT_API_KEY` / `PHOTOROOM_API_KEY` in `.env`.
- [ ] **Before A8 — music:** choose 10–20 royalty-free tracks (calm, upbeat, elegant, playful) whose licence allows use in customers' social media videos; keep the licence files. Confirm the team is 3 people or fewer (Remotion's free licence); if not, buy Remotion for Automators.
- [ ] **Optional, A9 — Voyage AI:** only if long-term memory search is turned on (`VOYAGE_API_KEY`).

## 12. Browser extension (X1, owner decision 2026-12-21)
TrendBerry can post from the customer's own Chrome or Brave through the TrendBerry extension (`platforms/browser-extension.md`).
- [ ] **For the X1 browser test:** a Brave profile logged in to Facebook as the owner of the TEST Page (and its Instagram). Only the TEST Page and its Instagram are used.
- [ ] **Before giving the extension to pilot testers:** build the tester zip for the API they use: `EXTENSION_API_ORIGIN=https://<api origin> pnpm --filter @contentbee/extension zip` → `apps/extension/dist/trendberry-extension-<version>.zip`. Send them the zip and the steps below.
- [ ] **Before launch (B12):** a Chrome Web Store developer account (one-time fee), then submit `dist/trendberry-extension-<version>-store.zip` with the listing in `apps/extension/STORE.md` (privacy policy URL: `<web origin>/privacy/extension`). Brave users install from the Chrome Web Store too.

**Tester install guide** (the same steps are in the app: Settings → Accounts → Connect your browser):
1. Download the TrendBerry extension zip.
2. Unzip it into a folder you keep (don't delete or move it; the browser loads the extension from there).
3. Open `chrome://extensions` (Brave: `brave://extensions`).
4. Turn on **Developer mode** (top right).
5. Click **Load unpacked** and pick the unzipped folder.
6. Pin the extension (the puzzle piece next to the address bar → pin TrendBerry).
7. In TrendBerry go to Settings → Accounts, choose "Your browser", tick the notice, press "Show a pairing code" and type the code in the extension's popup.

**Updates:** unzip the new zip into the same folder (replace everything), then click **Reload** on TrendBerry in the extensions page. The extension says when an update is needed (the server checks its version when it connects).

## 13. The TrendBerry name outside our code (BR1, 2026-12-26)
The app, the emails, the bot's texts and the extension say TrendBerry since BR1. These places keep the old name until you
change them (logo files: `ref/trendberry-logo/`, the web's copies are in `apps/web/public/brand/`):
- [ ] **trendberry.tech**: DNS to the server, HTTPS (B12), and a site that shows pricing, terms, privacy and refunds before the Paddle application
- [ ] **Email**: mailboxes `hello@trendberry.tech` (the sender the app uses) and `support@trendberry.tech` (where replies go); SPF, DKIM and DMARC records at the email provider (B12). If you want other addresses, tell Claude: they are two lines in `packages/shared/src/brand.ts`
- [ ] **Google Auth Platform → Branding**: app name TrendBerry, logo, home page, privacy and terms links, authorized domain trendberry.tech (the consent screen shows this name)
- [ ] **Telegram** (@BotFather): `/setname` TrendBerry, `/setuserpic` (`ref/trendberry-logo/png/app-icon-512.png`), `/setdescription`, `/setabouttext`. The username (`t.me/…`) is separate from the name: if BotFather doesn't offer to change it and you want a new one, make a new bot, put its token and username in `.env` and register the webhook again (people then link once more)
- [ ] **LinkedIn**: rename the Page "SpreadBloom" to "TrendBerry", the test Page "SpreadBloom Test" to "TrendBerry Test" and the developer app to "TrendBerry" (the numbers stay, so nothing changes in the code)
- [ ] **Chrome Web Store** (B12): the listing is ready in `apps/extension/STORE.md` (name TrendBerry Publisher); new screenshots from the renamed app
- [ ] **Paddle** (B11b): the products and the name on the card statement as TrendBerry
- [ ] Meta app "ContentBee Dev": its name is shown in Meta's login window; rename it when the Meta route is used

## LinkedIn (for LI1, owner 2026-12-24)
*(LI1 was built on 2026-12-25 with the browser extension, so nothing here is needed to launch it. Points 3 and 4 are for the later route through LinkedIn's official API.)*
1. ✅ 2026-12-25: **LinkedIn Company Page** "SpreadBloom" created (page id 144296858; website empty until the domain). Test Page "SpreadBloom Test" (page id 144297881, slug spreadbloom-test) created 2026-12-25 for live tests; only it gets test posts.
2. ✅ 2026-12-25: developer app "SpreadBloom" (app id 264683288, Client ID 867nm2qqsme0ks), linked to the Page and verified. No products added on purpose: LinkedIn grants Community Management API only to an app with no other products (personal sign-in or sharing would go in a second app).
3. ✅ 2026-12-26: domain **trendberry.tech** registered (name.com, GitHub Student Pack, free year one; brand is now TrendBerry, see DECISIONS 2026-12-26). To do: rename the Pages to "TrendBerry" / "TrendBerry Test" and the app to "TrendBerry". After trendberry.tech and its privacy policy are live: add the website to the Page and the privacy policy URL to the app, then request the **Community Management API** product (LinkedIn reviews it; start early). The self-serve sharing product covers posting to your own profile.
4. Put the Client ID and secret into `.env` as `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` (never in chat). The redirect URL is given when the API route is built.
5. For LI1's live test: Brave with the unpacked extension **1.0.26**, logged in to LinkedIn (in English) as the person who manages "SpreadBloom Test". Only that Page gets test posts, never "SpreadBloom" and never your own profile (steps: `platforms/browser-extension.md` §12).
