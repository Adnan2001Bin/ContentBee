/* ContentBee wireframes · shared behaviour
   - toolbar: page switcher, prev/next, theme, width (viewer), state, brand colour, motion notes
   - app shell (sidebar, top bar, bottom nav, workspace switcher)
   - render helpers (platform icons, badges, post cards, product images, charts)
   - shared demo state in localStorage (approve on Telegram → Approvals updates) */
(function () {
  const M = window.MOCK;
  const LS = { get(k, d) { try { const v = localStorage.getItem('cb-wf:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
               set(k, v) { try { localStorage.setItem('cb-wf:' + k, JSON.stringify(v)); } catch (e) {} } };
  const qs = new URLSearchParams(location.search);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const PAGES = [
    ['01-landing', 'Landing', 'Marketing'], ['02-pricing', 'Pricing', 'Marketing'], ['03-login', 'Login / Sign up', 'Marketing'],
    ['04-onboarding', 'Onboarding', 'First run'], ['05-home', 'Home', 'App'], ['06-brand', 'Business brain', 'App'],
    ['07-research', 'Research', 'Plan'], ['08-calendar', 'Content calendar', 'Plan'], ['09-campaigns', 'Campaigns', 'Plan'],
    ['10-editor', 'Post editor', 'Create'], ['11-video', 'Video studio', 'Create'], ['12-approvals', 'Approvals inbox', 'Approve'],
    ['13-telegram', 'Telegram simulator', 'Approve'], ['14-automation', 'Automation', 'Publish'], ['15-accounts', 'Connected accounts', 'Publish'],
    ['16-queue', 'Publishing queue', 'Publish'], ['17-analytics', 'Analytics & learning', 'Learn'], ['18-settings', 'Settings', 'Account'],
    ['19-billing', 'Billing', 'Account'], ['20-agency', 'Agency: all clients', 'Account'], ['components', 'Component sheet', 'System']
  ];
  const here = (location.pathname.split('/').pop() || 'index.html').replace('.html', '');

  /* ================= brand colour (one base value → brand-50…900) ================= */
  const HONEY = '#F5A300';
  const HONEY_SCALE = { 50: '#FFF8E6', 100: '#FFEDBF', 200: '#FFDD85', 300: '#FFC94A', 400: '#FFB71F', 500: '#F5A300', 600: '#D48A00', 700: '#A86A00', 800: '#7A4D00', 900: '#4D3000' };
  const PRESETS = [['Honey', HONEY], ['Berry', '#C8336E'], ['Indigo', '#5650D8'], ['Lagoon', '#1E8FB8']];
  const hex2rgb = (h) => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map((c) => c + c).join(''); const n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const rgb2hex = (r) => '#' + r.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const mix = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => v + (B[i] - v) * t)); };
  const lum = (h) => { const c = hex2rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hue = (h) => { const [r, g, b] = hex2rgb(h).map((v) => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; let H = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; H *= 60; return H < 0 ? H + 360 : H; };
  function brandScale(base) {
    if (base.toUpperCase() === HONEY) return Object.assign({}, HONEY_SCALE);
    return { 50: mix(base, '#FFFFFF', 0.92), 100: mix(base, '#FFFFFF', 0.78), 200: mix(base, '#FFFFFF', 0.58), 300: mix(base, '#FFFFFF', 0.36), 400: mix(base, '#FFFFFF', 0.16),
      500: base.toUpperCase(), 600: mix(base, '#000000', 0.15), 700: mix(base, '#000000', 0.33), 800: mix(base, '#000000', 0.52), 900: mix(base, '#000000', 0.7) };
  }
  function brandWarnings(base) {
    const w = [];
    const on = contrast(base, '#1A1712') >= contrast(base, '#FFFFFF') ? '#1A1712' : '#FFFFFF';
    if (contrast(base, on) < 4.5) w.push('Button text contrast ' + contrast(base, on).toFixed(1) + ':1 (needs 4.5)');
    const H = hue(base), status = [['danger red', 0], ['ember orange', 26], ['leaf green', 146], ['sky blue', 213], ['AI violet', 252]];
    status.forEach(([n, sh]) => { const d = Math.min(Math.abs(H - sh), 360 - Math.abs(H - sh)); if (d < 9) w.push('Close to the ' + n + ' status colour'); });
    return { on, w };
  }
  function applyBrand(base) {
    const s = brandScale(base), root = document.documentElement.style;
    Object.keys(s).forEach((k) => root.setProperty('--brand-' + k, s[k]));
    root.setProperty('--brand-base', s[500]);
    const { on, w } = brandWarnings(s[500]);
    root.setProperty('--brand-on', on);
    LS.set('brand', s[500]);
    const warnEl = $('.wf-warn'); if (warnEl) warnEl.textContent = w.join(' · ');
    $$('.wf-bar .swatch').forEach((b) => b.classList.toggle('is-on', b.dataset.c.toUpperCase() === s[500]));
    const picker = $('.wf-bar input[type=color]'); if (picker) picker.value = s[500].toLowerCase();
    document.dispatchEvent(new CustomEvent('wf:brand', { detail: s }));
    return s;
  }

  /* ================= theme / state / notes ================= */
  function setTheme(t) { document.documentElement.dataset.theme = t; LS.set('theme', t); const b = $('[data-wf="theme"]'); if (b) b.innerHTML = t === 'dark' ? '☀ Light' : '☾ Dark'; }
  function setState(s) { document.body.dataset.state = s; $$('[data-wf-state]').forEach((b) => b.classList.toggle('is-on', b.dataset.wfState === s)); document.dispatchEvent(new CustomEvent('wf:state', { detail: s })); }
  function setNotes(on) {
    document.body.classList.toggle('show-notes', on); LS.set('mnotes', on); hideTip();
    const b = $('[data-wf="notes"]');
    if (b) { b.classList.toggle('is-on', on); const n = $$('.mnote').length; b.textContent = '◆ Motion' + (on && n ? ' · ' + n : ''); b.title = on ? 'Hide motion notes (hover or tap a ◆ pin to read it)' : 'Show motion notes as ◆ pins'; }
  }
  /* one shared tooltip for motion-note pins: works inside clipped containers and stays inside the viewport */
  let tip = null, tipFor = null;
  function hideTip() { if (tip) tip.classList.remove('on'); if (tipFor) tipFor.classList.remove('is-open', 'is-pinned'); tipFor = null; }
  function showTip(el) {
    if (!tip) { tip = document.createElement('div'); tip.className = 'wf-mtip'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
    if (tipFor && tipFor !== el) tipFor.classList.remove('is-open', 'is-pinned');
    tipFor = el; el.classList.add('is-open');
    tip.innerHTML = '<b>◆ Motion</b>' + esc(el.textContent.trim());
    tip.classList.add('on');
    const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - t.width / 2), vw - t.width - 8);
    let y = r.bottom + 8; if (y + t.height > vh - 8) y = Math.max(8, r.top - t.height - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function labelNotes() { $$('.mnote:not([tabindex])').forEach((m) => { m.tabIndex = 0; m.setAttribute('role', 'button'); m.setAttribute('aria-label', 'Motion note: ' + m.textContent.trim()); }); }
  function noteEvents() {
    const on = () => document.body.classList.contains('show-notes');
    document.addEventListener('mouseover', (e) => {
      if (!on()) return; const m = e.target.closest && e.target.closest('.mnote');
      if (m) showTip(m); else if (tipFor && !tipFor.classList.contains('is-pinned')) hideTip();
    });
    document.addEventListener('focusin', (e) => { if (on() && e.target.classList && e.target.classList.contains('mnote')) showTip(e.target); });
    document.addEventListener('focusout', (e) => { if (e.target === tipFor && !tipFor.classList.contains('is-pinned')) hideTip(); });
    document.addEventListener('click', (e) => {
      const m = on() && e.target.closest && e.target.closest('.mnote');
      if (m) { e.preventDefault(); e.stopPropagation(); if (tipFor === m && m.classList.contains('is-pinned')) hideTip(); else { showTip(m); m.classList.add('is-pinned'); } }
      else if (tipFor) hideTip();
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tipFor) hideTip(); });
    window.addEventListener('scroll', hideTip, true); window.addEventListener('resize', hideTip);
    labelNotes(); new MutationObserver(labelNotes).observe(document.body, { childList: true, subtree: true });
  }

  function toolbar() {
    if (qs.get('shot')) { document.body.classList.add('wf-shot'); return; }
    const idx = PAGES.findIndex((p) => p[0] === here);
    const bar = document.createElement('div');
    bar.className = 'wf-bar';
    const opts = PAGES.map((p) => `<option value="${p[0]}" ${p[0] === here ? 'selected' : ''}>${p[0].startsWith('c') ? '' : p[0].slice(0, 2) + ' · '}${p[1]}</option>`).join('');
    const inFrame = window.self !== window.top;
    bar.innerHTML = `
      <button class="wf-min" data-wf="min" title="Hide toolbar">≡</button>
      <a href="index.html" ${inFrame ? 'target="_top"' : ''}><button title="All pages">⌂</button></a>
      <button data-wf="prev" ${idx <= 0 ? 'disabled' : ''}>‹</button>
      <select data-wf="page">${opts}</select>
      <button data-wf="next" ${idx < 0 || idx >= PAGES.length - 1 ? 'disabled' : ''}>›</button>
      <span class="sep"></span>
      <button data-wf="theme"></button>
      <span class="sep"></span>
      <button data-wf-w="1440" title="Desktop">🖥</button><button data-wf-w="768" title="Tablet">▭</button><button data-wf-w="390" title="Mobile">📱</button>
      <span class="sep"></span>
      ${['default', 'empty', 'loading', 'error'].map((s) => `<button data-wf-state="${s}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}
      <span class="sep"></span>
      ${PRESETS.map(([n, c]) => `<button class="swatch" data-c="${c}" title="Brand: ${n}" style="background:${c}"></button>`).join('')}
      <input type="color" title="Custom brand colour" value="${LS.get('brand', HONEY).toLowerCase()}">
      <span class="wf-warn"></span>
      <span class="sep"></span>
      <button data-wf="notes" title="Show motion notes as ◆ pins">◆ Motion</button>`;
    document.body.appendChild(bar);
    const go = (i) => { const p = PAGES[i]; if (p) location.href = p[0] + '.html' + location.search; };
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.wf === 'prev') go(idx - 1);
      else if (b.dataset.wf === 'next') go(idx + 1);
      else if (b.dataset.wf === 'theme') setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      else if (b.dataset.wf === 'notes') setNotes(!document.body.classList.contains('show-notes'));
      else if (b.dataset.wf === 'min') bar.classList.toggle('is-min');
      else if (b.dataset.wfState) setState(b.dataset.wfState);
      else if (b.dataset.c) applyBrand(b.dataset.c);
      else if (b.dataset.wfW) {
        if (inFrame) window.parent.postMessage({ wfWidth: +b.dataset.wfW }, '*');
        else location.href = 'viewer.html?p=' + here + '&w=' + b.dataset.wfW;
      }
    });
    $('[data-wf="page"]', bar).addEventListener('change', (e) => { location.href = e.target.value + '.html'; });
    $('input[type=color]', bar).addEventListener('input', (e) => applyBrand(e.target.value));
  }

  /* ================= small helpers ================= */
  const ic = (n, cls = '') => `<i data-lucide="${n}" class="${cls}"></i>`;
  /* region-aware formatting: currency, locale and languages come from the workspace region (never hard-coded) */
  const region = () => M.workspace.region;
  const money = (n, cur) => new Intl.NumberFormat(region().locale, { style: 'currency', currency: cur || region().currency, minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n);
  const planMoney = (n) => new Intl.NumberFormat(M.billing.locale, { style: 'currency', currency: M.billing.currency, minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n);
  const num = (n) => Number(n).toLocaleString(region().locale);
  const lang = (code) => M.languages.find((l) => l.code === code);
  const captionLangs = () => M.workspace.languages.map(lang).filter(Boolean);
  const caption = (p, code) => (p && (p[code || M.workspace.defaultLanguage] || p.en)) || '';
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const D = (iso) => new Date(iso);
  const time = (iso) => iso.slice(11, 16);
  const day = (iso) => { const d = D(iso); return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
  const when = (iso) => {
    const d = iso.slice(0, 10), now = M.NOW.slice(0, 10);
    if (d === now) return 'Today ' + time(iso);
    if (d === '2026-04-07') return 'Tomorrow ' + time(iso);
    return DAYS[D(iso).getDay()] + ' ' + D(iso).getDate() + ' ' + MONTHS[D(iso).getMonth()] + ' · ' + time(iso);
  };
  const plat = (id) => M.platforms.find((p) => p.id === id);
  const enabledPlatforms = () => M.platforms.filter((p) => p.status === 'enabled');
  const product = (id) => M.products.find((p) => p.id === id);

  /* ================= demo state (shared across pages) ================= */
  const store = {
    status(id) { const o = LS.get('status', {}); return o[id] || (M.posts.find((p) => p.id === id) || {}).status; },
    setStatus(id, s, who = M.members[0].name, where = 'Web') {
      const o = LS.get('status', {}); o[id] = s; LS.set('status', o);
      const p = M.posts.find((x) => x.id === id);
      store.log({ who, where, what: (s === 'approved' ? 'Approved' : s === 'draft' ? 'Rejected' : 'Changed') + ' “' + (p ? p.title : id) + '”', post: id });
    },
    log(e) { const l = LS.get('events', []); l.unshift(Object.assign({ at: 'Mon 10:0' + Math.min(9, l.length) }, e)); LS.set('events', l.slice(0, 30)); },
    events() { return LS.get('events', []); },
    reset() { LS.set('status', {}); LS.set('events', []); }
  };
  const post = (id) => { const p = M.posts.find((x) => x.id === id); return p ? Object.assign({}, p, { status: store.status(id) }) : null; };
  const posts = () => M.posts.map((p) => Object.assign({}, p, { status: store.status(p.id) }));

  /* ================= badges, labels, platform icons ================= */
  const STATUS = {
    idea: ['Idea', 'slate', 'lightbulb'], draft: ['Draft', '', 'pencil-line'], review: ['In review', 'brand', 'clock'], approved: ['Approved', 'teal', 'check'],
    scheduled: ['Scheduled', 'info', 'calendar-clock'], publishing: ['Publishing', 'info', 'loader'], published: ['Published', 'ok', 'check-circle-2'],
    failed: ['Failed', 'danger', 'x-circle'], reconnect: ['Needs reconnect', 'warn', 'link-2-off']
  };
  const statusBadge = (s, changes) => { if (changes && s === 'review') return `<span class="badge warn"><span class="dot"></span>Changes requested</span>`; const x = STATUS[s] || [s, '']; return `<span class="badge ${x[1]} ${s === 'publishing' ? 'publishing-stripe' : ''}"><span class="dot"></span>${x[0]}</span>`; };
  const RL = { verified: ['Verified', 'badge-check'], estimated: ['Estimated', 'gauge'], ai: ['AI suggestion', 'sparkles'] };
  const rlabel = (k) => `<span class="rlabel ${k}">${ic(RL[k][1])}${RL[k][0]}</span>`;
  const pf = (id, size = '') => { const p = plat(id); if (!p) return ''; const soon = p.status !== 'enabled';
    return `<span class="pf ${size} ${soon ? 'soon' : ''}" title="${p.name}${soon ? ' · Coming soon' : ''}" style="background:${p.gradient || p.color}">${ic(p.icon)}</span>`; };
  const pfStack = (ids, size = '') => `<span class="pf-stack">${ids.map((i) => pf(i, size)).join('')}</span>`;
  const FORMAT = { text: ['Text', 'type'], image: ['Image', 'image'], carousel: ['Carousel', 'gallery-horizontal-end'], reel: ['Reel', 'clapperboard'], story: ['Story', 'circle-dashed'] };
  const fmt = (f) => `<span class="row gap-4 small muted">${ic(FORMAT[f][1], 'ic-16')}${FORMAT[f][0]}</span>`;
  const avatar = (m, size = '') => `<span class="avatar ${size}" style="background:${m.color}" title="${esc(m.name)}">${m.initials}</span>`;
  const ring = (score, size = '') => { const c = score >= 90 ? 'var(--ok)' : score >= 80 ? 'var(--warn)' : 'var(--danger)'; return `<span class="ring ${size}" style="--p:${score};--c:${c}"><span>${score}</span></span>`; };

  /* ================= placeholder images (generated, never real product photos) ================= */
  const SHAPES = {
    dress: 'M50 30 Q60 36 70 30 L75 46 Q71 50 73 54 L90 96 Q60 104 30 96 L47 54 Q49 50 45 46 Z',
    maxi: 'M50 30 Q60 36 70 30 L75 46 Q71 50 73 54 L92 108 Q60 115 28 108 L47 54 Q49 50 45 46 Z',
    tunic: 'M48 30 Q60 37 72 30 L86 38 L93 60 L83 62 L78 50 L80 104 Q60 108 40 104 L42 50 L37 62 L27 60 L34 38 Z',
    scarf: 'M28 32 Q60 20 92 32 L86 50 Q60 41 34 50 Z M38 47 L32 100 L45 100 L51 50 Z M82 47 L88 100 L75 100 L69 50 Z'
  };
  /* non-clothing products: simple flat illustrations, drawn from the product colour (c), a darker (k) and a lighter (l) tone */
  const ART = {
    burger: (c, k, l) => `<path d="M30 58 Q30 32 60 32 Q90 32 90 58 Z" fill="#E7A94B" stroke="#B9772A" stroke-width="1.2"/><circle cx="48" cy="44" r="1.6" fill="#FFF3D6"/><circle cx="62" cy="40" r="1.6" fill="#FFF3D6"/><circle cx="74" cy="46" r="1.6" fill="#FFF3D6"/>
      <path d="M27 60 q6 -5 11 0 t11 0 t11 0 t11 0 t11 0 t11 0 v4 H27 Z" fill="#7CB342"/><rect x="28" y="64" width="64" height="12" rx="6" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M29 78 h62 l-4 7 h-54 z" fill="#F2C94C"/>
      <path d="M30 86 H90 Q90 98 60 98 Q30 98 30 86 Z" fill="#E7A94B" stroke="#B9772A" stroke-width="1.2"/>`,
    coffee: (c, k, l) => `<path d="M44 26 q-4 6 0 10 t0 10 M58 22 q-4 6 0 10 t0 10 M72 26 q-4 6 0 10 t0 10" fill="none" stroke="${k}" stroke-width="2" stroke-linecap="round" opacity=".45"/>
      <path d="M36 52 H84 L79 98 Q60 104 41 98 Z" fill="${l}" stroke="${k}" stroke-width="1.2"/><path d="M38 64 H82 L80 82 H40 Z" fill="${c}"/><path d="M34 48 H86 v6 H34 Z" fill="#fff" stroke="${k}" stroke-width="1.2"/><rect x="56" y="34" width="5" height="16" rx="2" fill="${k}" opacity=".7"/>`,
    pizza: (c, k, l) => `<path d="M60 102 L26 34 Q60 20 94 34 Z" fill="#F4C26B" stroke="#C98A2E" stroke-width="1.2"/><path d="M60 96 L31 38 Q60 27 89 38 Z" fill="${c}"/>
      <path d="M26 34 Q60 20 94 34 L91 41 Q60 29 29 41 Z" fill="#E2A24A"/><circle cx="52" cy="50" r="6" fill="${k}"/><circle cx="70" cy="56" r="6" fill="${k}"/><circle cx="60" cy="76" r="5" fill="${k}"/><path d="M44 62 l5 3 M74 42 l4 4 M56 62 l-2 5" stroke="#5E9E3A" stroke-width="3" stroke-linecap="round"/>`,
    cake: (c, k, l) => `<path d="M34 64 H86 L80 100 H40 Z" fill="${l}" stroke="${k}" stroke-width="1.2"/><path d="M40 64 v34 M50 64 v36 M60 64 v36 M70 64 v36 M80 64 v34" stroke="${k}" stroke-width="1" opacity=".35"/>
      <path d="M30 66 Q30 42 60 40 Q90 42 90 66 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/><circle cx="60" cy="36" r="6" fill="#D64545"/><path d="M60 30 q3 -6 8 -6" stroke="#5E9E3A" stroke-width="2" fill="none"/>`,
    lipstick: (c, k, l) => `<rect x="44" y="64" width="32" height="40" rx="4" fill="#2B2A33"/><rect x="44" y="64" width="32" height="7" fill="#C9A24B"/><rect x="48" y="46" width="24" height="20" rx="2" fill="#D9B45A"/>
      <path d="M50 46 V30 Q50 20 70 16 V46 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M53 44 V32 Q53 26 58 24" stroke="#fff" stroke-width="2" opacity=".5" fill="none"/>`,
    serum: (c, k, l) => `<rect x="54" y="16" width="12" height="16" rx="6" fill="#2B2A33"/><rect x="52" y="30" width="16" height="10" rx="2" fill="#C9A24B"/>
      <path d="M44 44 Q44 40 50 40 H70 Q76 40 76 44 V98 Q76 104 70 104 H50 Q44 104 44 98 Z" fill="${c}" stroke="${k}" stroke-width="1.2" opacity=".92"/><rect x="48" y="62" width="24" height="22" rx="3" fill="#fff" opacity=".85"/><path d="M52 70 h16 M52 76 h10" stroke="${k}" stroke-width="2" stroke-linecap="round"/>`,
    jar: (c, k, l) => `<rect x="30" y="44" width="60" height="14" rx="4" fill="${k}"/><path d="M32 58 H88 V92 Q88 100 80 100 H40 Q32 100 32 92 Z" fill="${l}" stroke="${k}" stroke-width="1.2"/>
      <rect x="40" y="66" width="40" height="20" rx="3" fill="${c}"/><path d="M48 74 h24" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><path d="M44 36 q16 -10 32 0" stroke="${k}" stroke-width="2" fill="none" opacity=".35"/>`,
    dumbbell: (c, k, l) => `<rect x="38" y="56" width="44" height="8" rx="3" fill="#9AA3AD"/><rect x="22" y="40" width="10" height="40" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="32" y="46" width="8" height="28" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/>
      <rect x="88" y="40" width="10" height="40" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="80" y="46" width="8" height="28" rx="3" fill="${c}" stroke="${k}" stroke-width="1.2"/>`,
    shaker: (c, k, l) => `<rect x="44" y="18" width="32" height="14" rx="5" fill="${k}"/><rect x="56" y="12" width="8" height="8" rx="2" fill="${k}"/><path d="M42 32 H78 L74 102 Q60 106 46 102 Z" fill="${l}" stroke="${k}" stroke-width="1.2" opacity=".95"/>
      <path d="M44 62 H76 L74 100 Q60 104 46 100 Z" fill="${c}" opacity=".85"/><path d="M48 44 h8 M48 52 h6" stroke="${k}" stroke-width="2" stroke-linecap="round" opacity=".5"/>`,
    mat: (c, k, l) => `<rect x="26" y="46" width="68" height="34" rx="17" fill="${c}" stroke="${k}" stroke-width="1.2"/><ellipse cx="86" cy="63" rx="10" ry="17" fill="${l}" stroke="${k}" stroke-width="1.2"/>
      <ellipse cx="86" cy="63" rx="5" ry="9" fill="none" stroke="${k}" stroke-width="1.2"/><path d="M34 54 h40" stroke="#fff" stroke-width="2" opacity=".35" stroke-linecap="round"/><path d="M40 46 v-6 h34 v6" fill="none" stroke="${k}" stroke-width="2"/>`,
    headphones: (c, k, l) => `<path d="M32 70 V58 Q32 28 60 28 Q88 28 88 58 V70" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/>
      <rect x="24" y="64" width="18" height="32" rx="8" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="78" y="64" width="18" height="32" rx="8" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="38" y="68" width="6" height="24" rx="3" fill="${l}"/><rect x="76" y="68" width="6" height="24" rx="3" fill="${l}"/>`,
    phone: (c, k, l) => `<rect x="40" y="16" width="40" height="88" rx="9" fill="${c}" stroke="${k}" stroke-width="1.2"/><rect x="44" y="24" width="32" height="70" rx="4" fill="${l}"/>
      <rect x="54" y="19" width="12" height="3" rx="1.5" fill="${k}"/><path d="M48 34 h24 M48 42 h16" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".8"/><rect x="48" y="52" width="24" height="18" rx="3" fill="#fff" opacity=".6"/>`,
    watch: (c, k, l) => `<rect x="48" y="14" width="24" height="30" rx="5" fill="${k}" opacity=".85"/><rect x="48" y="76" width="24" height="30" rx="5" fill="${k}" opacity=".85"/>
      <rect x="38" y="38" width="44" height="44" rx="12" fill="#2B2A33"/><rect x="43" y="43" width="34" height="34" rx="8" fill="${c}"/><path d="M60 50 V60 L67 64" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none"/><rect x="82" y="54" width="4" height="10" rx="2" fill="${k}"/>`,
    candle: (c, k, l) => `<path d="M60 22 Q68 34 60 42 Q52 34 60 22 Z" fill="#F5A300"/><path d="M60 30 Q63 36 60 40 Q57 36 60 30 Z" fill="#FFE08A"/><path d="M60 42 v8" stroke="#2B2A33" stroke-width="1.6"/>
      <rect x="36" y="50" width="48" height="52" rx="8" fill="${l}" stroke="${k}" stroke-width="1.2"/><rect x="36" y="66" width="48" height="20" fill="${c}"/><path d="M48 74 h24" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>`,
    mug: (c, k, l) => `<path d="M48 30 q-4 6 0 10 M62 26 q-4 6 0 10" fill="none" stroke="${k}" stroke-width="2" stroke-linecap="round" opacity=".4"/>
      <path d="M82 56 Q98 56 98 70 Q98 84 80 84" fill="none" stroke="${c}" stroke-width="7"/><path d="M32 46 H84 V90 Q84 102 72 102 H44 Q32 102 32 90 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/><path d="M40 56 v30" stroke="#fff" stroke-width="3" opacity=".35" stroke-linecap="round"/>`,
    plant: (c, k, l) => `<path d="M60 70 Q40 62 34 40 Q52 42 60 66 Z M60 70 Q80 60 88 36 Q68 40 60 66 Z M60 70 Q58 46 62 26 Q72 46 60 70 Z" fill="${c}" stroke="${k}" stroke-width="1.2"/>
      <path d="M40 72 H80 L74 104 H46 Z" fill="#C9774A" stroke="#9A5634" stroke-width="1.2"/><rect x="38" y="68" width="44" height="8" rx="3" fill="#B3653E"/>`
  };
  const imgCache = {};
  function productImg(pid, opts = {}) {
    const p = typeof pid === 'string' ? product(pid) : pid; if (!p) return graphicImg('ContentBee', '#F5A300', '#FF8A5B');
    const key = p.id + (p.shape || '') + (opts.bg || ''); if (imgCache[key]) return imgCache[key];
    const c = p.color, bg = opts.bg || mix(c, '#FBF9F4', 0.8), dark = mix(c, '#1A1712', 0.3), light = mix(c, '#FFFFFF', 0.45);
    if (ART[p.shape]) {
      const svgA = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><radialGradient id="g" cx=".3" cy=".2" r="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
        <rect width="120" height="120" fill="${bg}"/><rect width="120" height="120" fill="url(#g)"/><ellipse cx="60" cy="110" rx="34" ry="4" fill="#000" opacity=".07"/>${ART[p.shape](c, dark, light)}</svg>`;
      return (imgCache[key] = 'data:image/svg+xml;utf8,' + encodeURIComponent(svgA));
    }
    const patt = p.tags.some((t) => /floral|print|tie/.test(t));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><radialGradient id="g" cx=".3" cy=".2" r="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <pattern id="d" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.6" fill="${light}"/><circle cx="7.5" cy="7.5" r="1" fill="${dark}" opacity=".5"/></pattern></defs>
      <rect width="120" height="120" fill="${bg}"/><rect width="120" height="120" fill="url(#g)"/>
      <ellipse cx="60" cy="112" rx="34" ry="4" fill="#000" opacity=".07"/>
      <path d="M60 20 q0-6 5-6 q5 0 5 5" fill="none" stroke="#8A7F6A" stroke-width="1.6" stroke-linecap="round"/><path d="M60 21 L40 31 H80 Z" fill="none" stroke="#8A7F6A" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="${SHAPES[p.shape]}" fill="${c}" stroke="${dark}" stroke-width="1.2" stroke-linejoin="round"/>
      ${patt ? `<path d="${SHAPES[p.shape]}" fill="url(#d)" opacity=".8"/>` : ''}
      <path d="${SHAPES[p.shape]}" fill="url(#g)" opacity=".6"/></svg>`;
    return (imgCache[key] = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg));
  }
  function graphicImg(text, a, b) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#l)"/><path d="M60 26 l17 10 v20 l-17 10 l-17-10 v-20z" fill="#fff" opacity=".22"/>
      <text x="60" y="88" font-family="Bricolage Grotesque, sans-serif" font-weight="700" font-size="11" fill="#fff" text-anchor="middle">${esc(text)}</text></svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  }
  const GRAPHICS = { c10: ['Ships today', '#2F7FE0', '#7C5CFA'], c12: ['Packing orders', '#C2477A', '#F5A300'], c19: ['Hello, spring', '#3FA7A0', '#F5A300'], c25: ['Thank you 18K', '#C2477A', '#7C5CFA'] };
  const postImg = (p) => p.product ? productImg(p.product) : graphicImg(...(GRAPHICS[p.id] || [p.title.slice(0, 18), '#F5A300', '#FF8A5B']));
  const thumb = (p, cls = 'thumb') => `<span class="${cls}" style="position:relative"><img src="${postImg(p)}" alt="">${p.format === 'reel' ? `<span style="position:absolute;inset:auto 3px 3px auto;width:14px;height:14px;border-radius:4px;background:rgb(0 0 0/.55);display:grid;place-items:center;color:#fff">${ic('play', 'ic-10')}</span>` : ''}</span>`;

  /* ================= post card ================= */
  function postCard(p, variant = '') {
    p = typeof p === 'string' ? post(p) : p;
    const compact = variant === 'compact';
    return `<article class="post-card ${compact ? 'compact' : ''}" data-s="${p.status}" data-post="${p.id}" tabindex="0">
      ${thumb(p)}
      <div class="grow">
        <div class="row between"><span class="${compact ? 'micro' : 'small'} muted tnum">${compact ? time(p.at) : when(p.at)}</span>${pfStack(p.platforms)}</div>
        <div class="${compact ? 'micro' : 'small'} truncate" style="font-weight:600;margin-top:2px">${esc(p.title)}</div>
        ${compact ? '' : `<div class="row between mt-4">${statusBadge(p.status, p.changes)}${p.score ? `<span class="micro muted tnum">Q ${p.score}</span>` : ''}</div>`}
      </div></article>`;
  }


  /* ================= publishing step tracker ================= */
  const STEP_IC = ['shield-check', 'wand-2', 'upload', 'loader', 'send', 'badge-check'];
  function tracker(step, state = 'publishing', small = false) {
    return `<div class="tracker ${small ? 'small' : ''}">${M.STEPS.map((s, i) => {
      const cls = i < step || state === 'published' ? 'done' : i === step ? (state === 'failed' ? 'failed' : state === 'reconnect' ? 'failed' : 'active') : '';
      const icn = cls === 'done' ? 'check' : cls === 'failed' ? 'x' : STEP_IC[i];
      return `<div class="step ${cls}"><span class="node">${ic(icn)}</span><span>${s}</span></div>`; }).join('')}</div>`;
  }

  /* ================= charts (SVG) ================= */
  function spark(vals, color = 'var(--brand)', w = 96, h = 28) {
    const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
    const pts = vals.map((v, i) => [i * (w / (vals.length - 1)), h - 3 - ((v - mn) / r) * (h - 6)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="spark"><path d="${d} L${w} ${h} L0 ${h}Z" fill="${color}" opacity=".12"/><path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" pathLength="1" class="draw"/><circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="2.6" fill="${color}"/></svg>`;
  }
  function lineChart({ series, labels, markers = [], h = 240, w = 720, unit = 'K' }) {
    const all = series.flatMap((s) => s.values), mx = Math.ceil(Math.max(...all) * 1.15), pad = { l: 36, r: 26, t: 14, b: 26 };
    const X = (i) => pad.l + i * ((w - pad.l - pad.r) / (labels.length - 1)), Y = (v) => pad.t + (1 - v / mx) * (h - pad.t - pad.b);
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = (mx / 4) * i; g += `<line x1="${pad.l}" x2="${w - pad.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" ${i ? 'stroke-dasharray="3 4"' : ''}/><text x="${pad.l - 8}" y="${Y(v) + 4}" font-size="11" text-anchor="end" fill="var(--muted)">${v.toFixed(0)}${unit}</text>`; }
    labels.forEach((l, i) => { g += `<text x="${X(i)}" y="${h - 6}" font-size="11" text-anchor="middle" fill="var(--muted)">${l}</text>`; });
    markers.forEach((m) => { const lw = m.label.length * 5.6 + 14, right = X(m.i) + lw > w - 4, rx = right ? X(m.i) - lw + 4 : X(m.i) - 4;
      g += `<line x1="${X(m.i)}" x2="${X(m.i)}" y1="${pad.t}" y2="${h - pad.b}" stroke="var(--ai)" stroke-dasharray="2 3"/><rect x="${rx}" y="${pad.t - 2}" width="${lw}" height="18" rx="5" fill="var(--ai-t)"/><text x="${rx + 7}" y="${pad.t + 10}" font-size="10.5" font-weight="600" fill="var(--ai-ink)">${m.label}</text>`; });
    series.forEach((s, si) => {
      const d = s.values.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join(' ');
      if (si === 0 || s.area) g += `<path d="${d} L${X(s.values.length - 1)} ${Y(0)} L${X(0)} ${Y(0)}Z" fill="${s.color}" opacity=".10"/>`;
      g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" pathLength="1" class="draw"/>`;
      s.values.forEach((v, i) => { g += `<circle cx="${X(i)}" cy="${Y(v)}" r="${i === s.values.length - 1 ? 4 : 0}" fill="var(--surface)" stroke="${s.color}" stroke-width="2.2"/>`; });
    });
    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto" role="img">${g}</svg>`;
  }
  function bars(items, { color = 'var(--brand)', suffix = '×', max } = {}) {
    const mx = max || Math.max(...items.map((i) => i.v));
    return `<div class="col gap-12">${items.map((it, i) => `<div class="row gap-12"><span class="small" style="width:84px">${it.k}</span><div class="meter grow" style="height:10px"><span style="--v:${(it.v / mx) * 100}%;background:${i === 0 ? color : 'color-mix(in srgb, ' + color + ' 45%, var(--sunken))'}"></span></div><span class="small tnum" style="width:40px;text-align:right;font-weight:600">${it.v}${suffix}</span></div>`).join('')}</div>`;
  }
  function donut(items, colors, size = 150) {
    const tot = items.reduce((a, b) => a + b.v, 0); let acc = 0; const r = 52, c = 2 * Math.PI * r;
    const segs = items.map((it, i) => { const len = (it.v / tot) * c; const s = `<circle r="${r}" cx="70" cy="70" fill="none" stroke="${colors[i]}" stroke-width="18" stroke-dasharray="${len - 2} ${c - len + 2}" stroke-dashoffset="${-acc}" transform="rotate(-90 70 70)"/>`; acc += len; return s; }).join('');
    return `<div class="row gap-24"><svg viewBox="0 0 140 140" width="${size}" height="${size}">${segs}<text x="70" y="68" text-anchor="middle" font-size="22" font-weight="700" fill="var(--ink)" font-family="Inter">${items.length}</text><text x="70" y="86" text-anchor="middle" font-size="10" fill="var(--muted)">content pillars</text></svg>
      <div class="col gap-8">${items.map((it, i) => `<div class="row gap-8 small"><span style="width:10px;height:10px;border-radius:3px;background:${colors[i]}"></span><span class="grow">${it.k}</span><b class="tnum">${it.v}%</b></div>`).join('')}</div></div>`;
  }
  function heatmap(grid) {
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    let h = '<div class="heat"><span></span>' + Array.from({ length: 24 }, (_, i) => `<span style="text-align:center">${i % 3 === 0 ? i : ''}</span>`).join('');
    grid.forEach((row, d) => { h += `<span>${days[d]}</span>` + row.map((v, hr) => `<span class="c" style="--v:${v}" title="${days[d]} ${String(hr).padStart(2, '0')}:00 · score ${v}"></span>`).join(''); });
    return h + '</div>';
  }

  /* ================= overlays, toast, tabs, toggles ================= */
  let scrim;
  function open(id) { const el = document.getElementById(id); if (!el) return; if (!scrim) { scrim = document.createElement('div'); scrim.className = 'scrim'; document.body.appendChild(scrim); scrim.onclick = closeAll; }
    el.classList.add('is-open'); if (!el.classList.contains('popover')) scrim.classList.add('is-open'); }
  function close(id) { const el = document.getElementById(id); if (el) el.classList.remove('is-open'); if (!$('.modal.is-open, .drawer.is-open') && scrim) scrim.classList.remove('is-open'); }
  function closeAll() { $$('.modal.is-open, .drawer.is-open, .popover.is-open').forEach((e) => e.classList.remove('is-open')); if (scrim) scrim.classList.remove('is-open'); }
  function toast(msg, icon = 'check-circle-2', opt = {}) { // opt: { action: 'Undo', onAction() } adds a button and keeps the toast longer
    let t = $('.toasts'); if (!t) { t = document.createElement('div'); t.className = 'toasts'; document.body.appendChild(t); }
    const el = document.createElement('div'); el.className = 'toast'; el.innerHTML = `<span class="t-ic">${ic(icon)}</span>${msg}`; t.appendChild(el);
    const hide = () => { el.style.transition = 'opacity 200ms, transform 200ms'; el.style.opacity = 0; el.style.transform = 'translateY(8px)'; setTimeout(() => el.remove(), 220); };
    if (opt.action) { const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-act'; b.textContent = opt.action;
      b.style.cssText = 'margin-left:12px;background:none;border:0;color:var(--brand);font:inherit;font-weight:700;cursor:pointer;padding:0';
      b.addEventListener('click', () => { opt.onAction && opt.onAction(); hide(); }); el.appendChild(b); el.style.pointerEvents = 'auto'; }
    icons(); setTimeout(hide, opt.action ? 5000 : 2600);
  }
  document.addEventListener('click', (e) => {
    const t = e.target;
    const op = t.closest('[data-open]'); if (op) { e.preventDefault(); const id = op.dataset.open; const el = document.getElementById(id);
      if (el && el.classList.contains('popover')) { const was = el.classList.contains('is-open'); $$('.popover.is-open').forEach((p) => p.classList.remove('is-open')); if (!was) el.classList.add('is-open'); } else open(id); return; }
    const cl = t.closest('[data-close]'); if (cl) { e.preventDefault(); const m = cl.closest('.modal,.drawer,.popover'); if (m) close(m.id); else closeAll(); return; }
    if (!t.closest('.popover')) $$('.popover.is-open').forEach((p) => p.classList.remove('is-open'));
    const tab = t.closest('[data-tab]'); if (tab) {
      const grp = tab.closest('[data-tabs]'); const g = grp ? grp.dataset.tabs : '';
      if (grp) $$('[data-tab]', grp).forEach((b) => b.classList.toggle('is-on', b === tab));
      $$(`[data-pane^="${g}:"]`).forEach((p) => { p.hidden = p.dataset.pane !== g + ':' + tab.dataset.tab; });
      document.dispatchEvent(new CustomEvent('wf:tab', { detail: { group: g, tab: tab.dataset.tab } })); icons(); return; }
    const sw = t.closest('.switch'); if (sw && !sw.disabled) { sw.classList.toggle('is-on'); sw.setAttribute('aria-checked', sw.classList.contains('is-on')); sw.dispatchEvent(new CustomEvent('wf:switch', { bubbles: true })); return; }
    const segb = t.closest('.seg > button'); if (segb) { $$('button', segb.parentElement).forEach((b) => b.classList.toggle('is-on', b === segb)); }
    const chip = t.closest('.chip[data-toggle]'); if (chip) chip.classList.toggle('is-on');
    const rc = t.closest('.radio-card'); if (rc && rc.parentElement.dataset.radio != null) $$('.radio-card', rc.parentElement).forEach((b) => b.classList.toggle('is-on', b === rc));
    const ck = t.closest('.check[data-toggle]'); if (ck) ck.classList.toggle('is-on');
    const acc = t.closest('[data-acc]'); if (acc) { const it = acc.parentElement; it.classList.toggle('is-open'); }
    const tst = t.closest('[data-toast]'); if (tst) toast(tst.dataset.toast, tst.dataset.icon || 'check-circle-2');
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });

  /* ================= app shell ================= */
  const NAV = [
    [null, [['05-home', 'Home', 'house']]],
    ['Plan', [['07-research', 'Research', 'telescope'], ['08-calendar', 'Calendar', 'calendar-days'], ['09-campaigns', 'Campaigns', 'megaphone']]],
    ['Create', [['10-editor', 'Post editor', 'pen-line'], ['11-video', 'Video studio', 'clapperboard']]],
    ['Approve', [['12-approvals', 'Approvals', 'inbox', 'approvals'], ['13-telegram', 'Telegram', 'send']]],
    ['Publish', [['16-queue', 'Queue', 'list-checks', 'failed'], ['15-accounts', 'Accounts', 'link-2'], ['14-automation', 'Automation', 'workflow']]],
    ['Learn', [['17-analytics', 'Analytics', 'chart-column']]]
  ];
  const FOOT = [['06-brand', 'Business brain', 'brain'], ['18-settings', 'Settings', 'settings'], ['19-billing', 'Billing', 'credit-card']];
  const waitingCount = () => posts().filter((p) => p.status === 'review').length;
  function mountShell(active) {
    const main = $('main.page'); if (!main) return;
    const ws = M.clients.find((c) => c.current), me = M.members[0];
    const counts = { approvals: waitingCount(), failed: posts().filter((p) => p.status === 'failed' || p.status === 'reconnect').length };
    const item = ([id, label, icon, cnt]) => `<a class="nav-item ${id === active ? 'is-on' : ''}" href="${id}.html">${ic(icon)}<span>${label}</span>${cnt && counts[cnt] ? `<b class="count ${cnt === 'failed' ? 'quiet' : ''}" ${cnt === 'failed' ? 'style="background:var(--danger-t);color:var(--danger-ink)"' : ''}>${counts[cnt]}</b>` : ''}</a>`;
    const app = document.createElement('div'); app.className = 'app';
    app.innerHTML = `
      <aside class="sidebar" aria-label="Main">
        <div style="position:relative">
          <button class="ws-btn" data-open="ws-pop" aria-haspopup="true">
            <span class="ws-logo" style="background:${ws.color}">${ws.initials}</span>
            <span class="ws-meta grow"><span class="card-title" style="display:block">${ws.name}</span><span class="micro muted">${M.workspace.plan} · ${M.workspace.city}</span></span>
            <span class="ws-meta">${ic('chevrons-up-down', 'ic-16')}</span>
          </button>
          <div class="popover" id="ws-pop" style="top:calc(100% + 6px);left:0;width:300px">
            <div class="input-icon" style="margin:4px 4px 8px">${ic('search', 'ic-16')}<input class="input" style="height:36px" placeholder="Find a client"></div>
            <a class="menu-item" href="20-agency.html" style="background:var(--sunken)">${ic('layout-grid')}<span class="grow"><b>All clients</b><br><span class="micro muted">4 workspaces · 9 waiting · 3 failed</span></span>${ic('chevron-right', 'ic-16')}</a>
            <div class="nav-label" style="padding:10px 10px 4px">Workspaces</div>
            ${M.clients.map((c) => `<button class="menu-item" data-toast="Switched to ${esc(c.name)} (mock)" data-icon="repeat"><span class="ws-logo" style="background:${c.color};width:26px;height:26px;font-size:11px">${c.initials}</span><span class="grow truncate">${c.name}</span>
              ${c.waiting ? `<span class="count" title="Waiting for approval">${c.waiting}</span>` : ''}${c.failed ? `<span class="count" style="background:var(--danger-t);color:var(--danger-ink)" title="Failed">${c.failed}</span>` : ''}
              <span style="width:8px;height:8px;border-radius:50%;background:var(--${c.health === 'ok' ? 'ok' : c.health === 'warn' ? 'warn' : 'danger'})"></span>${c.current ? ic('check', 'ic-16') : ''}</button>`).join('')}
            <hr style="margin:6px 0"><button class="menu-item">${ic('plus')}New workspace</button>
          </div>
        </div>
        ${NAV.map(([label, items]) => `<div class="nav-group">${label ? `<div class="nav-label">${label}</div>` : ''}${items.map(item).join('')}</div>`).join('')}
        <div style="margin-top:auto;padding-top:16px" class="col gap-4">
          ${FOOT.map(item).join('')}
          <div class="row" style="padding:10px 6px 2px;border-top:1px solid var(--line);margin-top:8px">${avatar(me)}<span class="side-foot-text grow"><span class="small" style="font-weight:600;display:block">${me.name}</span><span class="micro muted">Owner</span></span></div>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <button class="btn btn-quiet btn-icon btn-sm show-m" data-open="more-sheet" aria-label="Menu">${ic('menu')}</button>
          <span class="client-badge" title="You are working in this workspace"><span class="ws-logo" style="background:${ws.color}">${ws.initials}</span>${ws.name}</span>
          <button class="search-btn">${ic('search', 'ic-16')}Search posts, products…<span class="kbd">Ctrl K</span></button>
          <span class="grow"></span>
          <div style="position:relative">
            <button class="mode-chip ${M.workspace.paused ? 'paused' : ''}" data-open="mode-pop"><span class="dot"></span><span class="hide-m">Approval · Autopilot</span><span class="show-m">Active</span>${ic('chevron-down', 'ic-16')}</button>
            <div class="popover" id="mode-pop" style="right:0;top:calc(100% + 6px);width:300px">
              <div class="small muted" style="padding:6px 10px">Mode per platform</div>
              ${enabledPlatforms().map((p) => `<div class="menu-item">${pf(p.id)}<span class="grow">${p.name}</span><span class="badge ${M.workspace.modes[p.id] === 'autopilot' ? 'ai' : 'brand'}">${M.workspace.modes[p.id] === 'autopilot' ? 'Autopilot' : 'Approval'}</span></div>`).join('')}
              <hr style="margin:6px 0"><div class="small muted" style="padding:4px 10px">Pause all posting</div>
              ${['For 1 hour', 'Until tomorrow', 'Until Monday', 'Until I resume'].map((x) => `<button class="menu-item" data-toast="Paused: ${x.toLowerCase()} (mock)" data-icon="pause">${ic('pause')}${x}</button>`).join('')}
              <a class="menu-item" href="14-automation.html">${ic('workflow')}Automation rules</a>
            </div>
          </div>
          <a class="btn btn-primary btn-sm hide-m" href="10-editor.html">${ic('plus', 'ic-16')}Create</a>
          <div style="position:relative">
            <button class="btn btn-quiet btn-icon btn-sm" data-open="notif-pop" aria-label="Notifications" style="position:relative">${ic('bell')}<span style="position:absolute;top:6px;right:7px;width:7px;height:7px;border-radius:50%;background:var(--brand);box-shadow:0 0 0 2px var(--paper)"></span></button>
            <div class="popover" id="notif-pop" style="right:0;top:calc(100% + 6px);width:340px">
              <div class="row between" style="padding:6px 10px"><b class="small">Notifications</b><button class="btn btn-quiet btn-sm">Mark all read</button></div>
              ${M.notifications.map((n) => `<div class="menu-item"><span class="badge ${n.tone}" style="width:28px;height:28px;padding:0;justify-content:center">${ic(n.ic, 'ic-16')}</span><span class="grow small">${n.text}</span><span class="micro muted">${n.at}</span></div>`).join('')}
            </div>
          </div>
          <div style="position:relative" class="hide-m">
            <button class="btn btn-quiet btn-sm" data-open="lang-pop" title="Language and region">${ic('globe', 'ic-16')}${M.workspace.defaultLanguage.toUpperCase()}</button>
            <div class="popover" id="lang-pop" style="right:0;top:calc(100% + 6px);width:290px">
              <div class="small muted" style="padding:6px 10px">Interface language</div>
              ${M.languages.filter((l) => l.ui).map((l) => `<div class="menu-item"><span class="grow">${l.native}</span>${ic('check', 'ic-16')}</div>`).join('')}
              <div class="micro muted" style="padding:0 10px 6px">More interface languages come later.</div>
              <hr style="margin:6px 0">
              <div class="small muted" style="padding:6px 10px">Caption languages</div>
              <div class="menu-item"><span class="grow">${captionLangs().map((l) => l.native).join(' · ')}</span><span class="micro muted">default ${lang(M.workspace.defaultLanguage).name}</span></div>
              <div class="menu-item">${ic('map-pin', 'ic-16')}<span class="grow small">${region().country} · ${region().currency} · ${region().tzLabel}</span></div>
              <a class="menu-item" href="18-settings.html?tab=region">${ic('settings-2')}Region and languages</a>
            </div>
          </div>
          <button class="btn btn-quiet btn-icon btn-sm hide-m" data-theme-toggle aria-label="Theme">${ic('moon')}</button>
        </header>
      </div>`;
    main.parentNode.insertBefore(app, main);
    $('.main', app).appendChild(main);
    // bottom nav (mobile)
    const bn = document.createElement('nav'); bn.className = 'bottom-nav';
    const tab = (id, label, icon, cnt) => `<a href="${id}.html" class="${id === active ? 'is-on' : ''}">${ic(icon)}${label}${cnt ? `<b class="count">${cnt}</b>` : ''}</a>`;
    bn.innerHTML = tab('05-home', 'Home', 'house') + tab('08-calendar', 'Calendar', 'calendar-days') + `<a href="10-editor.html" aria-label="Create"><span class="create">${ic('plus')}</span></a>` + tab('12-approvals', 'Approvals', 'inbox', counts.approvals) + `<a href="#" data-open="more-sheet">${ic('menu')}More</a>`;
    document.body.appendChild(bn);
    const sheet = document.createElement('div'); sheet.className = 'drawer'; sheet.id = 'more-sheet';
    sheet.innerHTML = `<div class="drawer-head"><b>All pages</b><button class="btn btn-quiet btn-icon btn-sm" data-close>${ic('x')}</button></div><div class="drawer-body" style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${NAV.flatMap((g) => g[1]).concat(FOOT).concat([['20-agency', 'All clients', 'layout-grid']]).map(([id, l, i]) => `<a class="nav-item ${id === active ? 'is-on' : ''}" href="${id}.html">${ic(i)}<span>${l}</span></a>`).join('')}</div>`;
    document.body.appendChild(sheet);
    $('[data-theme-toggle]').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  }

  /* ================= scroll reveal + counters ================= */
  function reveal() {
    const els = $$('.reveal'); if (!els.length) return;
    if (qs.get('shot') || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('is-in')); return; }
    const io = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach((e) => io.observe(e));
  }
  function counters() {
    $$('[data-count]').forEach((el) => { const to = parseFloat(el.dataset.count), dec = (el.dataset.count.split('.')[1] || '').length, pre = el.dataset.pre || '', suf = el.dataset.suf || '';
      if (qs.get('shot')) { el.textContent = pre + to.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf; return; }
      const t0 = performance.now(), dur = 900; const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = pre + (to * e).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf; if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); });
  }
  const icons = () => { if (window.lucide) window.lucide.createIcons({ attrs: { 'stroke-width': 1.75 } }); };

  /* ================= boot ================= */
  setTheme(qs.get('theme') || LS.get('theme', 'light'));
  applyBrand(qs.get('brand') ? '#' + qs.get('brand').replace('#', '') : LS.get('brand', HONEY));
  function boot() {
    document.body.dataset.state = qs.get('state') || 'default';
    toolbar();
    setTheme(document.documentElement.dataset.theme);
    applyBrand(LS.get('brand', HONEY));
    noteEvents();
    setNotes(qs.get('notes') != null ? qs.get('notes') === '1' : LS.get('mnotes', false));
    setState(document.body.dataset.state);
    icons(); reveal(); counters();
    document.documentElement.classList.add('wf-ready');
  }

  window.WF = { M, LS, qs, $, $$, esc, PAGES, here, ic, icons, money, planMoney, num, region, lang, captionLangs, caption, time, day, when, plat, enabledPlatforms, product, post, posts, store,
    STATUS, statusBadge, rlabel, pf, pfStack, fmt, FORMAT, avatar, ring, productImg, graphicImg, postImg, thumb, postCard, spark, tracker, lineChart, bars, donut, heatmap,
    open, close, closeAll, toast, mountShell, boot, reveal, counters, mix, applyBrand, setTheme, setState };
  // pages call WF.mountShell('xx-page') (app pages) and render, then WF.boot()
})();
