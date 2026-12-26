/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import { BRAND } from "../brand";
import type { OnboardingData } from "../types";

export const onboarding: OnboardingData = {
  steps: ["Business", "Voice", "Products", "Accounts", "Telegram", "Mode", "First plan"],
  tones: [
    {
      key: "Friendly",
      samples: {
        en: "New cotton tunic just landed 🌿 Soft, breathable and only {price}!",
        es: "Nueva túnica de algodón 🌿 Suave, fresca y solo {price}.",
        bn: "নতুন সুতির টিউনিক এসে গেছে 🌿 নরম, আরামদায়ক আর মাত্র {price}!"
      }
    },
    {
      key: "Elegant",
      samples: {
        en: "Introducing the Breezy Cotton Tunic. Quiet colour, fine cotton. {price}.",
        es: "Presentamos la Breezy Cotton Tunic. Color sereno, algodón fino. {price}.",
        bn: "পরিচয় করিয়ে দিচ্ছি Breezy Cotton Tunic। শান্ত রং, মিহি সুতি। {price}।"
      }
    },
    {
      key: "Playful",
      samples: {
        en: "Hot outside? Your new tunic is very chill 😎 {price}.",
        es: "¿Hace calor? Tu nueva túnica es muy fresca 😎 {price}.",
        bn: "বাইরে গরম? তোমার নতুন টিউনিক একদম কুল 😎 {price}।"
      }
    },
    {
      key: "Professional",
      samples: {
        en: "Breezy Cotton Tunic. 100% cotton, sizes S–XL. {price}. Ships nationwide.",
        es: "Breezy Cotton Tunic. 100% algodón, tallas S–XL. {price}. Envíos a todo el país.",
        bn: "Breezy Cotton Tunic। ১০০% সুতি, সাইজ S–XL। {price}। সারা দেশে ডেলিভারি।"
      }
    }
  ],
  pages: [
    {
      name: "Fashion Store",
      type: "Facebook Page",
      followers: 18400,
      linkedHandle: "@fashionstore.shop"
    },
    {
      name: "Fashion Store Outlet",
      type: "Facebook Page",
      followers: 1200,
      linkedHandle: null
    }
  ],
  telegramCode: `${BRAND.code}-4821`,
  who: ["Women", "Men", "Everyone"],
  ages: ["Under 18", "18–24", "25–34", "35–44", "45–54", "55+"],
  starters: [
    {
      id: "fashion",
      label: "Clothing & fashion",
      special: [
        "Online shop",
        "Latest trends",
        "Affordable prices",
        "Good quality fabric",
        "Free delivery",
        "Easy returns",
        "Local brand",
        "Handmade"
      ],
      buyers: ["Students", "Office workers", "Young mothers", "Gift buyers", "Online shoppers", "Tourists"],
      pick: {
        special: [0, 1, 4],
        who: "Women",
        ages: [1, 2],
        buyers: [0, 1]
      },
      sample: "p2",
      productIds: ["p1", "p2", "p3"]
    },
    {
      id: "food",
      label: "Food & restaurant",
      special: [
        "Fresh every day",
        "Home delivery",
        "Takeaway",
        "Dine-in",
        "Family friendly",
        "Vegetarian options",
        "Late-night orders",
        "Good value"
      ],
      buyers: ["Office workers", "Families", "Students", "Couples", "Tourists", "Party orders"],
      pick: {
        special: [0, 1, 2, 3],
        who: "Everyone",
        ages: [1, 2, 3],
        buyers: [0, 1, 2]
      },
      sample: "f1",
      products: [
        {
          id: "f1",
          name: "Smash Burger",
          category: "Mains",
          price: 14,
          detail: "Serves 1 · on the menu daily",
          color: "#8B4A2B",
          shape: "burger",
          tags: ["beef", "bestseller"]
        },
        {
          id: "f2",
          name: "Iced Caramel Latte",
          category: "Drinks",
          price: 6,
          detail: "Regular or large",
          color: "#B07A4F",
          shape: "coffee",
          tags: ["coffee", "iced"]
        },
        {
          id: "f3",
          name: "Margherita Pizza",
          category: "Pizza",
          price: 16,
          detail: "12 inch · vegetarian",
          color: "#E2553C",
          shape: "pizza",
          tags: ["vegetarian", "wood-fired"]
        }
      ],
      name: "Spice Route Kitchen",
      colors: ["#C8553D", "#F6E7D7", "#2B2A33", "#F2A541"],
      about: "Neighbourhood kitchen with dine-in, takeaway and delivery. Smash burgers, wood-fired pizza and good coffee.",
      audience: "Office workers at lunch, families at the weekend, students ordering late.",
      emoji: "🍔",
      posts: [
        "New on the menu",
        "Lunch deal",
        "Behind the kitchen",
        "Weekend special",
        "Customer favourite",
        "Order online",
        "Happy hour"
      ],
      hook: {
        en: "Juicy, freshly made and ready in 10 minutes",
        es: "Jugosa, recién hecha y lista en 10 minutos",
        bn: "রসালো, টাটকা বানানো আর ১০ মিনিটে তৈরি"
      },
      facts: {
        en: "Fresh beef, brioche bun, house sauce",
        es: "Carne fresca, pan brioche, salsa de la casa",
        bn: "টাটকা গরুর মাংস, ব্রিওশ বান, হাউস সস"
      }
    },
    {
      id: "beauty",
      label: "Beauty & salon",
      special: [
        "Skilled stylists",
        "Own skincare range",
        "Online booking",
        "Natural products",
        "Affordable prices",
        "Bridal packages",
        "Men’s grooming",
        "Home service"
      ],
      buyers: ["Working women", "Brides", "Students", "Regular clients", "Teens", "Gift buyers"],
      pick: {
        special: [0, 1, 2],
        who: "Women",
        ages: [1, 2, 3],
        buyers: [0, 1]
      },
      sample: "b2",
      products: [
        {
          id: "b1",
          name: "Rose Lip Tint",
          category: "Makeup",
          price: 18,
          detail: "4 shades · 42 in stock",
          color: "#C2477A",
          shape: "lipstick",
          tags: ["rose", "long-lasting"]
        },
        {
          id: "b2",
          name: "Vitamin C Serum",
          category: "Skincare",
          price: 32,
          detail: "30 ml · 25 in stock",
          color: "#E8A33A",
          shape: "serum",
          tags: ["vitamin C", "brightening"]
        },
        {
          id: "b3",
          name: "Hydrating Night Cream",
          category: "Skincare",
          price: 28,
          detail: "50 ml · 31 in stock",
          color: "#8FA9D6",
          shape: "jar",
          tags: ["hydrating", "night"]
        }
      ],
      name: "Glow Salon",
      colors: ["#B5487A", "#F8E6EE", "#2B2A33", "#D9A441"],
      about: "Hair and skin studio with its own small range of skincare and makeup. Booking online or by DM.",
      audience: "Women 20–45 who want easy self-care, booking on their phones.",
      emoji: "✨",
      posts: [
        "Product spotlight",
        "Before and after",
        "Skincare tip",
        "Book a slot",
        "Customer review",
        "New arrival",
        "Weekend glow"
      ],
      hook: {
        en: "Brighter skin in two weeks",
        es: "Piel más luminosa en dos semanas",
        bn: "দুই সপ্তাহে উজ্জ্বল ত্বক"
      },
      facts: {
        en: "Vitamin C 15%, 30 ml, for every skin type",
        es: "Vitamina C 15 %, 30 ml, para todo tipo de piel",
        bn: "ভিটামিন সি ১৫%, ৩০ মিলি, সব ধরনের ত্বকের জন্য"
      }
    },
    {
      id: "fitness",
      label: "Fitness & gym",
      special: [
        "Group classes",
        "Personal training",
        "Open early and late",
        "Supplements shop",
        "Women-only hours",
        "Beginner friendly",
        "Modern equipment",
        "Affordable plans"
      ],
      buyers: ["Office workers", "Students", "Beginners", "Athletes", "Older adults", "Couples"],
      pick: {
        special: [0, 1, 2],
        who: "Everyone",
        ages: [1, 2, 3],
        buyers: [0, 1, 2]
      },
      sample: "g2",
      products: [
        {
          id: "g1",
          name: "Adjustable Dumbbells",
          category: "Equipment",
          price: 89,
          detail: "2–20 kg pair · 8 in stock",
          color: "#3C4D5C",
          shape: "dumbbell",
          tags: ["strength", "home gym"]
        },
        {
          id: "g2",
          name: "Protein Shaker",
          category: "Accessories",
          price: 15,
          detail: "700 ml · 60 in stock",
          color: "#0F9B8E",
          shape: "shaker",
          tags: ["teal", "leak-proof"]
        },
        {
          id: "g3",
          name: "Grip Yoga Mat",
          category: "Accessories",
          price: 35,
          detail: "6 mm · 22 in stock",
          color: "#7C5CFA",
          shape: "mat",
          tags: ["yoga", "non-slip"]
        }
      ],
      name: "FitZone Gym",
      colors: ["#0F9B8E", "#E3F4F1", "#1F2A30", "#F5A300"],
      about: "Local gym with classes, personal training and a small shop for gear and supplements.",
      audience: "Busy adults 22–45 who train before or after work.",
      emoji: "💪",
      posts: [
        "Gear of the week",
        "Class schedule",
        "Form tip",
        "Member story",
        "New in the shop",
        "Weekend challenge",
        "Recovery day"
      ],
      hook: {
        en: "Leak-proof and easy to clean",
        es: "Antigoteo y fácil de limpiar",
        bn: "লিক-প্রুফ আর সহজে পরিষ্কার করা যায়"
      },
      facts: {
        en: "700 ml, mixing ball, dishwasher safe",
        es: "700 ml, bola mezcladora, apto para lavavajillas",
        bn: "৭০০ মিলি, মিক্সিং বল, ডিশওয়াশারে ধোয়া যায়"
      }
    },
    {
      id: "electronics",
      label: "Electronics",
      special: [
        "Genuine products",
        "Same-day pickup",
        "1-year warranty",
        "Best prices",
        "Repairs",
        "Pay in instalments",
        "Expert advice",
        "Free delivery"
      ],
      buyers: ["Students", "Young professionals", "Gamers", "Parents", "Small businesses", "Gift buyers"],
      pick: {
        special: [0, 1, 2],
        who: "Everyone",
        ages: [1, 2],
        buyers: [0, 1]
      },
      sample: "e1",
      products: [
        {
          id: "e1",
          name: "Wireless Headphones",
          category: "Audio",
          price: 79,
          detail: "3 colours · 35 in stock",
          color: "#2B2A33",
          shape: "headphones",
          tags: ["noise cancelling", "bluetooth"]
        },
        {
          id: "e2",
          name: "Fit Smartwatch",
          category: "Wearables",
          price: 129,
          detail: "41 mm · 12 in stock",
          color: "#2F7FE0",
          shape: "watch",
          tags: ["fitness", "GPS"]
        },
        {
          id: "e3",
          name: "Nova Phone 5",
          category: "Phones",
          price: 399,
          detail: "128 GB · 9 in stock",
          color: "#5A6270",
          shape: "phone",
          tags: ["5G", "dual camera"]
        }
      ],
      name: "Volt Gadgets",
      colors: ["#2F7FE0", "#E6EEF9", "#1A1F29", "#F5A300"],
      about: "Gadget shop for headphones, wearables and phones, with same-day pickup and a 1-year warranty.",
      audience: "Students and young professionals who compare before they buy.",
      emoji: "🎧",
      posts: ["Deal of the day", "Unboxing", "How to choose", "Customer setup", "New arrival", "Tech tip", "Weekend deal"],
      hook: {
        en: "40 hours of battery and noise cancelling",
        es: "40 horas de batería y cancelación de ruido",
        bn: "৪০ ঘণ্টা ব্যাটারি আর নয়েজ ক্যানসেলিং"
      },
      facts: {
        en: "Bluetooth 5.3, 40 h battery, 1-year warranty",
        es: "Bluetooth 5.3, 40 h de batería, 1 año de garantía",
        bn: "ব্লুটুথ ৫.৩, ৪০ ঘণ্টা ব্যাটারি, ১ বছরের ওয়ারেন্টি"
      }
    },
    {
      id: "software",
      label: "Software / app / online service",
      productKind: "software",
      special: [
        "Free trial",
        "Easy to set up",
        "Works on phone",
        "Integrations",
        "Friendly support",
        "Secure data",
        "Made for teams",
        "Cancel any time"
      ],
      buyers: ["Small business owners", "Freelancers", "Agencies", "Teams", "Students", "Creators"],
      pick: {
        special: [1, 2, 4],
        who: "Everyone",
        ages: [1, 2, 3],
        buyers: [0, 1]
      },
      sample: "s1",
      products: [
        {
          id: "s1",
          name: "Starter plan",
          category: "Plans",
          price: 12,
          detail: "For one person · paid monthly",
          color: "#4F46E5",
          shape: "app",
          tags: ["one person", "monthly"],
          description: "Tasks, reminders and a calendar for one person, on phone and computer.",
          billingPeriod: "month",
          linkKind: "trial"
        },
        {
          id: "s2",
          name: "Team plan",
          category: "Plans",
          price: 39,
          detail: "For up to ten people · paid monthly",
          color: "#0F9B8E",
          shape: "team",
          tags: ["teams", "monthly"],
          description: "Everything in Starter, for up to ten people, with a shared calendar and roles.",
          billingPeriod: "month",
          linkKind: "trial"
        },
        {
          id: "s3",
          name: "Shared calendar",
          category: "Features",
          price: null,
          detail: "Part of the Team plan",
          color: "#E0719B",
          shape: "calendar",
          tags: ["calendar", "planning"],
          description: "Everyone sees the same calendar, and a change shows up for the whole team at once.",
          linkKind: "signup"
        }
      ],
      name: "Plainboard",
      colors: ["#4F46E5", "#ECEBFD", "#1E1B33", "#F5A300"],
      about: "Planning app for small teams: tasks, reminders and a shared calendar in one place, on phone and computer.",
      audience: "Owners of small businesses and freelancers who plan their own week, mostly 25–45.",
      emoji: "💻",
      posts: [
        "Feature spotlight",
        "How to get started",
        "Who it helps",
        "The old way or the new way",
        "Product update",
        "Tip of the week",
        "Behind the scenes"
      ],
      hook: {
        en: "Your whole week on one screen",
        es: "Toda tu semana en una pantalla",
        bn: "পুরো সপ্তাহ এক স্ক্রিনে"
      },
      facts: {
        en: "Tasks, reminders and a shared calendar, on phone and computer",
        es: "Tareas, recordatorios y un calendario compartido, en el móvil y el ordenador",
        bn: "কাজ, রিমাইন্ডার আর শেয়ার করা ক্যালেন্ডার, ফোনে ও কম্পিউটারে"
      }
    },
    {
      id: "other",
      label: "Something else",
      special: [
        "Handmade",
        "Unique gifts",
        "Eco-friendly",
        "Gift wrapping",
        "Local pickup",
        "Free delivery",
        "Small batches",
        "Custom orders"
      ],
      buyers: ["Gift buyers", "Home lovers", "Plant lovers", "Couples", "Office workers", "Company gifts"],
      pick: {
        special: [0, 1, 4],
        who: "Everyone",
        ages: [2, 3, 4],
        buyers: [0, 1]
      },
      sample: "h1",
      products: [
        {
          id: "h1",
          name: "Amber Soy Candle",
          category: "Home",
          price: 22,
          detail: "200 g · 40 in stock",
          color: "#E8B23A",
          shape: "candle",
          tags: ["soy", "amber"]
        },
        {
          id: "h2",
          name: "Speckled Ceramic Mug",
          category: "Kitchen",
          price: 18,
          detail: "350 ml · 28 in stock",
          color: "#3FA7A0",
          shape: "mug",
          tags: ["handmade", "teal"]
        },
        {
          id: "h3",
          name: "Potted Monstera",
          category: "Plants",
          price: 34,
          detail: "20 cm pot · 15 in stock",
          color: "#5E8C4A",
          shape: "plant",
          tags: ["easy care", "indoor"]
        }
      ],
      name: "Hearth & Home",
      colors: ["#5E8C4A", "#F1EDE3", "#2B2A33", "#E8B23A"],
      about: "Small home and gift shop: candles, ceramics and plants. Online orders and local pickup.",
      audience: "People buying gifts or making their home cosy, mostly 25–50.",
      emoji: "🕯️",
      posts: [
        "New in store",
        "Gift idea",
        "Styling your shelf",
        "Maker story",
        "Customer photo",
        "Plant care tip",
        "Weekend offer"
      ],
      hook: {
        en: "Hand-poured and burns for 40 hours",
        es: "Hecha a mano y dura 40 horas",
        bn: "হাতে ঢালা, জ্বলে ৪০ ঘণ্টা"
      },
      facts: {
        en: "Soy wax, cotton wick, 40 h burn time",
        es: "Cera de soja, mecha de algodón, 40 h de duración",
        bn: "সয়া মোম, সুতির সলতে, ৪০ ঘণ্টা জ্বলে"
      }
    }
  ]
};
