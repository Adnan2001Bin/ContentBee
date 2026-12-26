/* What a business sells and everything that follows from it (BT1): the words of the setup, product and campaign screens,
   which product details it has, its campaign types, and what the planners plan. One entry per product kind:
   `goods` (shops, restaurants, salons, gyms: every type before BT1, unchanged) and `software` (an app or an online
   service: its products are plans and features, with a sign-up link and no stock, sizes, delivery or pickup).
   A business type names its kind in its own data (`onboarding.ts`, `productKind`; missing = goods). The web, the API,
   the mock and the AI layer read this through rules/business-kind.ts by the workspace's business type, never by a
   type's name. Data only. "{product}" stands for the product's name. */
import type { CampaignType } from "../rules/campaign-plan";
import type { BillingPeriod, LinkKind, ProductKind } from "../types";
import { BRAND } from "../brand";

export type KindWords = {
  /** The Business brain tab and the summary's row. */
  name: string;
  /** Inside a sentence. */
  one: string;
  many: string;
  /** One picture of a product, in the names of its tiles and buttons ("Main photo of …"). */
  file: { one: string; many: string };
  /** The setup's step 1, and the preview beside it. */
  setup: { where: string; website: string; special: string; specialEmpty: string; buyers: string; buyer: string; nameEmpty: string };
  /** The setup's step 3. */
  step: {
    name: string;
    title: string;
    lead: string;
    upload: string;
    drop: string;
    input: string;
    types: string;
    /** What is uploaded, counted ("Up to 10 photos at a time"). */
    unit: { one: string; many: string };
    group: string;
    separate: string;
    together: string;
    togetherSub: string;
    aiTitle: string;
    aiText: string;
    review: string;
    empty: string;
    emptyText: string;
    examples: string;
    another: string;
    anotherHint: string;
    footNote: string;
    waiting: string;
    /** The preview's row while the AI reads. */
    reading: string;
  };
  /** What the first plan and "Generate next week" say while they work; "{country}" is the workspace's country. */
  plan: { research: string; images: string; checking: string };
  /** One product: the card in the setup and the drawer on the Business brain page. */
  item: {
    title: string;
    new: string;
    edit: string;
    add: string;
    saved: string;
    duplicated: string;
    reading: string;
    readingTitle: string;
    name: string;
    nameExample: string;
    nameError: string;
    type: string;
    price: string;
    priceHint: string;
    billing: string;
    description: string;
    descriptionExample: string;
    tags: string;
    tagExample: string;
    more: string;
    link: string;
    linkHint: string;
    linkOpens: string;
    files: string;
    filesInput: string;
    addFiles: string;
    fileHelp: string;
    /** How its pictures are posted. */
    promise: string;
    promote: string;
    /** What the AI did with its first picture: nothing yet, read with everything or without a name, unreadable, or not
     *  read because the plan's AI budget is used up ("{fields}" is what it filled in). */
    ai: { wait: string; waitText: string; filled: string; check: string; noName: string; noNameText: string; unread: string; capped: string; yourself: string };
  };
  /** The Business brain tab. */
  tab: { first: string; firstText: string; drop: string; dropHint: string; none: string };
  /** The campaign drawer and page. */
  campaign: { pick: string; pickNone: string; step: string; reading: string; prize: string; inIt: string; inItHint: string };
  /** The post editor's start screen, its texts and the photo library; `wrong`: a reason to send a post back. */
  post: { start: string; startText: string; brief: string; facts: string; library: string; libraryEmpty: string; wrong: string };
  /** The research page's headline and its line before the first report. */
  research: { title: string; empty: string };
  /** The Brand kit (its colours show only while the image engine is on). */
  kit: { colours: string; unchanged: string };
  /** The profile's folded part: opening hours and, for a kind with stock, delivery and orders. */
  hours: string;
};

export type BusinessKind = {
  words: KindWords;
  /** What a product of this kind has. `price`: whether the owner must type one; `look`: a colour and a material;
   *  `billing`: the price has a billing period; `links`: what its link may open; `video`: a short video may show it next
   *  to the pictures; `art`: the drawing used while it has no picture. */
  product: { price: "required" | "optional"; stock: boolean; sizes: boolean; look: boolean; sku: boolean; video: boolean; billing: readonly BillingPeriod[]; links: readonly LinkKind[]; art: string };
  campaigns: {
    /** The types this kind of business can start, the default first. */
    types: readonly CampaignType[];
    goals: readonly string[];
    /** What a type needs from the owner, when it isn't plain. */
    hints: Partial<Record<CampaignType, string>>;
    nameExample: string;
    notesExample: string;
    /** The title of a campaign's showcase post. */
    showcase: string;
  };
  planner: {
    /** The rule planner's pillar for each day of the week, Monday first. */
    week: readonly string[];
    /** The planned post's title per pillar; a pillar without one reads "{product}: {pillar} post". */
    titles: Readonly<Record<string, string>>;
    /** The content pillars the planners know, and those that are about a product (any product may be linked). */
    pillars: readonly string[];
    productPillars: readonly string[];
    /** The setup's first week: its pillars (one a day), how a product post is titled in turn when its pillar has no title
     *  of its own above, and general ideas. */
    firstWeek: readonly string[];
    productTitles: readonly string[];
    ideas: readonly string[];
    spareIdeas: readonly string[];
    /** The pillar of a post idea named here or in the business type's own ideas; others are read from their words. */
    ideaPillars: Readonly<Record<string, string>>;
    /** Post ideas about one product, when code makes them (the research's simple version, a trend). */
    productIdeas: readonly string[];
    /** Research made by code (no AI): a finding per product, its detail, and the default headline. */
    show: { title: string; detail: string; headline: string; behind: string };
  };
};

export const businessKinds: Record<ProductKind, BusinessKind> = {
  goods: {
    words: {
      name: "Products",
      one: "product",
      many: "products",
      file: { one: "photo", many: "photos" },
      setup: {
        where: "Where do you sell?",
        website: "yourshop.com",
        special: "What makes your shop special?",
        specialEmpty: "What makes your shop special…",
        buyers: "Who buys from you?",
        buyer: "Type of buyer",
        nameEmpty: "Your shop name",
      },
      step: {
        name: "Products",
        title: "Let's get to know your products",
        lead: "Upload product photos. AI will help identify their details, and you can review everything before saving.",
        upload: "Upload products",
        drop: "Drop product photos here",
        input: "Product photos",
        types: "JPG, PNG, WebP",
        unit: { one: "photo", many: "photos" },
        group: "Are these photos of different products?",
        separate: "Each photo shows a different product.",
        together: "One product",
        togetherSub: "Front, back, side or lifestyle photos of the same product.",
        aiTitle: "AI product recognition.",
        aiText: "AI suggests names, categories and what it can see in the photo. It never guesses prices, stock, sizes or codes. Review everything before you continue.",
        review: "Review product details",
        empty: "No products yet",
        emptyText: "Upload photos above, add a product by hand, or skip this step and add products later.",
        examples: "Use example photos",
        another: "Add another product",
        anotherHint: "You can add more products later.",
        footNote: "Products are optional. Add more later",
        waiting: "Unnamed product",
        reading: "Reading the photo…",
      },
      plan: { research: "What shoppers in {country} want this week", images: "Images from your product photos", checking: "Checking stock and campaigns" },
      item: {
        title: "Product",
        new: "New product",
        edit: "Edit product",
        add: "Add product",
        saved: "Product saved. Planned posts use the new details.",
        duplicated: "Product duplicated. Change what's different, like the colour or price.",
        reading: "AI is identifying the product…",
        readingTitle: "Reading your photo…",
        name: "Product name",
        nameExample: "e.g. Cotton summer tunic",
        nameError: "Give the product a name.",
        type: "Product type",
        price: "Price",
        priceHint: `Type the price. ${BRAND.name} never guesses prices.`,
        billing: "",
        description: "Product description",
        descriptionExample: "What would a customer want to know?",
        tags: "Product tags",
        tagExample: "e.g. cotton",
        more: "More product details",
        link: "Product URL",
        linkHint: "",
        linkOpens: "",
        files: "Photos",
        filesInput: "Product photo files",
        addFiles: "Add photos",
        fileHelp: "Add front, back or lifestyle photos",
        promise: "Your photos are posted exactly as you upload them: never cropped, retouched or changed.",
        promote: "Promote this product",
        ai: {
          wait: "Add a photo of the product.",
          waitText: "The AI reads it and fills in the name, category and tags. You type the price.",
          filled: "The AI filled in the {fields} from your photo.",
          check: "Check them, and type the price.",
          noName: "The AI filled in the {fields} from your photo,",
          noNameText: "but couldn't tell what the product is. Type its name and the price.",
          unread: "The AI couldn't read a product in this photo.",
          capped: "The AI didn't read this photo:",
          yourself: "Type the name, the category and the price yourself.",
        },
      },
      tab: {
        first: "Add your first products",
        firstText: "Drop a few photos. The AI fills in the details.",
        drop: "Drop product photos here",
        dropHint: "or browse · JPG or PNG · up to 20 at once",
        none: "No products match",
      },
      campaign: {
        pick: "Pick at least one product.",
        pickNone: "Out-of-stock products can't be picked.",
        step: "Products and platforms",
        reading: "Reading your products",
        prize: "e.g. one Tie-dye Scarf",
        inIt: "Products in this campaign",
        inItHint: "Out-of-stock items are swapped out",
      },
      post: {
        start: "Start from a product",
        startText: "Price and sizes fill in for you.",
        brief: "e.g. our new linen shirts are back in stock",
        facts: "your product facts",
        library: "your product photos",
        libraryEmpty: "add photos to your products",
        wrong: "Wrong product",
      },
      research: { title: "What's working for shops like yours this week", empty: "Trends, similar shops and your results, turned into post ideas." },
      kit: { colours: "Shop colours", unchanged: "Your product is never recoloured." },
      hours: "Hours, delivery and orders",
    },
    product: { price: "required", stock: true, sizes: true, look: true, sku: true, video: false, billing: [], links: [], art: "box" },
    campaigns: {
      types: ["Sale", "New arrivals", "Holiday", "Giveaway", "Restock", "Something else"],
      goals: ["Sell more of these products", "Launch something new", "Get more followers", "Bring people to the shop"],
      hints: {},
      nameExample: "e.g. Weekend sale",
      notesExample: "e.g. show the dresses in outdoor photos (put an offer like 20% off in the goal, so posts may use it)",
      showcase: "Look of the day: {product}",
    },
    planner: {
      week: ["Product", "Styling", "Behind the scenes", "Customer", "Product", "Tips", "Product"],
      titles: { Styling: "3 ways to wear the {product}" },
      pillars: ["Product", "Styling", "Behind the scenes", "Customer", "Tips", "Promotion", "Campaign"],
      productPillars: ["Product", "Styling", "Promotion", "Campaign"],
      firstWeek: ["Product", "Behind the scenes", "Product", "Tips", "Product", "Customer", "Product"],
      productTitles: ["Meet the {product}", "{product} up close", "Why people pick the {product}", "The {product}, in detail"],
      ideas: ["New in", "Customer favourite", "Behind the scenes", "How to use it", "Order online", "Thank you"],
      spareIdeas: ["Meet the team", "A look at our week", "Answering a common question", "What's new this week", "Where to find us"],
      ideaPillars: {},
      productIdeas: ["{product} up close", "Questions people ask about the {product}"],
      show: {
        title: "Show the {product} in use",
        detail: "A close look at the product, how it is used and what people ask about it.",
        headline: "Show your products in use this week.",
        behind: "Behind the scenes of the business",
      },
    },
  },
  software: {
    words: {
      name: "Plans & features",
      one: "plan or feature",
      many: "plans and features",
      file: { one: "picture", many: "pictures" },
      setup: {
        where: "Where are you based?",
        website: "yourapp.com",
        special: "What makes your software special?",
        specialEmpty: "What makes your software special…",
        buyers: "Who is it for?",
        buyer: "Type of customer",
        nameEmpty: "Your software's name",
      },
      step: {
        name: "Plans",
        title: "Show us your plans and features",
        lead: "Add a screenshot or a short video of each one, with its sign-up or trial link. The AI fills in what it can see, and you check everything before saving.",
        upload: "Upload screenshots or short videos",
        drop: "Drop screenshots or short videos here",
        input: "Screenshots and short videos",
        types: "JPG, PNG, WebP, MP4, MOV, WebM",
        unit: { one: "file", many: "files" },
        group: "Do these show different plans or features?",
        separate: "Each file shows a different plan or feature.",
        together: "One plan or feature",
        togetherSub: "Several screens or a short video of the same one.",
        aiTitle: "AI reads your screenshots.",
        aiText: "AI suggests a name and what the screen shows. It never guesses prices, trials or links. Review everything before you continue.",
        review: "Review plans and features",
        empty: "No plans or features yet",
        emptyText: "Upload screenshots above, add a plan or a feature by hand, or skip this step and add them later.",
        examples: "Use example plans",
        another: "Add another plan or feature",
        anotherHint: "You can add more later.",
        footNote: "Plans and features are optional. Add more later",
        waiting: "Unnamed plan or feature",
        reading: "Reading the screenshot…",
      },
      plan: { research: "What your customers in {country} need this week", images: "Your own screenshots and videos", checking: "Checking your plans and campaigns" },
      item: {
        title: "Plan or feature",
        new: "New plan or feature",
        edit: "Edit plan or feature",
        add: "Add plan or feature",
        saved: "Saved. Planned posts use the new details.",
        duplicated: "Duplicated. Change what's different, like the name or the price.",
        reading: "AI is reading your screenshot…",
        readingTitle: "Reading your screenshot…",
        name: "Name",
        nameExample: "e.g. Team plan, or Shared calendar",
        nameError: "Give the plan or feature a name.",
        type: "Type",
        price: "Price, optional",
        priceHint: "Leave it empty if it has no price of its own. Posts then don't mention one.",
        billing: "Billed",
        description: "What it does",
        descriptionExample: "What does it do, and who is it for?",
        tags: "Tags",
        tagExample: "e.g. teams",
        more: "More details",
        link: "Sign-up or trial link",
        linkHint: "Posts send people here.",
        linkOpens: "The link opens",
        files: "Screenshots or a short video",
        filesInput: "Screenshot and video files",
        addFiles: "Add a screenshot or video",
        fileHelp: "Add another screen or a short video",
        promise: "Your screenshots and videos are posted exactly as you upload them: never cropped, retouched or changed.",
        promote: "Promote this",
        ai: {
          wait: "Add a screenshot or a short video.",
          waitText: "The AI reads it and fills in the name, category and tags. You add the link, and the price if it has one.",
          filled: "The AI filled in the {fields} from your screenshot.",
          check: "Check them, and add the link and the price.",
          noName: "The AI filled in the {fields} from your screenshot,",
          noNameText: "but couldn't tell what it shows. Type its name.",
          unread: "The AI couldn't read this screenshot.",
          capped: "The AI didn't read this screenshot:",
          yourself: "Type the name and what it does yourself.",
        },
      },
      tab: {
        first: "Add your first plan or feature",
        firstText: "Add a screenshot or a short video and your sign-up link.",
        drop: "Add a plan or a feature",
        dropHint: "JPG, PNG or a short video",
        none: "No plans or features match",
      },
      campaign: {
        pick: "Pick at least one plan or feature.",
        pickNone: "Each post uses that plan's or feature's own link and price.",
        step: "Plans and platforms",
        reading: "Reading your plans and features",
        prize: "e.g. three months of the Team plan",
        inIt: "Plans and features in this campaign",
        inItHint: "Each post uses its own link and price",
      },
      post: {
        start: "Start from a plan or feature",
        startText: "Its price and link fill in for you.",
        brief: "e.g. the shared calendar now works on phones",
        facts: "your plans and features",
        library: "the pictures of your plans and features",
        libraryEmpty: "add screenshots to your plans and features",
        wrong: "Wrong plan or feature",
      },
      research: { title: "What's working for software like yours this week", empty: "What your customers need, similar software and your results, turned into post ideas." },
      kit: { colours: "Brand colours", unchanged: "Your pictures are never recoloured." },
      hours: "Support hours",
    },
    product: { price: "optional", stock: false, sizes: false, look: false, sku: false, video: true, billing: ["month", "year"], links: ["signup", "trial", "demo"], art: "app" },
    campaigns: {
      types: ["Launch", "New feature", "Free trial", "Discount", "Webinar or event", "Holiday", "Giveaway", "Something else"],
      goals: ["Get more sign-ups", "Get more people on the free trial", "Show what's new", "Get more followers"],
      hints: {
        "Free trial": "Pick a plan whose link opens a free trial.",
        Discount: "Put the discount in the name, like “20% off the yearly plan”. Posts use only that.",
        "Webinar or event": "It takes place on the last day. Put its time in the name, like “Live demo at 3 pm”.",
      },
      nameExample: "e.g. Shared calendar launch",
      notesExample: "e.g. show the calendar on a phone, keep it practical",
      showcase: "Feature spotlight: {product}",
    },
    planner: {
      week: ["Feature spotlight", "How-to", "Behind the scenes", "Customer story", "Product update", "Tips", "Comparison"],
      titles: {
        "Feature spotlight": "Feature spotlight: {product}",
        "How-to": "How to get started with {product}",
        "Customer story": "{product}: who it helps",
        Comparison: "Before and after {product}",
        "Product update": "What you can do with {product}",
        Tips: "Tip of the week: {product}",
        "Behind the scenes": "Behind the scenes: {product}",
      },
      pillars: ["Feature spotlight", "How-to", "Customer story", "Comparison", "Product update", "Tips", "Behind the scenes", "Promotion", "Campaign"],
      productPillars: ["Feature spotlight", "How-to", "Comparison", "Product update", "Promotion", "Campaign"],
      firstWeek: ["Feature spotlight", "Behind the scenes", "How-to", "Tips", "Product update", "Customer story", "Comparison"],
      productTitles: ["How {product} works", "What you get with {product}", "{product}, step by step"],
      ideas: ["Feature spotlight", "How to get started", "Who it helps", "The old way or the new way", "Product update", "Tip of the week", "Behind the scenes"],
      spareIdeas: ["Meet the team", "A question we often get", "Getting started, step by step", "What we are working on", "Why we built it"],
      ideaPillars: {
        "Feature spotlight": "Feature spotlight",
        "How to get started": "How-to",
        "Who it helps": "Customer story",
        "The old way or the new way": "Comparison",
        "Product update": "Product update",
        "Tip of the week": "Tips",
        "Behind the scenes": "Behind the scenes",
        "Meet the team": "Behind the scenes",
        "A question we often get": "Tips",
        "Getting started, step by step": "How-to",
        "What we are working on": "Behind the scenes",
        "Why we built it": "Behind the scenes",
      },
      productIdeas: ["How {product} works", "Questions people ask about {product}"],
      show: {
        title: "Show what {product} does",
        detail: "A short look at the screen, the problem it solves and what people ask about it.",
        headline: "Show what your software does this week.",
        behind: "Behind the scenes: how we build it",
      },
    },
  },
};
