/* TrendBerry — every choosable option lives here (single source of truth).
   page/anchor = where the decision box is shown besides the Decisions page. */
window.CB_DECISIONS = [
  /* ---------------- Product ---------------- */
  {id:"prod-target", group:"Product & market", where:"wireframes.html#s-landing",
   q:"Who is the primary customer at launch?",
   why:"Changes onboarding, pricing, and whether multi-workspace is a day-one feature.",
   opts:[
    {v:"smb", l:"Small businesses & online sellers", d:"Shop owners, F-commerce sellers, cafés, gyms. One workspace per account.", rec:true},
    {v:"agency", l:"Marketing agencies", d:"One login manages many client workspaces; white-label reports."},
    {v:"both", l:"Both from day one", d:"Workspace switcher and roles built in from the start."}]},
  {id:"prod-market", group:"Product & market", where:"wireframes.html#s-landing",
   q:"Which launch market and language?",
   why:"Affects language models, payment gateways and research sources.",
   opts:[
    {v:"intl", l:"International, with market packs", d:"Decided 2026-12-07. English interface, captions in 7 languages, any currency, card payments. Local markets (e.g. Bangladesh: Bangla, BDT, local wallets, holidays) are added later as market packs.", rec:true},
    {v:"bd", l:"Bangladesh first, Bangla + English", d:"Local payments (bKash/SSLCommerz), Bangla captions, Facebook-heavy market. Now planned as a later market pack."},
    {v:"global", l:"Global, English only", d:"Stripe payments, English content, broader competition."}]},
  {id:"prod-pricing", group:"Product & market", where:"wireframes.html#s-billing",
   q:"How is it priced?",
   why:"Image and video generation have real per-unit cost.",
   opts:[
    {v:"tier-credits", l:"Tiered plans + generation credits", d:"Plans set platforms/posts; images & videos consume credits.", rec:true},
    {v:"flat", l:"Flat monthly subscription", d:"Simple, but heavy video users can be unprofitable."},
    {v:"ppp", l:"Pay per published post", d:"Low entry barrier, unpredictable revenue."}]},

  /* ---------------- Onboarding ---------------- */
  {id:"ob-flow", group:"Onboarding", where:"wireframes.html#s-onboarding",
   q:"How should onboarding collect business information?",
   why:"First 5 minutes decide whether research quality is good.",
   opts:[
    {v:"wizard", l:"Step-by-step wizard", d:"6 short steps with progress bar; predictable and easy to validate.", rec:true},
    {v:"chat", l:"Conversational AI interview", d:"AI asks questions in chat and fills the profile."},
    {v:"url", l:"Paste website / page URL → auto-fill", d:"AI reads the website or Facebook page and pre-fills; user confirms."}]},
  {id:"ob-required", group:"Onboarding", where:"wireframes.html#s-onboarding",
   q:"What is required before the first content is generated?",
   why:"More data = better content, but more drop-off.",
   opts:[
    {v:"min", l:"Business info + 1 connected account", d:"Brand kit, products and Telegram can be added later.", rec:true},
    {v:"full", l:"Everything (brand kit, products, Telegram)", d:"Best first output, highest drop-off."},
    {v:"tiny", l:"Only business name + category", d:"Instant demo content; generic results."}]},
  {id:"ob-telegram", group:"Onboarding", where:"wireframes.html#s-onboarding",
   q:"How does a user link Telegram to their workspace?",
   why:"Linking must be secure: one Telegram account must never approve another business's posts.",
   opts:[
    {v:"deeplink", l:"Deep link with one-time code", d:"Button opens t.me/bot?start=<code>; code expires in 10 min.", rec:true},
    {v:"qr", l:"QR code scan", d:"Same one-time code, shown as QR for desktop users."},
    {v:"manual", l:"Type a 6-digit code in the bot", d:"Works everywhere, one more manual step."}]},

  /* ---------------- Research ---------------- */
  {id:"rs-sources", group:"Research agent", where:"wireframes.html#s-research",
   q:"Which data sources does the research agent use in v1?",
   why:"Determines research depth, cost and legal risk.",
   opts:[
    {v:"core", l:"Official APIs + search/trend APIs + user data", d:"Own account analytics, Google Trends/search API, user's reviews & products.", rec:true},
    {v:"listening", l:"Above + licensed social-listening service", d:"Deeper competitor data, monthly cost per workspace."},
    {v:"scrape", l:"Web scraping of social sites", d:"Not recommended: breaks platform terms and is fragile."}]},
  {id:"rs-frequency", group:"Research agent", where:"wireframes.html#s-research",
   q:"How often does research refresh?",
   why:"Fresh trends vs. AI cost.",
   opts:[
    {v:"weekly", l:"Weekly + whenever a campaign is created", d:"Feeds the weekly content plan.", rec:true},
    {v:"daily", l:"Daily", d:"Catches trends fastest; higher cost."},
    {v:"manual", l:"Only when user clicks “Run research”", d:"Cheapest; least automatic."}]},
  {id:"rs-competitors", group:"Research agent", where:"wireframes.html#s-research",
   q:"Where does the competitor list come from?",
   why:"",
   opts:[
    {v:"both", l:"User adds up to 5, AI suggests more", d:"User confirms AI suggestions before they are tracked.", rec:true},
    {v:"user", l:"User only", d:"Full control, may miss competitors."},
    {v:"ai", l:"AI finds them automatically", d:"Zero effort, risk of irrelevant picks."}]},

  /* ---------------- Strategy & calendar ---------------- */
  {id:"st-cadence", group:"Strategy & calendar", where:"wireframes.html#s-calendar",
   q:"How is posting frequency decided?",
   why:"",
   opts:[
    {v:"ai", l:"AI suggests per platform (e.g. 3–5/week), user can change", d:"Based on goals, plan limits and past performance.", rec:true},
    {v:"daily", l:"Fixed daily posting", d:"Simple; risks low-quality filler."},
    {v:"user", l:"User sets exact numbers", d:"Full control, less ‘assistant’ feel."}]},
  {id:"cal-view", group:"Strategy & calendar", where:"wireframes.html#s-calendar",
   q:"Default calendar view?",
   why:"",
   opts:[
    {v:"week", l:"Week view", d:"Matches the weekly content plan.", rec:true},
    {v:"month", l:"Month view", d:"Better overview, less detail."},
    {v:"board", l:"Kanban board by status", d:"Idea → Draft → Waiting approval → Scheduled → Published."}]},

  /* ---------------- Content creation ---------------- */
  {id:"tx-variants", group:"Content creation", where:"wireframes.html#s-editor",
   q:"How many caption options does the AI produce per post?",
   why:"",
   opts:[
    {v:"3", l:"3 options, best one pre-selected", d:"User can swap with one tap (also in Telegram).", rec:true},
    {v:"1", l:"1 caption", d:"Fastest, cheapest."},
    {v:"5", l:"5 options", d:"More choice, more decision fatigue."}]},
  {id:"im-approach", group:"Content creation", where:"wireframes.html#s-editor",
   q:"How are image posts produced?",
   why:"Real products must never be changed by AI when advertising a real item.",
   opts:[
    {v:"template", l:"Brand templates + real product photo compositing", d:"Background removal, brand colors, logo, promo text over the real photo. AI generates backgrounds/scenes only.", rec:true},
    {v:"genai", l:"Full AI image generation using product as reference", d:"More creative; risk of altering product details."},
    {v:"tpl-only", l:"Templates only, no AI imagery", d:"Safest and cheapest; less variety."}]},
  {id:"im-editor", group:"Content creation", where:"wireframes.html#s-editor",
   q:"How much image editing is available to the user?",
   why:"",
   opts:[
    {v:"light", l:"Light editor (text, colors, layout swap, crop)", d:"Covers most fixes without a full design tool.", rec:true},
    {v:"full", l:"Full canvas editor", d:"Canva-like; large build effort."},
    {v:"regen", l:"Regenerate only (no editor)", d:"Ask the AI for changes in words."}]},
  {id:"vd-v1", group:"Content creation", where:"wireframes.html#s-video",
   q:"What does video generation do in the first version?",
   why:"Fully AI-generated video is expensive and less controllable.",
   opts:[
    {v:"slideshow", l:"Image-to-video: templates, motion, transitions, subtitles", d:"Built from real product photos; vertical 9:16 export.", rec:true},
    {v:"aivideo", l:"AI-generated video clips", d:"Text/image-to-video models; high cost per second."},
    {v:"avatar", l:"AI presenter / avatar videos", d:"Talking-head explainers; niche use."}]},
  {id:"vd-music", group:"Content creation", where:"wireframes.html#s-video",
   q:"Where does video background music come from?",
   why:"Unlicensed music causes takedowns and muted videos.",
   opts:[
    {v:"library", l:"Built-in licensed royalty-free library", d:"Mood-tagged tracks the AI can pick from.", rec:true},
    {v:"upload", l:"User uploads own music", d:"User is responsible for rights."},
    {v:"none", l:"No music in v1", d:"Simplest."}]},
  {id:"vd-voice", group:"Content creation", where:"wireframes.html#s-video",
   q:"Voiceover in videos?",
   why:"",
   opts:[
    {v:"optional", l:"Optional AI voiceover (in the caption languages)", d:"Off by default; toggle per video.", rec:true},
    {v:"none", l:"No voiceover in v1", d:"Text overlays and subtitles only."},
    {v:"always", l:"Always add voiceover", d:"More engaging, more cost."}]},

  /* ---------------- Approval & Telegram ---------------- */
  {id:"ap-default", group:"Approval & Telegram", where:"wireframes.html#s-automation",
   q:"Which publishing mode is the default for new users?",
   why:"Trust has to be earned before AI posts on a brand's behalf.",
   opts:[
    {v:"approval", l:"Approval Mode", d:"Every post goes to Telegram/dashboard first.", rec:true},
    {v:"autopilot", l:"Autopilot Mode", d:"Posts publish automatically after checks."},
    {v:"ask", l:"Ask during onboarding", d:"User picks; most will still pick Approval."}]},
  {id:"ap-rules", group:"Approval & Telegram", where:"wireframes.html#s-automation",
   q:"Which posts are allowed to go out on Autopilot?",
   why:"",
   opts:[
    {v:"rules", l:"Rule-based: quality score + platform allowed + content type", d:"e.g. text & image only, quality ≥ 80, no price claims; videos still need approval.", rec:true},
    {v:"all", l:"Everything that passes the quality gate", d:"Maximum automation."},
    {v:"earned", l:"Earned trust: after N approved posts without edits", d:"Autopilot unlocks per content type gradually."}]},
  {id:"tg-edit", group:"Approval & Telegram", where:"wireframes.html#s-telegram",
   q:"How does the user edit a post from Telegram?",
   why:"",
   opts:[
    {v:"chat", l:"Reply in chat (new text or AI instruction)", d:"“Make it more professional” → AI regenerates.", rec:true},
    {v:"miniapp", l:"Telegram Mini App editor", d:"A small web editor opening inside Telegram."},
    {v:"link", l:"Link to the web dashboard", d:"Simplest to build."}]},
  {id:"tg-timeout", group:"Approval & Telegram", where:"wireframes.html#s-telegram",
   q:"What happens if nobody responds to an approval request?",
   why:"",
   opts:[
    {v:"remind", l:"Remind once, then hold (never auto-publish)", d:"Post stays ‘Waiting’; slot moves.", rec:true},
    {v:"auto", l:"Auto-publish after X hours", d:"Only if user explicitly enables it."},
    {v:"expire", l:"Expire the post", d:"Missed slot is skipped."}]},
  {id:"tg-team", group:"Approval & Telegram", where:"wireframes.html#s-telegram",
   q:"Who can approve?",
   why:"",
   opts:[
    {v:"role", l:"Any linked member with Approver role", d:"Owner invites team members; roles checked on every button press.", rec:true},
    {v:"owner", l:"Only the workspace owner", d:"Simplest."},
    {v:"two", l:"Two approvals required", d:"For agencies with client sign-off."}]},

  /* ---------------- Publishing ---------------- */
  {id:"pb-platforms", group:"Publishing", where:"wireframes.html#s-accounts",
   q:"Which platforms ship in the first release?",
   why:"Every platform needs its own app review; each one adds weeks.",
   opts:[
    {v:"meta", l:"Facebook Pages + Instagram first, then add others", d:"Decided 2026-12-07. One Meta app review covers both; the biggest platforms for small shops in most markets.", rec:true},
    {v:"five", l:"Facebook, Instagram, LinkedIn, YouTube, TikTok", d:"Broader launch, longer before release."},
    {v:"all", l:"All 8 platforms", d:"Including X, Pinterest, Threads."}]},
  {id:"pb-method", group:"Publishing", where:"architecture.html#s-publish",
   q:"How does TrendBerry post to social accounts?",
   why:"Decided 2026-12-07: official APIs with TrendBerry's own plug-in adapters.",
   opts:[
    {v:"official", l:"Official APIs, own plug-in adapters (+ assisted posting for API gaps)", d:"Decided. Free except X; full control; one plug-in per platform.", rec:true},
    {v:"hybrid", l:"Own adapters for Meta, unified posting service for the rest", d:"Faster for extra platforms, monthly per-account fee."},
    {v:"unified", l:"Unified posting service for everything", d:"Fastest launch, highest running cost, external dependency."}]},
  {id:"pb-time", group:"Publishing", where:"wireframes.html#s-queue",
   q:"How is the posting time chosen?",
   why:"",
   opts:[
    {v:"ai", l:"AI best time per platform", d:"Learns from the account's own audience activity.", rec:true},
    {v:"fixed", l:"User-defined time slots", d:"e.g. 10:00 and 20:00 daily."},
    {v:"now", l:"Immediately after approval", d:"No scheduling."}]},
  {id:"pb-failure", group:"Publishing", where:"wireframes.html#s-queue",
   q:"What happens when a publish fails?",
   why:"",
   opts:[
    {v:"retry", l:"Retry 3× with backoff, then Telegram alert", d:"Token problems trigger a reconnect request.", rec:true},
    {v:"alert", l:"Alert immediately, no retry", d:"User decides."},
    {v:"silent", l:"Retry silently until success", d:"User may never know."}]},

  /* ---------------- Analytics ---------------- */
  {id:"an-metric", group:"Analytics & learning", where:"wireframes.html#s-analytics",
   q:"Which metric does the AI optimize first?",
   why:"",
   opts:[
    {v:"eng", l:"Engagement rate", d:"Reactions, comments, shares, saves ÷ reach.", rec:true},
    {v:"reach", l:"Reach / impressions", d:"Awareness focus."},
    {v:"clicks", l:"Link clicks / messages / sales", d:"Needs link tracking or inbox data."}]},
  {id:"an-learning", group:"Analytics & learning", where:"wireframes.html#s-analytics",
   q:"How do learnings change future content?",
   why:"",
   opts:[
    {v:"auto", l:"Automatically adjusts next week's plan, shows ‘why’", d:"User sees what changed and can undo.", rec:true},
    {v:"suggest", l:"Suggests changes, user applies", d:"More control."},
    {v:"off", l:"Reports only, no learning", d:""}]},

  /* ---------------- Dashboard UI ---------------- */
  {id:"ui-nav", group:"Dashboard UI", where:"wireframes.html#s-dashboard",
   q:"Main navigation style?",
   why:"",
   opts:[
    {v:"side", l:"Left sidebar", d:"Room for 9+ sections and workspace switcher.", rec:true},
    {v:"top", l:"Top tabs", d:"More horizontal space for calendar."},
    {v:"mobile", l:"Mobile-first bottom bar", d:"If most users manage from phones."}]},
  {id:"ui-home", group:"Dashboard UI", where:"wireframes.html#s-dashboard",
   q:"What should the home screen focus on?",
   why:"",
   opts:[
    {v:"today", l:"Today: waiting approvals + next posts + AI insight", d:"Action-first.", rec:true},
    {v:"stats", l:"Analytics overview", d:"Numbers-first."},
    {v:"calendar", l:"The calendar itself", d:"Plan-first."}]},
  {id:"ui-theme", group:"Dashboard UI", where:"wireframes.html#s-settings",
   q:"Visual theme?",
   why:"",
   opts:[
    {v:"both", l:"Light + dark, brand-colour accent", d:"", rec:true},
    {v:"light", l:"Light only", d:""},
    {v:"brand", l:"Follows each workspace's brand color", d:""}]},
  {id:"ui-agency", group:"Dashboard UI", where:"wireframes.html#s-dashboard",
   q:"Where does the workspace (business) switcher live?",
   why:"",
   opts:[
    {v:"sidebar", l:"Top of the sidebar", d:"One click to switch businesses.", rec:true},
    {v:"portal", l:"Separate agency portal page", d:"Overview of all clients first."},
    {v:"none", l:"No switcher (one business per account)", d:""}]},

  /* ---------------- Tech stack ---------------- */
  {id:"tech-frontend", group:"Tech stack", where:"",
   q:"Frontend (web dashboard)?",
   why:"",
   opts:[
    {v:"next", l:"Next.js + React + Tailwind", d:"SSR for marketing pages, app routes for dashboard.", rec:true},
    {v:"vite", l:"React SPA (Vite)", d:"Simpler hosting."},
    {v:"nuxt", l:"Vue / Nuxt", d:""}]},
  {id:"tech-backend", group:"Tech stack", where:"",
   q:"Backend API & workers?",
   why:"",
   opts:[
    {v:"node", l:"Node.js (NestJS) + background workers", d:"Same language as frontend.", rec:true},
    {v:"python", l:"Python (FastAPI) + Celery", d:"Strong AI/media ecosystem."},
    {v:"laravel", l:"PHP Laravel + Horizon", d:""}]},
  {id:"tech-db", group:"Tech stack", where:"",
   q:"Data storage?",
   why:"",
   opts:[
    {v:"pg", l:"PostgreSQL + Redis + S3-compatible storage", d:"pgvector for brand memory/embeddings.", rec:true},
    {v:"supabase", l:"Supabase (managed Postgres + storage + auth)", d:"Faster start."},
    {v:"mongo", l:"MongoDB + S3", d:""}]},
  {id:"tech-queue", group:"Tech stack", where:"",
   q:"Job queue / workflow engine?",
   why:"Research, rendering and publishing are long-running jobs.",
   opts:[
    {v:"bullmq", l:"BullMQ on Redis", d:"Simple, proven for retries and delays.", rec:true},
    {v:"temporal", l:"Temporal workflows", d:"Durable multi-step workflows; more ops."},
    {v:"cloud", l:"Cloud queues (SQS / Cloud Tasks)", d:""}]},
  {id:"tech-llm", group:"Tech stack", where:"",
   q:"Language model provider?",
   why:"Used by research, strategy, captions, Telegram chat and quality checks.",
   opts:[
    {v:"claude", l:"Claude (Anthropic) as primary", d:"Strong reasoning and writing; behind a provider interface.", rec:true},
    {v:"openai", l:"OpenAI as primary", d:""},
    {v:"router", l:"Multi-provider router", d:"Pick model per task; more complexity."}]},
  {id:"tech-image", group:"Tech stack", where:"",
   q:"Image generation / editing engine?",
   why:"",
   opts:[
    {v:"api", l:"Managed image APIs behind one interface", d:"Swap providers without code changes.", rec:true},
    {v:"self", l:"Self-hosted open models on GPU", d:"Cheaper at scale, ops heavy."},
    {v:"none", l:"No AI imagery (templates only)", d:""}]},
  {id:"tech-video", group:"Tech stack", where:"",
   q:"Video rendering?",
   why:"",
   opts:[
    {v:"remotion", l:"Template renderer (Remotion / FFmpeg) on workers", d:"Full control, cheap per video.", rec:true},
    {v:"saas", l:"Video rendering API service", d:"Faster to build, per-render fee."},
    {v:"ai", l:"AI video model API", d:"Only if AI video is chosen."}]},
  {id:"tech-host", group:"Tech stack", where:"",
   q:"Hosting?",
   why:"",
   opts:[
    {v:"split", l:"Vercel (web) + container host for API/workers", d:"e.g. Railway, Fly.io or Render.", rec:true},
    {v:"aws", l:"All on AWS / GCP", d:"Most control and scale."},
    {v:"vps", l:"Single VPS (Docker Compose)", d:"Cheapest start."}]}
];
