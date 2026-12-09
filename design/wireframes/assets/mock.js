/* ContentBee wireframes · shared mock data (one source for every page)
   ContentBee is international. Language, currency, time zone, holidays and payment methods come from the
   workspace region + the market-pack registry below; pages never hard-code a country, currency or language.
   Demo business: Fashion Store, a women's clothing boutique (region: United States, USD, English + Spanish captions).
   Fixed demo clock: Mon 6 Apr 2026, 10:00 workspace time. All names, handles, numbers and links are fictional. */
(function () {
  const NOW = '2026-04-06T10:00';

  /* ---------- platform registry (plug-ins; UI never hard-codes a platform) ---------- */
  const platforms = [
    { id: 'facebook', name: 'Facebook', kind: 'Page', status: 'enabled', color: '#1877F2', icon: 'facebook', glyph: 'f',
      formats: { text: true, image: true, carousel: true, reel: true, story: true }, captionLimit: 63206, hashtagsAdvised: 3,
      links: true, ratios: ['1:1', '4:5', '1.91:1', '9:16'], dailyLimit: 25, needs: 'A Facebook Page you manage' },
    { id: 'instagram', name: 'Instagram', kind: 'Professional account', status: 'enabled', color: '#E1306C', icon: 'instagram', glyph: 'ig',
      gradient: 'linear-gradient(45deg,#F9A825,#E1306C 50%,#7B3FE4)',
      formats: { text: false, image: true, carousel: true, reel: true, story: true }, captionLimit: 2200, hashtagsAdvised: 5,
      links: false, ratios: ['1:1', '4:5', '9:16'], dailyLimit: 100, needs: 'A Professional (Business or Creator) account linked to a Facebook Page' },
    { id: 'tiktok', name: 'TikTok', status: 'coming_soon', color: '#111111', icon: 'music-2', glyph: 'tt' },
    { id: 'youtube', name: 'YouTube', status: 'coming_soon', color: '#FF0033', icon: 'youtube', glyph: 'yt' },
    { id: 'linkedin', name: 'LinkedIn', status: 'coming_soon', color: '#0A66C2', icon: 'linkedin', glyph: 'in' },
    { id: 'pinterest', name: 'Pinterest', status: 'coming_soon', color: '#E60023', icon: 'pin', glyph: 'p' },
    { id: 'threads', name: 'Threads', status: 'coming_soon', color: '#101010', icon: 'at-sign', glyph: '@' },
    { id: 'x', name: 'X', status: 'coming_soon', color: '#0F0F0F', icon: 'x', glyph: 'x' }
  ];

  /* ---------- language registry ----------
     captions: the AI can write captions in it · ui: the interface is translated (English only for now) */
  const languages = [
    { code: 'en', name: 'English', native: 'English', captions: true, ui: true },
    { code: 'es', name: 'Spanish', native: 'Español', captions: true, ui: false },
    { code: 'fr', name: 'French', native: 'Français', captions: true, ui: false },
    { code: 'de', name: 'German', native: 'Deutsch', captions: true, ui: false },
    { code: 'pt', name: 'Portuguese', native: 'Português', captions: true, ui: false },
    { code: 'it', name: 'Italian', native: 'Italiano', captions: true, ui: false },
    { code: 'nl', name: 'Dutch', native: 'Nederlands', captions: true, ui: false },
    { code: 'ar', name: 'Arabic', native: 'العربية', captions: false, ui: false, rtl: true, note: 'Comes with a market pack (right-to-left layout)' }
  ];

  /* ---------- market packs (plug-ins, like platforms) ----------
     A pack adds what one market needs: languages + fonts, currency, local payment methods, holiday/season calendar,
     research sources and number/date formats. "Global" is the default; local packs are added when we have clients there. */
  const markets = [
    { id: 'global', name: 'Global', status: 'enabled', default: true,
      includes: ['Captions in 7 languages', 'Any currency for your products', 'International holiday calendar', 'Card payments'] },
    { id: 'bd', name: 'Bangladesh', status: 'coming_soon', includes: ['Bangla captions and interface', 'BDT prices', 'Local wallets', 'Local holidays and research sources'] },
    { id: 'in', name: 'India', status: 'coming_soon', includes: ['Hindi captions', 'INR prices', 'UPI payments', 'Festival calendar'] },
    { id: 'gulf', name: 'Gulf (Arabic)', status: 'coming_soon', includes: ['Arabic captions, right-to-left layout', 'AED / SAR prices', 'Regional holidays'] }
  ];

  /* ---------- workspace + team ---------- */
  const workspace = {
    id: 'ws1', name: 'Fashion Store', initials: 'FS', color: '#C2477A', city: 'Austin', plan: 'Growth',
    about: 'Women’s clothing boutique with an online shop. Summer dresses, tunics and scarves. Orders through the website, Instagram DMs and Facebook Messenger; ships nationwide.',
    audience: 'Women 22–40, office workers and students, who shop on their phones in the evening.',
    hours: 'Mon–Sat 10:00–19:00, Sun 12:00–17:00', website: 'fashionstore.example', phone: '+1 512 555 0142',
    region: { market: 'global', country: 'United States', timezone: 'America/Chicago', tzLabel: 'Central Time (UTC−5)', currency: 'USD', locale: 'en-US',
      numberFormat: '1,234.56', dateFormat: 'Mon 6 Apr', timeFormat: '24-hour', weekStart: 'Monday' },
    modes: { facebook: 'autopilot', instagram: 'approval' }, paused: false,
    tone: 'friendly', languages: ['en', 'es'], defaultLanguage: 'en',
    colors: ['#C2477A', '#F6E7DC', '#2B2A33', '#E8B23A'],
    banned: ['cheapest', 'guaranteed', 'best in town', '100% original'],
    hashtags: ['#FashionStore', '#SummerCollection', '#LinenSeason', '#OOTD'],
    ctas: ['Shop the link in bio', 'DM us to order', 'Free shipping over $75', 'Order on our website']
  };
  const members = [
    { id: 'm1', name: 'Nadia Ross', initials: 'NR', color: '#C2477A', role: 'Owner', email: 'nadia@fashionstore.example', telegram: true, last: 'Now' },
    { id: 'm2', name: 'Ryan Adams', initials: 'RA', color: '#2F7FE0', role: 'Editor', email: 'ryan@fashionstore.example', telegram: false, last: '2 h ago' },
    { id: 'm3', name: 'Tom Hayes', initials: 'TH', color: '#0F9B8E', role: 'Approver', email: 'tom@fashionstore.example', telegram: true, last: 'Yesterday' },
    { id: 'm4', name: 'Sam Atkins', initials: 'SA', color: '#7C5CFA', role: 'Viewer', email: 'sam@fashionstore.example', telegram: false, last: 'Invited', invited: true }
  ];

  /* ---------- connected accounts ---------- */
  const accounts = [
    { platform: 'facebook', name: 'Fashion Store', handle: 'facebook.com/fashionstore.example', type: 'Page', followers: 18420, health: 'ok', tokenDays: 54, lastPost: 'Today 09:00' },
    { platform: 'instagram', name: '@fashionstore.shop', handle: '@fashionstore.shop', type: 'Business account', followers: 9310, health: 'expiring', tokenDays: 5, lastPost: 'Sun 20:00' }
  ];

  /* ---------- products (12; 2 out of stock; price in the workspace currency) ---------- */
  const products = [
    { id: 'p1', name: 'Floral Maxi Dress', cat: 'Dress', price: 89, sizes: 'S–XL', stock: 18, color: '#F28C7A', shape: 'maxi', tags: ['floral', 'coral', 'summer'] },
    { id: 'p2', name: 'Breezy Cotton Tunic', cat: 'Top', price: 54, sizes: 'S–XL', stock: 32, color: '#7CC6A4', shape: 'tunic', tags: ['cotton', 'mint', 'office'] },
    { id: 'p3', name: 'Cotton Printed Scarf', cat: 'Scarf', price: 24, sizes: 'One size', stock: 46, color: '#E8B23A', shape: 'scarf', tags: ['mustard', 'printed'] },
    { id: 'p4', name: 'Block-print Tunic', cat: 'Top', price: 58, sizes: 'M–XL', stock: 0, color: '#4B5FA8', shape: 'tunic', tags: ['indigo', 'block print'] },
    { id: 'p5', name: 'Linen Summer Dress', cat: 'Dress', price: 98, sizes: 'S–L', stock: 9, color: '#D9C3A0', shape: 'dress', tags: ['linen', 'sand'] },
    { id: 'p6', name: 'Embroidered Tunic', cat: 'Top', price: 64, sizes: 'S–XXL', stock: 14, color: '#E9E0D2', shape: 'tunic', tags: ['white', 'embroidery'] },
    { id: 'p7', name: 'Chiffon Wrap Scarf', cat: 'Scarf', price: 28, sizes: 'One size', stock: 27, color: '#B9A3E3', shape: 'scarf', tags: ['lilac', 'chiffon'] },
    { id: 'p8', name: 'Tiered Maxi Dress', cat: 'Dress', price: 92, sizes: 'S–XL', stock: 0, color: '#8EC5E8', shape: 'maxi', tags: ['sky blue', 'tiered'] },
    { id: 'p9', name: 'Poppy Red Tunic', cat: 'Top', price: 59, sizes: 'S–XL', stock: 40, color: '#D64545', shape: 'tunic', tags: ['red', 'cotton', 'weekend'] },
    { id: 'p10', name: 'Georgette Party Top', cat: 'Top', price: 72, sizes: 'S–L', stock: 6, color: '#8C2F4B', shape: 'tunic', tags: ['maroon', 'party'] },
    { id: 'p11', name: 'Tie-dye Summer Scarf', cat: 'Scarf', price: 22, sizes: 'One size', stock: 33, color: '#3FA7A0', shape: 'scarf', tags: ['teal', 'tie-dye'] },
    { id: 'p12', name: 'A-line Midi Dress', cat: 'Dress', price: 79, sizes: 'S–XL', stock: 11, color: '#8A9A5B', shape: 'dress', tags: ['olive', 'midi'] }
  ];

  /* ---------- campaigns ---------- */
  const campaigns = [
    { id: 'summer', name: 'Summer Collection', status: 'active', start: '2026-04-05', end: '2026-04-19', goal: 'Sell the new summer dresses and tunics', platforms: ['facebook', 'instagram'],
      products: ['p1', 'p2', 'p5', 'p8', 'p12'], slots: 10, published: 2, reach: 21400, clicks: 612, cover: 'p1',
      sequence: ['Teaser', 'Launch', 'Showcase', 'Showcase', 'Showcase', 'Reminder', 'Showcase', 'Reminder', 'Last chance', 'Last chance'] },
    { id: 'mothers', name: 'Mother’s Day Gift Edit', status: 'draft', start: '2026-04-12', end: '2026-05-10', goal: 'Dresses and scarves people buy as gifts', platforms: ['facebook', 'instagram'],
      products: ['p7', 'p1', 'p3'], slots: 5, published: 0, reach: 0, clicks: 0, cover: 'p7', sequence: ['Teaser', 'Launch', 'Showcase', 'Reminder', 'Last chance'] },
    { id: 'spring', name: 'Spring Clearance', status: 'finished', start: '2026-03-10', end: '2026-03-20', goal: 'Clear winter and spring stock', platforms: ['facebook', 'instagram'],
      products: ['p10', 'p6', 'p7'], slots: 8, published: 8, reach: 38900, clicks: 1180, cover: 'p10', sequence: ['Teaser', 'Launch', 'Showcase', 'Showcase', 'Reminder', 'Showcase', 'Reminder', 'Last chance'] }
  ];

  /* ---------- posts (content items; one item → versions per platform) ----------
     status: idea · draft · review · approved · scheduled · publishing · published · failed · reconnect
     captions per language code: en (default) and es (second workspace language) */
  const P = (o) => Object.assign({ campaign: null, changes: false, score: null, metrics: null }, o);
  const posts = [
    P({ id: 'c01', title: 'Summer is coming', product: 'p1', platforms: ['instagram'], format: 'reel', status: 'published', at: '2026-04-01T20:00', score: 94, pillar: 'Product',
        en: 'Summer is almost here ☀️ Our Floral Maxi is light, flowy and made for hot days. $89 · S–XL.', es: 'El verano ya llega ☀️ Nuestro Floral Maxi es ligero y fresco, hecho para los días de calor. $89 · S–XL.',
        metrics: { reach: 4820, likes: 412, comments: 38, saves: 64, shares: 21, er: 11.0 } }),
    P({ id: 'c02', title: 'Cotton tunic for office days', product: 'p2', platforms: ['facebook'], format: 'image', status: 'published', at: '2026-04-02T13:00', score: 91, pillar: 'Product',
        en: 'Office-ready and breathable 🌿 Breezy Cotton Tunic, $54. Order on our website.', es: 'Lista para la oficina y fresca 🌿 Breezy Cotton Tunic, $54. Pide en nuestra web.',
        metrics: { reach: 3150, likes: 188, comments: 41, saves: 0, shares: 12, er: 7.6 } }),
    P({ id: 'c03', title: 'Scarf colours of the week', product: 'p3', platforms: ['instagram'], format: 'carousel', status: 'published', at: '2026-04-03T20:00', score: 88, pillar: 'Styling',
        en: 'Five colours, one scarf 🧣 Which one is you? $24 each.', es: 'Cinco colores, un pañuelo 🧣 ¿Cuál eres tú? $24 cada uno.',
        metrics: { reach: 3990, likes: 356, comments: 52, saves: 97, shares: 18, er: 13.1 } }),
    P({ id: 'c04', title: 'Weekend sale reminder', product: 'p12', platforms: ['instagram'], format: 'image', status: 'failed', at: '2026-04-04T18:00', score: 86, pillar: 'Offer',
        en: 'This weekend only: free shipping on the A-line Midi Dress. $79.', es: 'Solo este fin de semana: envío gratis en el A-line Midi Dress. $79.',
        failReason: 'Instagram took too long to process the image. Nothing was posted.' }),
    P({ id: 'c05', title: 'Summer Collection teaser', product: 'p5', platforms: ['facebook', 'instagram'], format: 'image', status: 'published', at: '2026-04-05T20:00', score: 96, pillar: 'Campaign', campaign: 'summer', step: 'Teaser',
        en: 'Something light is coming tomorrow… 👀 #SummerCollection', es: 'Mañana llega algo ligero… 👀 #SummerCollection',
        metrics: { reach: 6210, likes: 540, comments: 77, saves: 45, shares: 39, er: 11.6 } }),
    P({ id: 'c06', title: 'Good morning!', product: 'p6', platforms: ['facebook'], format: 'text', status: 'published', at: '2026-04-06T09:00', score: 92, pillar: 'Community',
        en: 'Good morning ☀️ What are you wearing to work today?', es: 'Buenos días ☀️ ¿Qué te pones hoy para ir al trabajo?',
        metrics: { reach: 980, likes: 64, comments: 23, saves: 0, shares: 2, er: 9.0 } }),
    P({ id: 'c07', title: 'Summer Collection is live', product: 'p1', platforms: ['facebook', 'instagram'], format: 'reel', status: 'publishing', at: '2026-04-06T10:00', score: 95, pillar: 'Campaign', campaign: 'summer', step: 'Launch',
        en: 'It’s here! The Summer Collection 🌸 Light fabrics, fresh colours. Floral Maxi $89. Shop now on our website.', es: '¡Ya llegó la Summer Collection! 🌸 Telas ligeras, colores frescos. Floral Maxi $89. Compra ya en nuestra web.' }),
    P({ id: 'c08', title: 'New cotton tunic just landed', product: 'p2', platforms: ['instagram'], format: 'carousel', status: 'review', at: '2026-04-06T20:00', score: 92, pillar: 'Product', campaign: 'summer', step: 'Showcase',
        en: 'New cotton tunic just landed 🌿 Breathable and easy for warm days. $54 · Sizes S–XL. Tap the link in bio!', es: 'Nueva túnica de algodón 🌿 Fresca y cómoda para los días de calor. $54 · Tallas S–XL. ¡Toca el enlace de la bio!',
        enB: 'Meet your new office favourite 🌿 Breezy Cotton Tunic in mint, $54. S–XL.' }),
    P({ id: 'c09', title: '3 ways to style a cotton scarf', product: 'p3', platforms: ['instagram'], format: 'reel', status: 'review', at: '2026-04-07T20:30', score: 89, pillar: 'Styling',
        en: '3 ways to wear one scarf 🧣 Office, café, evening out. Cotton Printed Scarf $24.', es: '3 formas de llevar un pañuelo 🧣 Oficina, café, noche. Cotton Printed Scarf $24.', video: true }),
    P({ id: 'c10', title: 'Fast, free shipping', product: null, platforms: ['facebook'], format: 'text', status: 'scheduled', at: '2026-04-07T13:00', score: 97, pillar: 'Trust',
        en: 'Order before 2 pm and it ships today 🚚 Free shipping on orders over $75.', es: 'Pide antes de las 2 pm y sale hoy 🚚 Envío gratis en pedidos de más de $75.' }),
    P({ id: 'c11', title: 'Linen dress, three colours', product: 'p5', platforms: ['facebook', 'instagram'], format: 'carousel', status: 'review', at: '2026-04-08T20:00', score: 78, pillar: 'Product', campaign: 'summer', step: 'Showcase', changes: true,
        en: 'Our Linen Summer Dress now in sand, sage and white. $96. The best dress in town!', es: 'Nuestro Linen Summer Dress ahora en arena, salvia y blanco. $96.',
        issues: ['Price says $96 but the product price is $98', 'Uses a banned phrase: "best in town"'] }),
    P({ id: 'c12', title: 'Behind the scenes: packing orders', product: null, platforms: ['instagram'], format: 'story', status: 'approved', at: '2026-04-08T12:00', score: 90, pillar: 'Community',
        en: 'Packing today’s orders with love 📦', es: 'Preparando los pedidos de hoy con cariño 📦' }),
    P({ id: 'c13', title: 'Customer favourite: Floral Maxi', product: 'p1', platforms: ['facebook', 'instagram'], format: 'image', status: 'scheduled', at: '2026-04-09T19:00', score: 93, pillar: 'Social proof', campaign: 'summer', step: 'Showcase',
        en: 'Our most-loved dress this month 💗 Floral Maxi, $89. Only a few left in M.', es: 'El vestido más querido del mes 💗 Floral Maxi, $89. Quedan pocos en talla M.' }),
    P({ id: 'c14', title: 'Friday style tips', product: 'p7', platforms: ['facebook'], format: 'image', status: 'draft', at: '2026-04-10T15:00', score: 84, pillar: 'Styling',
        en: 'Friday tip: a chiffon wrap scarf lifts a plain top in seconds ✨ $28.', es: 'Consejo del viernes: un pañuelo de gasa transforma una blusa sencilla ✨ $28.' }),
    P({ id: 'c15', title: 'Weekend lookbook', product: 'p12', platforms: ['instagram'], format: 'carousel', status: 'reconnect', at: '2026-04-11T20:00', score: 91, pillar: 'Campaign', campaign: 'summer', step: 'Reminder',
        en: 'Weekend lookbook 📸 Five summer looks under $100.', es: 'Lookbook de fin de semana 📸 Cinco looks de verano por menos de $100.',
        failReason: 'Instagram access ends on Sat 11 Apr 10:00. Reconnect Instagram so this post can go out.' }),
    P({ id: 'c16', title: 'Mother’s Day gift guide: first look', product: 'p7', platforms: ['facebook', 'instagram'], format: 'image', status: 'idea', at: '2026-04-12T11:00', pillar: 'Seasonal', campaign: 'mothers', step: 'Teaser',
        en: 'Mother’s Day is four weeks away 💐 Our gift guide starts here.', es: 'Faltan cuatro semanas para el Día de la Madre 💐 Aquí empieza nuestra guía de regalos.' }),
    P({ id: 'c17', title: 'Tie-dye scarf giveaway', product: 'p11', platforms: ['instagram'], format: 'image', status: 'draft', at: '2026-04-12T19:00', score: 81, pillar: 'Community',
        en: 'Giveaway! Tag a friend who needs a summer scarf 🌊', es: '¡Sorteo! Etiqueta a una amiga que necesite un pañuelo de verano 🌊' }),
    P({ id: 'c18', title: 'Poppy tunic look of the day', product: 'p9', platforms: ['instagram'], format: 'reel', status: 'scheduled', at: '2026-04-13T20:00', score: 92, pillar: 'Styling', campaign: 'summer', step: 'Showcase',
        en: 'Poppy Red Tunic, bright and breezy, $59 🌺 Ready for the weekend?', es: 'Poppy Red Tunic, alegre y fresca, $59 🌺 ¿Lista para el fin de semana?' }),
    P({ id: 'c19', title: 'Hello, spring', product: null, platforms: ['facebook', 'instagram'], format: 'image', status: 'approved', at: '2026-04-14T09:00', score: 98, pillar: 'Community',
        en: 'Hello, spring 🌸 Thank you for shopping small with Fashion Store.', es: 'Hola, primavera 🌸 Gracias por comprar en tiendas pequeñas como Fashion Store.' }),
    P({ id: 'c20', title: 'The white linen edit', product: 'p6', platforms: ['instagram'], format: 'carousel', status: 'draft', at: '2026-04-14T20:00', score: 87, pillar: 'Styling',
        en: 'The white edit 🤍 Embroidered Tunic, $64.', es: 'La edición en blanco 🤍 Embroidered Tunic, $64.' }),
    P({ id: 'c21', title: 'Summer reminder', product: 'p8', platforms: ['facebook', 'instagram'], format: 'image', status: 'idea', at: '2026-04-15T20:00', pillar: 'Campaign', campaign: 'summer', step: 'Reminder',
        en: 'Still deciding? The Summer Collection is here till Sunday.', es: '¿Todavía lo piensas? La Summer Collection sigue hasta el domingo.', note: 'Tiered Maxi is out of stock. The AI will swap in the A-line Midi.' }),
    P({ id: 'c22', title: 'Office-to-evening top', product: 'p10', platforms: ['facebook'], format: 'image', status: 'idea', at: '2026-04-16T13:00', pillar: 'Styling',
        en: 'From office to dinner with one top ✨', es: 'De la oficina a la cena con una sola blusa ✨' }),
    P({ id: 'c23', title: 'Last chance: summer prices', product: 'p5', platforms: ['facebook', 'instagram'], format: 'carousel', status: 'idea', at: '2026-04-18T20:00', pillar: 'Campaign', campaign: 'summer', step: 'Last chance',
        en: 'Last 2 days of Summer Collection prices ⏳', es: 'Últimos 2 días con precios de la Summer Collection ⏳' }),
    P({ id: 'c24', title: 'Final call', product: 'p1', platforms: ['instagram'], format: 'story', status: 'idea', at: '2026-04-19T21:00', pillar: 'Campaign', campaign: 'summer', step: 'Last chance',
        en: 'Tonight is the last night ⏰', es: 'Esta noche es la última ⏰' }),
    P({ id: 'c25', title: 'Thank-you post', product: null, platforms: ['facebook'], format: 'text', status: 'idea', at: '2026-04-19T12:00', pillar: 'Community',
        en: 'Thank you for 18,000 followers 💗', es: 'Gracias por 18.000 seguidores 💗' })
  ];

  /* ---------- quality checks for the post being edited ---------- */
  const qualityChecks = {
    c08: [
      { k: 'Price matches the product ($54)', s: 'pass' }, { k: 'Product photo is unchanged', s: 'pass' },
      { k: 'Image ratio fits Instagram (4:5)', s: 'pass' }, { k: 'Caption length 118 / 2,200', s: 'pass' },
      { k: 'No banned words', s: 'pass' }, { k: 'Tone: friendly', s: 'pass' }, { k: 'Hashtags: 4 (5 advised)', s: 'warn' }],
    c11: [
      { k: 'Price matches the product ($98)', s: 'fail', note: 'Caption says $96' }, { k: 'Product photo is unchanged', s: 'pass' },
      { k: 'Image ratio fits every platform', s: 'pass' }, { k: 'Caption length 90 / 2,200', s: 'pass' },
      { k: 'No banned words', s: 'fail', note: '"best in town"' }, { k: 'Tone: friendly', s: 'warn', note: 'Sounds pushy' }]
  };

  /* ---------- publishing jobs ---------- */
  const STEPS = ['Check account', 'Prepare', 'Upload', 'Processing', 'Publish', 'Confirm'];
  const jobs = [
    { post: 'c07', platform: 'instagram', state: 'publishing', step: 3, started: '10:00', note: 'Instagram is processing the reel (about 1 min)' },
    { post: 'c07', platform: 'facebook', state: 'publishing', step: 4, started: '10:00', note: 'Publishing to the Page' },
    { post: 'c04', platform: 'instagram', state: 'failed', step: 3, attempts: [
        { n: 1, at: 'Sat 18:00', res: 'Processing timed out after 5 min' }, { n: 2, at: 'Sat 18:10', res: 'Processing timed out after 5 min' }, { n: 3, at: 'Sat 18:40', res: 'Stopped. We will not retry by ourselves.' }] },
    { post: 'c15', platform: 'instagram', state: 'reconnect', step: 0, attempts: [] },
    { post: 'c06', platform: 'facebook', state: 'published', step: 6, link: 'facebook.com/fashionstore.example/posts/1042', first: '980 reach · 64 reactions' },
    { post: 'c05', platform: 'instagram', state: 'published', step: 6, link: 'instagram.com/p/Cx7Fs3B', first: '3,880 reach · 402 likes' },
    { post: 'c05', platform: 'facebook', state: 'published', step: 6, link: 'facebook.com/fashionstore.example/posts/1039', first: '2,330 reach · 138 reactions' }
  ];

  /* ---------- research (sources follow the workspace region) ---------- */
  const research = {
    week: 15, updated: '2 h ago', region: 'United States',
    top: { label: 'verified', title: 'Mother’s Day is in 5 weeks. Searches for “Mother’s Day dress” and “gift for mom” are up 2.6× in your region.',
      ideas: ['Gift guide carousel', 'Mom-and-me styling reels', 'Countdown stories'], source: 'Google Trends (your region), last 7 days' },
    findings: [
      { id: 'r1', label: 'verified', tab: 'Seasonal', title: 'Mother’s Day (10 May) drives gift searches', detail: 'Searches for “Mother’s Day dress” and “gift for mom” rose 2.6× in the last 7 days.', source: 'Google Trends · trends.example/mothers-day', conf: 'High' },
      { id: 'r2', label: 'estimated', tab: 'Trends', title: 'Linen and cotton are the fabrics people ask about', detail: 'About 1 in 5 comments on similar shop pages ask “is it cotton?” or “is it linen?”.', source: 'Sample of 400 public comments on 12 shop pages', conf: 'Medium' },
      { id: 'r3', label: 'ai', tab: 'Trends', title: 'Short "3 ways to style" reels fit your products', detail: 'Styling reels with one product shown three ways suit scarves and wraps.', source: 'AI suggestion from your best posts', conf: 'Try it' },
      { id: 'r4', label: 'verified', tab: 'Audience', title: 'Your audience is most active 20:00–22:00', detail: 'From your own Instagram and Facebook insights (last 8 weeks).', source: 'Your account insights', conf: 'High' },
      { id: 'r5', label: 'estimated', tab: 'Competitors', title: 'Competitors post 5–7 times a week, mostly reels', detail: 'Three similar boutiques posted 18 reels and 9 carousels last week.', source: 'Public profiles of 3 competitors', conf: 'Medium' },
      { id: 'r6', label: 'ai', tab: 'Trends', title: 'Show the price in the first line', detail: 'Captions that show the price early get fewer “price?” comments.', source: 'AI suggestion from 22 of your posts', conf: 'Try it' },
      { id: 'r7', label: 'verified', tab: 'Seasonal', title: 'Earth Day is 22 April', detail: 'Natural fabrics (linen, cotton) fit the theme. Avoid green claims you can’t prove.', source: 'International holiday calendar', conf: 'High' },
      { id: 'r8', label: 'estimated', tab: 'Audience', title: 'Most orders ship to your own state', detail: 'Based on the shipping addresses of the last 30 days.', source: 'Your shop orders (last 30 days, counted)', conf: 'Medium' }
    ],
    competitors: [
      { name: 'Linen & Co', handle: '@linenandco.example', perWeek: 7, formats: 'Reels 60% · Carousels 30%', themes: 'Office wear, new arrivals', followers: '42K', er: '3.1%' },
      { name: 'Bloom Boutique', handle: '@bloomboutique.example', perWeek: 5, formats: 'Carousels 50% · Reels 40%', themes: 'Gifts, discounts', followers: '27K', er: '2.4%' },
      { name: 'Tunic Studio', handle: '@tunicstudio.example', perWeek: 6, formats: 'Images 50% · Reels 35%', themes: 'Tops, customer photos', followers: '15K', er: '4.0%' }
    ],
    events: [
      { name: 'Earth Day', date: '2026-04-22', when: 'in 16 days', idea: 'Natural-fabric edit: linen and cotton', color: 'teal' },
      { name: 'Mother’s Day', date: '2026-05-10', when: 'in 5 weeks', idea: 'Mother’s Day Gift Edit (draft campaign)', color: 'danger', campaign: 'mothers' }
    ],
    mix: [{ k: 'Product', v: 35 }, { k: 'Styling', v: 25 }, { k: 'Campaign', v: 20 }, { k: 'Community', v: 12 }, { k: 'Trust', v: 8 }]
  };

  /* ---------- analytics ---------- */
  const weeks = ['9 Feb', '16 Feb', '23 Feb', '2 Mar', '9 Mar', '16 Mar', '23 Mar', '30 Mar'];
  const analytics = {
    kpis: [
      { k: 'Reach', v: '48.2K', d: '+18%', up: true, spark: [28, 31, 30, 34, 39, 37, 42, 48] },
      { k: 'Engagement rate', v: '4.6%', d: '+0.8 pt', up: true, spark: [3.6, 3.7, 3.9, 3.8, 4.1, 4.2, 4.4, 4.6] },
      { k: 'Link clicks', v: '1,240', d: '+9%', up: true, spark: [800, 860, 910, 940, 1010, 1100, 1180, 1240] },
      { k: 'Followers gained', v: '+312', d: '+24%', up: true, spark: [180, 210, 190, 240, 260, 250, 290, 312] },
      { k: 'Posts published', v: '22', d: '−2', up: false, spark: [24, 23, 25, 24, 22, 23, 24, 22] }
    ],
    weeks,
    reach: { facebook: [7.1, 7.6, 7.4, 8.0, 8.9, 8.5, 9.4, 10.2], instagram: [6.2, 6.8, 7.0, 7.9, 9.3, 9.1, 10.6, 12.4] },
    markers: [{ i: 4, label: 'Spring Clearance' }, { i: 7, label: 'Summer teaser' }],
    byFormat: [{ k: 'Reels', v: 2.1 }, { k: 'Carousels', v: 1.4 }, { k: 'Images', v: 0.9 }, { k: 'Stories', v: 0.7 }, { k: 'Text', v: 0.5 }],
    byPillar: [{ k: 'Styling', v: 1.8 }, { k: 'Product', v: 1.2 }, { k: 'Campaign', v: 1.1 }, { k: 'Community', v: 0.9 }, { k: 'Trust', v: 0.6 }],
    insights: [
      { label: 'verified', title: 'Styling reels get 2.1× your average reach', evidence: '6 styling reels in 8 weeks · average 4,610 reach vs 2,190', change: 'Added 2 styling reels to next week' },
      { label: 'verified', title: 'Posts at 20:00 beat posts at 13:00', evidence: '13:00 posts reach 40% fewer people (18 posts compared)', change: 'Moved 3 posts from 13:00 to 20:00' },
      { label: 'estimated', title: 'Showing the price early cuts "price?" comments', evidence: 'About 60% fewer price questions on 9 posts with price in line 1', change: 'Captions now start with the price' },
      { label: 'ai', title: 'Try a weekly "customer favourite" post', evidence: 'Social-proof posts did well for similar shops', change: 'Suggested for Thursdays' }
    ]
  };
  // best-time grid 7×24 (Mon..Sun) per platform, 0–100
  function grid(seed, peakShift) {
    const g = [];
    for (let d = 0; d < 7; d++) {
      const row = [];
      for (let h = 0; h < 24; h++) {
        let v = 4;
        if (h >= 8 && h <= 23) v += 10;
        v += 30 * Math.exp(-Math.pow(h - 13, 2) / 3);
        v += 62 * Math.exp(-Math.pow(h - (20.5 + peakShift), 2) / 4);
        if (d === 6) v *= h > 11 ? 1.05 : 0.7; // Sunday: late start
        if (d >= 5) v *= 1.08;
        v += ((d * 31 + h * 17 + seed) % 9) - 4;
        row.push(Math.max(2, Math.min(100, Math.round(v))));
      }
      g.push(row);
    }
    return g;
  }
  analytics.bestTime = { instagram: grid(3, 0.3), facebook: grid(7, -0.6) };

  /* ---------- telegram (linked to post ids; buttons change post state) ---------- */
  const telegram = [
    { t: 'sys', text: 'Monday, 6 April' },
    { t: 'bot', at: '08:00', text: '☀️ Good morning, Nadia! Today: 1 post publishing at 10:00, 2 waiting for you, 1 scheduled for tonight.' },
    { t: 'bot', at: '09:01', text: '✅ Published on Facebook: “Good morning!”.', link: 'c06' },
    { t: 'preview', at: '09:30', post: 'c08', text: 'New post for Instagram · today 20:00 · Quality 92/100', buttons: ['✅ Approve', '✏️ Edit', '❌ Reject', '🖼 New image', '🕒 Change time'] },
    { t: 'me', at: '09:34', text: 'make the caption shorter and add the price' },
    { t: 'bot', at: '09:34', text: '✏️ Here is a shorter version:\n“New cotton tunic 🌿 $54 · S–XL. Breathable and easy for warm days. Tap the link in bio!”', buttons: ['✅ Approve', '↩️ Undo', '✏️ Edit again'], post: 'c08' },
    { t: 'preview', at: '09:40', post: 'c09', text: 'New reel for Instagram · Tue 20:30 · Quality 89/100', buttons: ['✅ Approve', '✏️ Edit', '❌ Reject', '🎬 New video', '🕒 Change time'] },
    { t: 'bot', at: '09:55', text: '⚠️ Your Instagram connection ends in 5 days (Sat 11 Apr). Reconnect so Saturday’s lookbook can go out.', buttons: ['🔗 Reconnect now', '⏰ Remind me tomorrow'] }
  ];
  const weeklyReport = { title: 'Your week (30 Mar – 5 Apr)', lines: ['📣 22 posts published, 1 failed (fixed)', '👀 48.2K people reached (+18%)', '💬 Best post: “Scarf colours of the week” (13.1% engagement)', '💡 Learned: styling reels get 2.1× reach, so next week has 2 more', '⏭️ Next week: Summer Collection showcase + Mother’s Day gift guide teaser'] };

  /* ---------- automation rules ---------- */
  const automation = {
    paused: false,
    formats: { text: true, image: true, carousel: true, reel: false, story: true },
    minScore: 90, alwaysAsk: ['Price or discount claims', 'New products', 'Giveaways', 'Holidays, religion or politics'],
    maxPerDay: 3, quiet: ['23:00', '08:00'], report: 'Daily at 21:00 on Telegram',
    projected: { auto: 5, ask: 5, total: 10 }
  };

  /* ---------- video project ---------- */
  const video = {
    post: 'c09', title: '3 ways to style a cotton scarf', length: 15, ratio: '9:16', template: 'Lookbook',
    templates: [{ k: 'Showcase', d: 'One product, close-ups' }, { k: 'Lookbook', d: 'Looks one after another' }, { k: 'Slideshow', d: 'Photos with captions' }, { k: 'Tips', d: 'Numbered tips' }],
    scenes: [
      { n: 1, from: 0, to: 3, product: 'p3', text: '1 scarf, 3 ways 🧣', tr: 'Zoom in' },
      { n: 2, from: 3, to: 7, product: 'p3', text: 'Office: loose drape', tr: 'Slide' },
      { n: 3, from: 7, to: 11, product: 'p2', text: 'Café: knotted at the neck', tr: 'Slide' },
      { n: 4, from: 11, to: 15, product: 'p3', text: 'Evening: head wrap · $24', tr: 'Fade' }
    ],
    music: [
      { k: 'Morning Commute', mood: 'Upbeat', len: '0:30', on: true }, { k: 'Rainy Day Lofi', mood: 'Calm', len: '0:45' },
      { k: 'Market Bounce', mood: 'Playful', len: '0:30' }, { k: 'Golden Hour', mood: 'Warm', len: '0:40' }],
    render: { state: 'done', steps: ['Prepare scenes', 'Add text', 'Add music', 'Render 1080×1920', 'Check quality'] }
  };

  /* ---------- agency clients (each workspace has its own region) ---------- */
  const clients = [
    { id: 'ws1', name: 'Fashion Store', initials: 'FS', color: '#C2477A', waiting: 3, failed: 1, health: 'warn', next: 'Today 20:00', usage: 62, current: true, region: 'United States · USD' },
    { id: 'ws2', name: 'Spice Route Restaurant', initials: 'SR', color: '#E36B00', waiting: 5, failed: 0, health: 'ok', next: 'Today 12:30', usage: 48, region: 'United Kingdom · GBP' },
    { id: 'ws3', name: 'Glow Salon', initials: 'GS', color: '#7C5CFA', waiting: 0, failed: 0, health: 'ok', next: 'Tue 11:00', usage: 35, region: 'Canada · CAD' },
    { id: 'ws4', name: 'FitZone Gym', initials: 'FZ', color: '#0F9B8E', waiting: 1, failed: 2, health: 'danger', next: 'Paused', usage: 81, region: 'Australia · AUD' }
  ];

  /* ---------- billing (ContentBee's own prices; mock until the billing decision) ---------- */
  const billing = { currency: 'USD', locale: 'en-US', method: { kind: 'card', label: 'Visa ending 4242', exp: '08/28' }, provider: 'Card payments (provider to choose)',
    taxNote: 'Sales tax or VAT is added where it applies (mock).', localNote: 'Local currencies and payment methods come with market packs.' };
  const plans = [
    { id: 'starter', name: 'Starter', month: 19, year: 190, for: 'One shop getting started', posts: 30, images: 30, video: 4, workspaces: 1, seats: 2, features: [platforms.filter((x) => x.status === 'enabled').map((x) => x.name).join(' + '), 'Captions in 7 languages', 'Telegram approvals', 'Weekly research'] },
    { id: 'growth', name: 'Growth', month: 49, year: 490, for: 'Shops posting every day', posts: 90, images: 90, video: 15, workspaces: 1, seats: 5, popular: true, features: ['Everything in Starter', 'Autopilot with rules', 'Campaigns', 'Best-time scheduling', 'Weekly learning report'] },
    { id: 'agency', name: 'Agency', month: 129, year: 1290, for: 'Agencies and multi-brand owners', posts: 300, images: 300, video: 50, workspaces: 5, seats: 15, features: ['Everything in Growth', '5 client workspaces', 'All-clients overview', 'Client approval links'] }
  ];
  const usage = [{ k: 'Posts', used: 56, of: 90 }, { k: 'AI images', used: 41, of: 90 }, { k: 'Video credits', used: 11, of: 15 }, { k: 'Team seats', used: 4, of: 5 }];
  const invoices = [
    { id: 'INV-2026-0406', date: '6 Apr 2026', amount: 49, status: 'Paid' }, { id: 'INV-2026-0306', date: '6 Mar 2026', amount: 49, status: 'Paid' },
    { id: 'INV-2026-0206', date: '6 Feb 2026', amount: 49, status: 'Paid' }, { id: 'INV-2026-0106', date: '6 Jan 2026', amount: 49, status: 'Paid' },
    { id: 'INV-2025-1206', date: '6 Dec 2025', amount: 19, status: 'Paid' }, { id: 'INV-2025-1106', date: '6 Nov 2025', amount: 19, status: 'Paid' }];

  /* ---------- notifications + audit ---------- */
  const notifications = [
    { ic: 'clock', tone: 'brand', text: '2 posts are waiting for your approval', at: '9:40' },
    { ic: 'send', tone: 'info', text: '“Summer Collection is live” is publishing now', at: '10:00' },
    { ic: 'alert-triangle', tone: 'warn', text: 'Instagram connection ends in 5 days', at: '9:55' },
    { ic: 'x-circle', tone: 'danger', text: '“Weekend sale reminder” failed on Instagram', at: 'Sat' },
    { ic: 'check-circle-2', tone: 'ok', text: '“Good morning!” published on Facebook', at: '9:01' }
  ];
  const audit = [
    { at: 'Mon 09:34', who: 'Nadia Ross', where: 'Telegram', what: 'Asked for a shorter caption on “New cotton tunic just landed”' },
    { at: 'Mon 09:30', who: 'ContentBee AI', where: 'AI', what: 'Sent “New cotton tunic just landed” for approval (quality 92)' },
    { at: 'Mon 09:01', who: 'ContentBee AI', where: 'Autopilot', what: 'Published “Good morning!” on Facebook' },
    { at: 'Sun 21:12', who: 'Ryan Adams', where: 'Web', what: 'Edited the caption of “Linen dress, three colours”' },
    { at: 'Sun 20:00', who: 'ContentBee AI', where: 'AI', what: 'Published “Summer Collection teaser” on Facebook and Instagram' },
    { at: 'Sat 18:40', who: 'ContentBee AI', where: 'AI', what: 'Stopped retrying “Weekend sale reminder” after 3 attempts' },
    { at: 'Sat 11:20', who: 'Tom Hayes', where: 'Telegram', what: 'Approved “Behind the scenes: packing orders”' }
  ];

  /* ---------- onboarding draft ---------- */
  const onboarding = {
    steps: ['Business', 'Brand', 'Products', 'Accounts', 'Telegram', 'Mode', 'First plan'],
    tones: [
      { k: 'Friendly', en: 'New cotton tunic just landed 🌿 Soft, breathable and only $54!', es: 'Nueva túnica de algodón 🌿 Suave, fresca y solo $54.' },
      { k: 'Elegant', en: 'Introducing the Breezy Cotton Tunic. Quiet colour, fine cotton. $54.', es: 'Presentamos la Breezy Cotton Tunic. Color sereno, algodón fino. $54.' },
      { k: 'Playful', en: 'Hot outside? Your new tunic is very chill 😎 $54.', es: '¿Hace calor? Tu nueva túnica es muy fresca 😎 $54.' },
      { k: 'Professional', en: 'Breezy Cotton Tunic. 100% cotton, sizes S–XL. $54. Ships nationwide.', es: 'Breezy Cotton Tunic. 100% algodón, tallas S–XL. $54. Envíos a todo el país.' }],
    pages: [{ name: 'Fashion Store', type: 'Facebook Page', followers: '18.4K', ig: '@fashionstore.shop' }, { name: 'Fashion Store Outlet', type: 'Facebook Page', followers: '1.2K', ig: null }],
    code: 'BEE-4821',
    /* "What do you sell?" → example data per business type, so onboarding shows matching products, pictures and captions.
       'fashion' uses the real demo workspace; the others are examples only (names, prices and texts are mock). */
    // "Who buys from you?" shared choices (business types add their own buyer types)
    who: ['Women', 'Men', 'Everyone'],
    ages: ['Under 18', '18–24', '25–34', '35–44', '45–54', '55+'],
    starters: [
      { id: 'fashion', label: 'Clothing & fashion',
        special: ['Online shop', 'Latest trends', 'Affordable prices', 'Good quality fabric', 'Free delivery', 'Easy returns', 'Local brand', 'Handmade'],
        buyers: ['Students', 'Office workers', 'Young mothers', 'Gift buyers', 'Online shoppers', 'Tourists'],
        pick: { special: [0, 1, 4], who: 'Women', ages: [1, 2], buyers: [0, 1] }, products: ['p1', 'p2', 'p3'], sample: 'p2' },
      { id: 'food', label: 'Food & restaurant',
        special: ['Fresh every day', 'Home delivery', 'Takeaway', 'Dine-in', 'Family friendly', 'Vegetarian options', 'Late-night orders', 'Good value'],
        buyers: ['Office workers', 'Families', 'Students', 'Couples', 'Tourists', 'Party orders'],
        pick: { special: [0, 1, 2, 3], who: 'Everyone', ages: [1, 2, 3], buyers: [0, 1, 2] }, name: 'Spice Route Kitchen', colors: ['#C8553D', '#F6E7D7', '#2B2A33', '#F2A541'], sample: 'f1',
        about: 'Neighbourhood kitchen with dine-in, takeaway and delivery. Smash burgers, wood-fired pizza and good coffee.', audience: 'Office workers at lunch, families at the weekend, students ordering late.',
        hook: ['Juicy, freshly made and ready in 10 minutes', 'Jugosa, recién hecha y lista en 10 minutos'], facts: ['Fresh beef, brioche bun, house sauce', 'Carne fresca, pan brioche, salsa de la casa'], emoji: '🍔',
        posts: ['New on the menu', 'Lunch deal', 'Behind the kitchen', 'Weekend special', 'Customer favourite', 'Order online', 'Happy hour'],
        products: [
          { id: 'f1', name: 'Smash Burger', cat: 'Mains', price: 14, detail: 'Serves 1 · on the menu daily', color: '#8B4A2B', shape: 'burger', tags: ['beef', 'bestseller'] },
          { id: 'f2', name: 'Iced Caramel Latte', cat: 'Drinks', price: 6, detail: 'Regular or large', color: '#B07A4F', shape: 'coffee', tags: ['coffee', 'iced'] },
          { id: 'f3', name: 'Margherita Pizza', cat: 'Pizza', price: 16, detail: '12 inch · vegetarian', color: '#E2553C', shape: 'pizza', tags: ['vegetarian', 'wood-fired'] }] },
      { id: 'beauty', label: 'Beauty & salon',
        special: ['Skilled stylists', 'Own skincare range', 'Online booking', 'Natural products', 'Affordable prices', 'Bridal packages', 'Men’s grooming', 'Home service'],
        buyers: ['Working women', 'Brides', 'Students', 'Regular clients', 'Teens', 'Gift buyers'],
        pick: { special: [0, 1, 2], who: 'Women', ages: [1, 2, 3], buyers: [0, 1] }, name: 'Glow Salon', colors: ['#B5487A', '#F8E6EE', '#2B2A33', '#D9A441'], sample: 'b2',
        about: 'Hair and skin studio with its own small range of skincare and makeup. Booking online or by DM.', audience: 'Women 20–45 who want easy self-care, booking on their phones.',
        hook: ['Brighter skin in two weeks', 'Piel más luminosa en dos semanas'], facts: ['Vitamin C 15%, 30 ml, for every skin type', 'Vitamina C 15 %, 30 ml, para todo tipo de piel'], emoji: '✨',
        posts: ['Product spotlight', 'Before and after', 'Skincare tip', 'Book a slot', 'Customer review', 'New arrival', 'Weekend glow'],
        products: [
          { id: 'b1', name: 'Rose Lip Tint', cat: 'Makeup', price: 18, detail: '4 shades · 42 in stock', color: '#C2477A', shape: 'lipstick', tags: ['rose', 'long-lasting'] },
          { id: 'b2', name: 'Vitamin C Serum', cat: 'Skincare', price: 32, detail: '30 ml · 25 in stock', color: '#E8A33A', shape: 'serum', tags: ['vitamin C', 'brightening'] },
          { id: 'b3', name: 'Hydrating Night Cream', cat: 'Skincare', price: 28, detail: '50 ml · 31 in stock', color: '#8FA9D6', shape: 'jar', tags: ['hydrating', 'night'] }] },
      { id: 'fitness', label: 'Fitness & gym',
        special: ['Group classes', 'Personal training', 'Open early and late', 'Supplements shop', 'Women-only hours', 'Beginner friendly', 'Modern equipment', 'Affordable plans'],
        buyers: ['Office workers', 'Students', 'Beginners', 'Athletes', 'Older adults', 'Couples'],
        pick: { special: [0, 1, 2], who: 'Everyone', ages: [1, 2, 3], buyers: [0, 1, 2] }, name: 'FitZone Gym', colors: ['#0F9B8E', '#E3F4F1', '#1F2A30', '#F5A300'], sample: 'g2',
        about: 'Local gym with classes, personal training and a small shop for gear and supplements.', audience: 'Busy adults 22–45 who train before or after work.',
        hook: ['Leak-proof and easy to clean', 'Antigoteo y fácil de limpiar'], facts: ['700 ml, mixing ball, dishwasher safe', '700 ml, bola mezcladora, apto para lavavajillas'], emoji: '💪',
        posts: ['Gear of the week', 'Class schedule', 'Form tip', 'Member story', 'New in the shop', 'Weekend challenge', 'Recovery day'],
        products: [
          { id: 'g1', name: 'Adjustable Dumbbells', cat: 'Equipment', price: 89, detail: '2–20 kg pair · 8 in stock', color: '#3C4D5C', shape: 'dumbbell', tags: ['strength', 'home gym'] },
          { id: 'g2', name: 'Protein Shaker', cat: 'Accessories', price: 15, detail: '700 ml · 60 in stock', color: '#0F9B8E', shape: 'shaker', tags: ['teal', 'leak-proof'] },
          { id: 'g3', name: 'Grip Yoga Mat', cat: 'Accessories', price: 35, detail: '6 mm · 22 in stock', color: '#7C5CFA', shape: 'mat', tags: ['yoga', 'non-slip'] }] },
      { id: 'electronics', label: 'Electronics',
        special: ['Genuine products', 'Same-day pickup', '1-year warranty', 'Best prices', 'Repairs', 'Pay in instalments', 'Expert advice', 'Free delivery'],
        buyers: ['Students', 'Young professionals', 'Gamers', 'Parents', 'Small businesses', 'Gift buyers'],
        pick: { special: [0, 1, 2], who: 'Everyone', ages: [1, 2], buyers: [0, 1] }, name: 'Volt Gadgets', colors: ['#2F7FE0', '#E6EEF9', '#1A1F29', '#F5A300'], sample: 'e1',
        about: 'Gadget shop for headphones, wearables and phones, with same-day pickup and a 1-year warranty.', audience: 'Students and young professionals who compare before they buy.',
        hook: ['40 hours of battery and noise cancelling', '40 horas de batería y cancelación de ruido'], facts: ['Bluetooth 5.3, 40 h battery, 1-year warranty', 'Bluetooth 5.3, 40 h de batería, 1 año de garantía'], emoji: '🎧',
        posts: ['Deal of the day', 'Unboxing', 'How to choose', 'Customer setup', 'New arrival', 'Tech tip', 'Weekend deal'],
        products: [
          { id: 'e1', name: 'Wireless Headphones', cat: 'Audio', price: 79, detail: '3 colours · 35 in stock', color: '#2B2A33', shape: 'headphones', tags: ['noise cancelling', 'bluetooth'] },
          { id: 'e2', name: 'Fit Smartwatch', cat: 'Wearables', price: 129, detail: '41 mm · 12 in stock', color: '#2F7FE0', shape: 'watch', tags: ['fitness', 'GPS'] },
          { id: 'e3', name: 'Nova Phone 5', cat: 'Phones', price: 399, detail: '128 GB · 9 in stock', color: '#5A6270', shape: 'phone', tags: ['5G', 'dual camera'] }] },
      { id: 'other', label: 'Something else',
        special: ['Handmade', 'Unique gifts', 'Eco-friendly', 'Gift wrapping', 'Local pickup', 'Free delivery', 'Small batches', 'Custom orders'],
        buyers: ['Gift buyers', 'Home lovers', 'Plant lovers', 'Couples', 'Office workers', 'Company gifts'],
        pick: { special: [0, 1, 4], who: 'Everyone', ages: [2, 3, 4], buyers: [0, 1] }, name: 'Hearth & Home', colors: ['#5E8C4A', '#F1EDE3', '#2B2A33', '#E8B23A'], sample: 'h1',
        about: 'Small home and gift shop: candles, ceramics and plants. Online orders and local pickup.', audience: 'People buying gifts or making their home cosy, mostly 25–50.',
        hook: ['Hand-poured and burns for 40 hours', 'Hecha a mano y dura 40 horas'], facts: ['Soy wax, cotton wick, 40 h burn time', 'Cera de soja, mecha de algodón, 40 h de duración'], emoji: '🕯️',
        posts: ['New in store', 'Gift idea', 'Styling your shelf', 'Maker story', 'Customer photo', 'Plant care tip', 'Weekend offer'],
        products: [
          { id: 'h1', name: 'Amber Soy Candle', cat: 'Home', price: 22, detail: '200 g · 40 in stock', color: '#E8B23A', shape: 'candle', tags: ['soy', 'amber'] },
          { id: 'h2', name: 'Speckled Ceramic Mug', cat: 'Kitchen', price: 18, detail: '350 ml · 28 in stock', color: '#3FA7A0', shape: 'mug', tags: ['handmade', 'teal'] },
          { id: 'h3', name: 'Potted Monstera', cat: 'Plants', price: 34, detail: '20 cm pot · 15 in stock', color: '#5E8C4A', shape: 'plant', tags: ['easy care', 'indoor'] }] }
    ]
  };

  const faq = [
    ['Do you need my social media passwords?', 'No. You connect with each platform’s official login and choose what ContentBee may do. We never see or store your password, and you can disconnect at any time.'],
    ['Will anything be posted without my OK?', 'Not unless you turn on Autopilot. In Approval mode every post comes to you on Telegram or in the app first. You can set Autopilot per platform with your own rules.'],
    ['Which languages can it write in?', 'English, Spanish, French, German, Portuguese, Italian and Dutch today. A post can have captions in more than one language, and you choose the default per platform. More languages come with market packs.'],
    ['Does the AI change my product photos?', 'No. Your real product stays exactly as it is. The AI can add a background or text around it, and a check stops any post where the product looks different.'],
    ['Which platforms work today?', `${platforms.filter((x) => x.status === 'enabled').map((x) => x.name).join(' and ')} today. ${platforms.filter((x) => x.status !== 'enabled').slice(0, 3).map((x) => x.name).join(', ')} and others come next.`],
    ['How do I pay?', 'Monthly or yearly by card. Your products can be priced in any currency; local payment methods come with market packs. (Prices and payment details shown here are a design mock.)']
  ];

  window.MOCK = { NOW, platforms, languages, markets, workspace, members, accounts, products, campaigns, posts, qualityChecks, STEPS, jobs, research, analytics, telegram, weeklyReport, automation, video, clients, billing, plans, usage, invoices, notifications, audit, onboarding, faq };
})();
