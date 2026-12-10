/* Sixxo shared site script: product catalogue, cart (saved on this device), header with burger menu
   and cart icon, cart drawer, secret-gift progress bar with confetti, WhatsApp / "Sam" chat widget, footer.
   Load it in <head> on every page: data is ready at once, the DOM parts mount when the page is parsed. */
(function () {
  'use strict';

  /* ==== CONFIG — edit here ==== */
  const SIXXO = (window.SIXXO = {
    brand: 'Sixxo',
    currency: '£', // keep in sync with CURRENCY in src/worker.js
    whatsapp: '447414164435', // international format, digits only (for wa.me links)
    whatsappDisplay: '+44 7414 164435',
    assistantName: 'Sam – Brand Owner',
    chatEndpoint: '/api/chat',
    /* Defaults. The owner can change names, prices, shipping and texts live at /admin;
       those values arrive in window.SIXXO_SETTINGS (served by the worker at /assets/settings.js).
       Prices here are for display only: the worker uses the same settings to charge at checkout. */
    products: [
      { id: 'p1', name: '01 Tee — Camo', price: 49, was: 79, sizes: ['XS', 'S', 'M', 'L', 'XL'], kind: 'tee', img: '/assets/products/camo' },
      { id: 'p2', name: '01 Tee — Washed Black', price: 49, was: 79, sizes: ['XS', 'S', 'M', 'L', 'XL'], kind: 'tee', img: '/assets/products/washed' },
      { id: 'p3', name: '01 Tee — Black / Red Stitch', price: 49, was: 79, sizes: ['XS', 'S', 'M', 'L', 'XL'], kind: 'tee', img: '/assets/products/redstitch' },
      { id: 'p4', name: 'Sixxo Sticker Pack (Test item)', price: 0, was: 0, sizes: ['One size'], kind: 'test',
        blurb: 'Free test item. Use it to run a real order through checkout.' }
    ],
    shipping: { std: 4.99, exp: 9.99, pri: 14.99 },
    insurance: 2.49,
    texts: {
      ribbon: 'Limited stock — offer ends in',
      timerMinutes: 30,
      tagline: 'Malaysia · Singapore · Worldwide',
      giftTitle: 'Secret gift unlocked!',
      giftBody: 'A free surprise is packed with your order. No code needed.',
      giftLockedTitle: 'Unlock a free secret gift',
      giftLockedBody: 'Add any item and we’ll slip a surprise into your order.',
      chatGreeting: 'Hey, welcome to Sixxo! 👋 Ask me anything about sizing, delivery, returns or your secret gift.'
    }
  });
  (function applySettings(o) {
    if (!o || typeof o !== 'object') return;
    const P = o.products || {};
    SIXXO.products = SIXXO.products.map((p) => {
      const x = P[p.id] || {};
      return Object.assign({}, p, typeof x.name === 'string' && x.name.trim() ? { name: x.name.trim() } : {},
        Number.isFinite(x.price) ? { price: x.price } : {}, Number.isFinite(x.was) ? { was: x.was } : {}, { hidden: !!x.hidden });
    }).filter((p) => !p.hidden);
    if (o.shipping) ['std', 'exp', 'pri'].forEach((k) => { if (Number.isFinite(o.shipping[k])) SIXXO.shipping[k] = o.shipping[k]; });
    if (Number.isFinite(o.insurance)) SIXXO.insurance = o.insurance;
    if (o.texts) Object.keys(SIXXO.texts).forEach((k) => { const v = o.texts[k]; if (v !== undefined && v !== '' && v !== null) SIXXO.texts[k] = v; });
  })(window.SIXXO_SETTINGS);
  SIXXO.imgThumb = (p) => (p.img ? p.img + '-360.webp' : '');

  const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => SIXXO.currency + Number(n || 0).toFixed(2);
  const product = (id) => SIXXO.products.find((p) => p.id === id);
  const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const thumbHTML = (p) => '<div class="sx-thumb' + (p.img ? ' img' : '') + '">' + (p.img ? '<img src="' + SIXXO.imgThumb(p) + '" alt="" loading="lazy" decoding="async" width="360" height="360">' : (p.kind === 'test' ? 'Test' : 'Item')) + '</div>';
  SIXXO.thumbHTML = thumbHTML;
  SIXXO.money = money; SIXXO.product = product; SIXXO.esc = esc;

  /* ==== CART (localStorage, this device only) ==== */
  const CKEY = 'sixxo-cart-v1';
  const MAXQ = 10, MAXLINES = 10;
  function read() {
    try {
      const a = JSON.parse(localStorage.getItem(CKEY) || '[]');
      return (Array.isArray(a) ? a : []).filter((l) => { const p = product(l.id); return p && p.sizes.includes(l.size); })
        .map((l) => ({ id: l.id, size: l.size, qty: Math.max(1, Math.min(MAXQ, l.qty | 0 || 1)) })).slice(0, MAXLINES);
    } catch (e) { return []; }
  }
  let items = read();
  const cart = (SIXXO.cart = {
    items: () => items.map((l) => Object.assign({}, l)),
    lines: () => items.map((l, i) => { const p = product(l.id); return { i, id: l.id, size: l.size, qty: l.qty, product: p, total: p.price * l.qty }; }),
    count: () => items.reduce((n, l) => n + l.qty, 0),
    subtotal: () => items.reduce((n, l) => n + product(l.id).price * l.qty, 0),
    add(id, size, qty = 1) {
      const p = product(id); if (!p) return;
      if (!p.sizes.includes(size)) size = p.sizes.includes('M') ? 'M' : p.sizes[0];
      const l = items.find((x) => x.id === id && x.size === size);
      if (l) l.qty = Math.min(MAXQ, l.qty + qty);
      else if (items.length < MAXLINES) items.push({ id, size, qty: Math.min(MAXQ, qty) });
      commit();
    },
    setQty(i, q) { if (!items[i]) return; if (q < 1) items.splice(i, 1); else items[i].qty = Math.min(MAXQ, q); commit(); },
    remove(i) { items.splice(i, 1); commit(); },
    clear() { items = []; commit(); }
  });
  let lastCount = cart.count();
  function commit() {
    try { localStorage.setItem(CKEY, JSON.stringify(items)); } catch (e) {}
    const n = cart.count(), unlocked = lastCount === 0 && n > 0;
    lastCount = n;
    renderCartUI(unlocked);
    document.dispatchEvent(new CustomEvent('sixxo:cart', { detail: { count: n, unlocked } }));
    if (unlocked) celebrate();
  }
  /* Another tab changed the cart */
  window.addEventListener('storage', (e) => { if (e.key === CKEY) { items = read(); lastCount = cart.count(); renderCartUI(false); document.dispatchEvent(new CustomEvent('sixxo:cart', { detail: { count: lastCount } })); } });

  /* ==== SECRET GIFT PROGRESS BAR ==== */
  SIXXO.giftHTML = function () {
    const won = cart.count() > 0;
    return '<div class="sx-gift' + (won ? ' won' : '') + '" role="status" aria-live="polite">' +
      '<div class="gtop"><div class="gico" aria-hidden="true">🎁</div><div class="gtxt">' +
      (won ? '<b>' + esc(SIXXO.texts.giftTitle) + '</b><small>' + esc(SIXXO.texts.giftBody) + '</small>'
           : '<b>' + esc(SIXXO.texts.giftLockedTitle) + '</b><small>' + esc(SIXXO.texts.giftLockedBody) + '</small>') +
      '</div></div><div class="gbar"><div class="gfill" data-fill="' + (won ? 100 : 4) + '"></div></div>' +
      '<div class="gsteps"><span>' + (won ? '✓ Item added' : 'Add 1 item') + '</span><span>' + (won ? 'Gift unlocked 🎉' : 'Secret gift 🔒') + '</span></div></div>';
  };
  function paintGifts(animate) {
    $$('[data-gift]').forEach((host) => {
      host.innerHTML = SIXXO.giftHTML();
      const f = $('.gfill', host);
      if (!f) return;
      if (animate) requestAnimationFrame(() => requestAnimationFrame(() => (f.style.width = f.dataset.fill + '%')));
      else { f.style.transition = 'none'; f.style.width = f.dataset.fill + '%'; }
    });
  }
  SIXXO.paintGifts = paintGifts;

  /* Confetti: small, dependency-free canvas burst */
  function celebrate() {
    if (reduceMotion()) return;
    const c = document.createElement('canvas'); c.className = 'sx-confetti'; c.setAttribute('aria-hidden', 'true');
    document.body.appendChild(c);
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = innerWidth, H = innerHeight;
    c.width = W * dpr; c.height = H * dpr; const x = c.getContext('2d'); x.scale(dpr, dpr);
    const g = $('.sx-drawer.on [data-gift] .gico') || $('[data-gift] .gico');
    const r = g ? g.getBoundingClientRect() : { left: W / 2, top: H / 3, width: 0, height: 0 };
    const ox = r.left + r.width / 2, oy = r.top + r.height / 2;
    const cols = ['#f2c14e', '#ffd978', '#25d366', '#ef2d2d', '#ffffff', '#2f6fed', '#e0a526'];
    const P = Array.from({ length: 160 }, (_, i) => {
      const a = Math.random() * Math.PI * 2, s = 4 + Math.random() * 9;
      return { x: ox, y: oy, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 6, w: 5 + Math.random() * 6, h: 3 + Math.random() * 5,
        r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: cols[i % cols.length], round: Math.random() < 0.3 };
    });
    const t0 = performance.now();
    (function frame(t) {
      const k = (t - t0) / 2400; x.clearRect(0, 0, W, H);
      P.forEach((p) => {
        p.vy += 0.28; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        x.save(); x.globalAlpha = Math.max(0, 1 - k * k); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c;
        if (p.round) { x.beginPath(); x.arc(0, 0, p.w / 2.4, 0, 7); x.fill(); } else x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        x.restore();
      });
      if (k < 1) requestAnimationFrame(frame); else c.remove();
    })(t0);
  }
  SIXXO.celebrate = celebrate;

  /* ==== ICONS ==== */
  const I = {
    burger: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 8h14l-1.2 12H6.2L5 8Z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    wa: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16.04 3C9.4 3 4 8.36 4 14.96c0 2.3.66 4.45 1.8 6.27L4 29l7.98-2.08a12.1 12.1 0 0 0 4.06.7C22.67 27.62 28 22.26 28 15.66 28 9.06 22.67 3 16.04 3Zm0 22.4c-1.27 0-2.5-.24-3.66-.7l-.26-.1-4.73 1.24 1.27-4.6-.17-.27a9.9 9.9 0 0 1-1.6-5.4c0-5.47 4.47-9.93 9.97-9.93 5.47 0 9.92 4.46 9.92 9.93 0 5.48-4.47 9.84-9.74 9.84Zm5.46-7.43c-.3-.15-1.77-.87-2.04-.97-.28-.1-.48-.15-.68.15-.2.3-.78.97-.96 1.17-.18.2-.35.22-.65.07-.3-.15-1.27-.47-2.42-1.49-.9-.8-1.5-1.78-1.67-2.08-.18-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.58c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.3 1.27.49 1.7.62.71.23 1.36.2 1.88.12.57-.09 1.77-.72 2.02-1.42.25-.7.25-1.3.17-1.42-.07-.13-.27-.2-.57-.35Z"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6l.1 6.5L15 12 3.5 13.9z"/></svg>'
  };
  SIXXO.icons = I;

  /* ==== LINKS ==== */
  const NAV = [['/home', 'Home'], ['/shop', 'Shop'], ['/cart', 'Cart'], ['/tracking', 'Track order'], ['/contact', 'Contact us'], ['/shipping-returns', 'Shipping & Returns']];
  const POLICIES = [['/policies/refund-policy', 'Refund policy'], ['/policies/privacy-policy', 'Privacy policy'],
    ['/policies/terms-of-service', 'Terms of service'], ['/policies/shipping-policy', 'Shipping policy']];
  SIXXO.policies = POLICIES;
  const here = () => (location.pathname.replace(/\.html$/, '').replace(/\/+$/, '') || '/home');
  SIXXO.waLink = (text) => 'https://wa.me/' + SIXXO.whatsapp + (text ? '?text=' + encodeURIComponent(text) : '');

  /* ==== CHROME (header, drawers, footer, chat) ==== */
  function mountChrome() {
    const b = document.body;
    /* Header: burger left, logo centre, cart right. Sticky so both buttons are always visible. */
    const top = document.createElement('div'); top.className = 'sx-top';
    top.innerHTML = '<div class="sx-headwrap"><header class="sx-head">' +
      '<button class="sx-ib" data-sx="menu" aria-label="Open menu" aria-controls="sx-menu" aria-expanded="false">' + I.burger + '</button>' +
      '<a class="sx-brand" href="/home" aria-label="Sixxo home"><span class="sx-mark" aria-hidden="true"></span></a>' +
      '<button class="sx-ib" data-sx="cart" aria-label="Open cart" aria-controls="sx-cart" aria-expanded="false">' + I.bag +
      '<span class="sx-count" data-sx-count hidden>0</span></button></header></div>';
    const ribbon = $('.ribbon'); if (ribbon) top.insertBefore(ribbon, top.firstChild);
    b.insertBefore(top, b.firstChild);

    const cur = here();
    const navHTML = NAV.map(([h, t]) => '<a href="' + h + '"' + (cur === h ? ' aria-current="page"' : '') + '>' + t + '</a>').join('');
    const polHTML = POLICIES.map(([h, t]) => '<a href="' + h + '">' + t + '</a>').join('');
    b.insertAdjacentHTML('beforeend',
      '<div class="sx-scrim" data-sx="close"></div>' +
      '<aside class="sx-drawer left" id="sx-menu" role="dialog" aria-modal="true" aria-label="Menu" inert>' +
        '<div class="sx-dhead"><span class="sx-brand"><span class="sx-mark" aria-hidden="true"></span></span><button class="sx-ib" data-sx="close" aria-label="Close menu">' + I.close + '</button></div>' +
        '<div class="sx-dbody"><nav class="sx-nav" aria-label="Main">' + navHTML + '</nav>' +
        '<details class="sx-help"><summary>Help</summary><nav class="sx-nav small" aria-label="Help">' +
          '<a href="/tracking">Track your order</a><a href="/shipping-returns">Shipping &amp; Returns</a>' + polHTML + '<a href="/contact">Contact us</a></nav></details>' +
        '<a class="sx-btn wa" href="' + SIXXO.waLink('Hi Sixxo 👋') + '" target="_blank" rel="noopener">' + I.wa.replace('<svg', '<svg width="22" height="22"') + ' WhatsApp ' + SIXXO.whatsappDisplay + '</a></div>' +
      '</aside>' +
      '<aside class="sx-drawer right" id="sx-cart" role="dialog" aria-modal="true" aria-label="Cart" inert>' +
        '<div class="sx-dhead"><span>Your cart <span data-sx-count-text></span></span><button class="sx-ib" data-sx="close" aria-label="Close cart">' + I.close + '</button></div>' +
        '<div class="sx-dbody"><div data-gift></div><div data-sx-lines></div></div>' +
        '<div class="sx-dfoot" data-sx-foot></div>' +
      '</aside>');

    if (!b.hasAttribute('data-no-footer')) {
      const f = document.createElement('footer'); f.className = 'sx-foot';
      f.innerHTML = '<nav aria-label="Footer">' + NAV.filter((n) => n[0] !== '/cart').map(([h, t]) => '<a href="' + h + '">' + t + '</a>').join('') + '</nav>' +
        '<nav aria-label="Policies">' + polHTML + '</nav>' +
        '<div>© ' + new Date().getFullYear() + ' Sixxo · Malaysia · Singapore · UK · US · EU · Secure checkout by Whop</div>';
      b.appendChild(f);
    }
    $$('[data-text]').forEach((el) => { const v = SIXXO.texts[el.dataset.text]; if (v) el.textContent = v; });
    mountChat();
    renderCartUI(false);
  }

  let opened = null, lastFocus = null;
  function openDrawer(id) {
    closeDrawer(true);
    const d = $('#' + id); if (!d) return;
    lastFocus = document.activeElement; opened = d;
    d.removeAttribute('inert'); d.classList.add('on'); $('.sx-scrim').classList.add('on'); document.documentElement.classList.add('sx-lock');
    $$('[aria-controls="' + id + '"]').forEach((x) => x.setAttribute('aria-expanded', 'true'));
    if (id === 'sx-cart') { paintGifts(true); recLast = 0; if (!recRAF) recRAF = requestAnimationFrame(stepRecs); }
    setTimeout(() => { const f = $('[data-sx="close"].sx-ib', d); f && f.focus(); }, 50);
  }
  function closeDrawer(silent) {
    if (!opened) return;
    const id = opened.id; opened.classList.remove('on'); opened.setAttribute('inert', '');
    $('.sx-scrim').classList.remove('on'); document.documentElement.classList.remove('sx-lock');
    $$('[aria-controls="' + id + '"]').forEach((x) => x.setAttribute('aria-expanded', 'false'));
    opened = null; if (!silent && lastFocus && lastFocus.focus) lastFocus.focus();
  }
  SIXXO.openCart = () => openDrawer('sx-cart');
  SIXXO.openMenu = () => openDrawer('sx-menu');
  SIXXO.closeDrawer = () => closeDrawer();

  function lineHTML(l) {
    const p = l.product;
    return '<div class="sx-line">' + thumbHTML(p) +
      '<div><b>' + esc(p.name) + '</b><small>' + (p.sizes.length > 1 ? 'Size ' + esc(l.size) : esc(l.size)) + ' · ' + money(p.price) + '</small><br>' +
      '<span class="sx-qty"><button data-q="-1" data-i="' + l.i + '" aria-label="Decrease quantity">−</button><span aria-live="polite">' + l.qty + '</span>' +
      '<button data-q="1" data-i="' + l.i + '" aria-label="Increase quantity">+</button></span> ' +
      '<button class="sx-rm" data-rm="' + l.i + '">Remove</button></div>' +
      '<div class="sx-lp">' + money(l.total) + '</div></div>';
  }
  SIXXO.lineHTML = lineHTML;
  function renderCartUI(animateGift) {
    const n = cart.count();
    $$('[data-sx-count]').forEach((c) => { c.hidden = !n; if (c.textContent !== String(n)) { c.textContent = n; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); } });
    $$('[data-sx-count-text]').forEach((c) => (c.textContent = n ? '(' + n + ')' : ''));
    const L = $('[data-sx-lines]');
    if (L) {
      const lines = cart.lines();
      L.innerHTML = lines.length ? lines.map(lineHTML).join('')
        : '<div class="sx-empty"><p>Your cart is empty.</p><a class="sx-btn alt" href="/shop">Shop the collection</a></div>';
      $('[data-sx-foot]').innerHTML = lines.length ?
        recsHTML() +
        '<div class="sx-row tot"><span>Subtotal</span><span>' + money(cart.subtotal()) + '</span></div>' +
        '<div class="sx-giftline"><span class="sx-giftbox" aria-hidden="true"><i class="lid"></i><i class="box"></i><i class="sp s1">✦</i><i class="sp s2">✦</i><i class="sp s3">✦</i></span>' +
          '<span>Secret gift included free · shipping chosen at checkout</span></div>' +
        '<a class="sx-btn" href="/shop#checkout" data-sx="checkout">Checkout</a>' +
        '<a class="sx-btn alt" href="/cart">View cart</a>' : '';
    }
    paintGifts(animateGift);
    startRecs();
  }
  SIXXO.renderCartUI = renderCartUI;

  /* ==== CART RECOMMENDATIONS (auto-swiping strip above the subtotal) ====
     Glides on its own; stops the moment the shopper touches, drags, scrolls or hovers it,
     and starts again 2.5 s after they let go. */
  function recsHTML() {
    const inCart = new Set(items.map((l) => l.id));
    let recs = SIXXO.products.filter((p) => p.kind !== 'test' && !inCart.has(p.id));
    if (!recs.length) recs = SIXXO.products.filter((p) => p.kind !== 'test');
    const card = (p, dup) => '<div class="sx-rec"' + (dup ? ' aria-hidden="true"' : '') + '>' + thumbHTML(p) + '<div class="ri"><b>' + esc(p.name) + '</b>' +
      '<small>' + money(p.price) + (p.was ? ' <s>' + money(p.was) + '</s>' : '') + '</small>' +
      '<span class="rr"><select aria-label="Size for ' + esc(p.name) + '"' + (dup ? ' tabindex="-1"' : '') + '>' + p.sizes.map((z) => '<option' + (z === 'M' ? ' selected' : '') + '>' + esc(z) + '</option>').join('') + '</select>' +
      '<button data-rec-add="' + p.id + '"' + (dup ? ' tabindex="-1"' : '') + '>+ Add</button></span></div></div>';
    /* The list is repeated so the strip can loop without a visible jump */
    const loop = recs.length > 1;
    return '<div class="sx-recs"><div class="sx-recs-h">You might also like</div><div class="sx-recs-track" data-recs>' +
      recs.map((p) => card(p, false)).join('') + (loop ? recs.map((p) => card(p, true)).join('') : '') + '</div></div>';
  }
  let recPos = 0, recHold = 0, recRAF = 0, recLast = 0;
  const RECS_SPEED = 22; // pixels per second
  function startRecs() {
    const t = $('[data-recs]'); if (!t) return;
    t.scrollLeft = recPos;
    const hold = () => { recHold = Infinity; };
    const release = () => { recPos = t.scrollLeft; recHold = performance.now() + 2500; };
    t.addEventListener('pointerdown', hold); t.addEventListener('touchstart', hold, { passive: true });
    t.addEventListener('pointerup', release); t.addEventListener('touchend', release); t.addEventListener('pointercancel', release);
    t.addEventListener('mouseenter', hold); t.addEventListener('mouseleave', release);
    t.addEventListener('focusin', hold); t.addEventListener('focusout', release);
    t.addEventListener('wheel', () => { recHold = performance.now() + 2500; recPos = t.scrollLeft; }, { passive: true });
    t.addEventListener('scroll', () => { if (recHold > performance.now()) recPos = t.scrollLeft; }, { passive: true });
    let drag = null;
    t.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('select')) return;
      drag = { x: e.clientX, left: t.scrollLeft, moved: false, id: e.pointerId };
    });
    t.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) > 4) { drag.moved = true; t.classList.add('dragging'); try { t.setPointerCapture(drag.id); } catch (er) {} }
      if (drag.moved) { let L = drag.left - dx; const half = t.scrollWidth / 2; if (t.children.length > 1) { if (L < 0) { L += half; drag.left += half; } if (L >= half) { L -= half; drag.left -= half; } } t.scrollLeft = L; recPos = L; }
    });
    const endDrag = (e) => {
      if (!drag) return;
      if (drag.moved) { t.classList.remove('dragging'); const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; t.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => t.removeEventListener('click', stop, true), 0); }
      drag = null; release();
    };
    t.addEventListener('pointerup', endDrag); t.addEventListener('pointercancel', endDrag); t.addEventListener('lostpointercapture', endDrag);
    if (!recRAF) recRAF = requestAnimationFrame(stepRecs);
  }
  function stepRecs(now) {
    recRAF = 0;
    const t = $('#sx-cart.on [data-recs]');
    if (t) {
      const dt = Math.min(64, now - (recLast || now)); recLast = now;
      const half = t.scrollWidth / 2;
      if (!reduceMotion() && now > recHold && t.scrollWidth > t.clientWidth + 4 && t.children.length > 1) {
        recPos += RECS_SPEED * dt / 1000;
        if (recPos >= half) recPos -= half;
        t.scrollLeft = recPos;
      } else if (recPos >= half && half > 0) { recPos -= half; t.scrollLeft = recPos; }
      recRAF = requestAnimationFrame(stepRecs);
    } else recLast = 0;
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rec-add]'); if (!b) return;
    const sel = b.parentNode.querySelector('select');
    cart.add(b.dataset.recAdd, sel ? sel.value : undefined);
  });

  /* ==== CHAT WIDGET (WhatsApp + "Sam" assistant) ==== */
  const HKEY = 'sixxo-chat-v1';
  let hist = [], chatSince = 0, pollT = 0;
  const sid = (() => { try { let v = sessionStorage.getItem('sixxo-chat-sid'); if (!v) { v = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, '').slice(0, 24); sessionStorage.setItem('sixxo-chat-sid', v); } return v; } catch (e) { return 'anon'; } })();
  try { chatSince = +sessionStorage.getItem('sixxo-chat-since') || 0; } catch (e) {}
  try { hist = JSON.parse(sessionStorage.getItem(HKEY) || '[]'); if (!Array.isArray(hist)) hist = []; } catch (e) { hist = []; }
  function mountChat() {
    const seen = (() => { try { return sessionStorage.getItem('sixxo-chat-seen') === '1'; } catch (e) { return false; } })();
    document.body.insertAdjacentHTML('beforeend',
      '<button class="sx-fab" data-sx="chat" aria-label="Chat with Sixxo on WhatsApp" aria-controls="sx-chat" aria-expanded="false">' + I.wa +
        '<span class="dot" aria-hidden="true"' + (seen ? ' hidden' : '') + '>1</span></button>' +
      '<section class="sx-chat" id="sx-chat" role="dialog" aria-label="Chat with Sixxo" inert>' +
        '<div class="sx-chead"><button data-sx="chat-back" aria-label="Back" hidden>‹</button><div class="sx-av"><span class="sx-mark" aria-hidden="true"></span></div>' +
        '<div class="who"><b data-chat-title>Sixxo</b><small data-chat-sub>Online · ' + SIXXO.whatsappDisplay + '</small></div>' +
        '<button data-sx="chat-close" aria-label="Close chat">×</button></div>' +
        '<div class="sx-cbody" data-chat-body aria-live="polite"></div>' +
        '<form class="sx-cform" data-chat-form hidden><input name="m" maxlength="500" autocomplete="off" placeholder="Type a message…" aria-label="Message"><button aria-label="Send">' + I.send + '</button></form>' +
        '<div class="sx-cfoot" data-chat-foot></div>' +
      '</section>');
    showChatHome();
    schedulePoll(4000);
  }
  let chatMode = 'home';
  function chatBody() { return $('[data-chat-body]'); }
  function bubble(who, text, cls) {
    const d = document.createElement('div'); d.className = 'sx-msg ' + who + (cls ? ' ' + cls : ''); d.textContent = text;
    chatBody().appendChild(d); chatBody().scrollTop = 1e6; return d;
  }
  function showChatHome() {
    chatMode = 'home';
    $('[data-chat-title]').textContent = 'Sixxo';
    $('[data-chat-sub]').textContent = 'Online · ' + SIXXO.whatsappDisplay;
    $('[data-sx="chat-back"]').hidden = true; $('[data-chat-form]').hidden = true;
    const body = chatBody(); body.innerHTML = '';
    bubble('them', 'Hey 👋 Thanks for visiting Sixxo. How would you like to chat?');
    const o = document.createElement('div'); o.className = 'sx-opts';
    o.innerHTML =
      '<a class="sx-opt" href="' + SIXXO.waLink('Hi Sixxo 👋 I have a question: ') + '" target="_blank" rel="noopener" data-sx="wa-open">' +
        '<span class="ic">' + I.wa.replace('<svg', '<svg width="20" height="20"') + '</span><span>Message us on WhatsApp<small>Opens WhatsApp chat with ' + SIXXO.whatsappDisplay + '</small></span></a>' +
      '<button class="sx-opt" data-sx="chat-sam"><span class="ic sam"><span class="sx-mark" style="height:20px" aria-hidden="true"></span></span>' +
        '<span>Chat with ' + esc(SIXXO.assistantName) + '<small>Owner online · sizing, delivery and returns</small></span></button>';
    body.appendChild(o);
    $('[data-chat-foot]').innerHTML = 'Replies on WhatsApp come from the Sixxo team.';
  }
  function waSummary() {
    const mine = hist.filter((m) => m.role === 'user').slice(-3).map((m) => '• ' + m.content).join('\n');
    return 'Hi Sixxo 👋' + (mine ? ' I was chatting with your assistant:\n' + mine + '\n' : ' ') + 'Can you help?';
  }
  function showSam() {
    chatMode = 'sam';
    $('[data-chat-title]').textContent = SIXXO.assistantName;
    $('[data-chat-sub]').textContent = 'Owner online';
    $('[data-sx="chat-back"]').hidden = false; $('[data-chat-form]').hidden = false;
    const body = chatBody(); body.innerHTML = '';
    bubble('them', SIXXO.texts.chatGreeting);
    hist.forEach((m) => bubble(m.role === 'user' ? 'me' : 'them', m.content, m.owner ? 'owner' : ''));
    if (!hist.length) {
      const q = document.createElement('div'); q.className = 'sx-opts';
      q.innerHTML = ['Delivery times', 'Returns', 'Sizing help', 'What’s the secret gift?'].map((t) => '<button class="sx-opt" data-chat-q="' + esc(t) + '">' + esc(t) + '</button>').join('');
      body.appendChild(q);
    }
    paintChatFoot();
    setTimeout(() => { const i = $('[data-chat-form] input'); i && innerWidth > 640 && i.focus(); }, 60);
  }
  function paintChatFoot() {
    $('[data-chat-foot]').innerHTML = 'Instant replies are automated · <a href="' + SIXXO.waLink(waSummary()) + '" target="_blank" rel="noopener">Message Sam on WhatsApp ↗</a>';
  }
  let busy = false;
  async function ask(text) {
    text = String(text || '').trim().slice(0, 500); if (!text || busy) return;
    busy = true; $$('[data-chat-q]').forEach((b) => b.closest('.sx-opts') && b.closest('.sx-opts').remove());
    bubble('me', text); hist.push({ role: 'user', content: text });
    const t = bubble('them', 'typing…', 'typing');
    let reply;
    try {
      const r = await fetch(SIXXO.chatEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid, messages: hist.slice(-10).map((m) => ({ role: m.role, content: m.content })), page: here() }) });
      const j = await r.json(); reply = j.reply;
      if (j.t) setSince(j.t);
      if (j.source === 'owner') reply = null, t.remove(); /* Sam has taken over this chat: the reply will arrive from Sam */
    } catch (e) {}
    if (t.isConnected) {
      if (!reply) reply = 'Sorry, I can’t reply right now. Tap “Message Sam on WhatsApp” below and Sam will help you there.';
      t.remove(); bubble('them', reply); hist.push({ role: 'assistant', content: reply });
    }
    saveHist(); paintChatFoot(); busy = false; schedulePoll(3000);
  }
  function saveHist() { hist = hist.slice(-30); try { sessionStorage.setItem(HKEY, JSON.stringify(hist)); } catch (e) {} }
  function setSince(t) { chatSince = Math.max(chatSince, t); try { sessionStorage.setItem('sixxo-chat-since', String(chatSince)); } catch (e) {} }
  /* Replies typed by Sam in the /admin inbox arrive here. Checks every 6 s while the chat is open, every 30 s otherwise. */
  function schedulePoll(ms) {
    clearTimeout(pollT);
    if (!hist.some((m) => m.role === 'user')) return;
    pollT = setTimeout(poll, ms || ($('#sx-chat.on') ? 6000 : 30000));
  }
  async function poll() {
    if (document.hidden) return schedulePoll();
    try {
      const j = await (await fetch(SIXXO.chatEndpoint + '?sid=' + encodeURIComponent(sid) + '&since=' + chatSince)).json();
      (j.messages || []).forEach((m) => {
        setSince(m.t); hist.push({ role: 'assistant', content: m.content, owner: true });
        if (chatMode === 'sam' && $('#sx-chat.on')) bubble('them', m.content, 'owner');
        else { const d = $('.sx-fab .dot'); if (d) d.hidden = false; }
      });
      if ((j.messages || []).length) saveHist();
    } catch (e) {}
    schedulePoll();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedulePoll(1000); });
  function toggleChat(force) {
    const c = $('#sx-chat'), on = force !== undefined ? force : !c.classList.contains('on');
    c.classList.toggle('on', on); on ? c.removeAttribute('inert') : c.setAttribute('inert', '');
    $('.sx-fab').setAttribute('aria-expanded', String(on));
    if (on) { $('.sx-fab .dot').hidden = true; try { sessionStorage.setItem('sixxo-chat-seen', '1'); } catch (e) {} if (hist.length && chatMode !== 'sam') showSam(); }
    schedulePoll(on ? 1500 : 0);
  }
  SIXXO.openChat = (mode) => { toggleChat(true); if (mode === 'sam') showSam(); else if (chatMode !== 'home') showChatHome(); };

  /* ==== EVENTS ==== */
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-sx]'), q = e.target.closest('[data-q]'), rm = e.target.closest('[data-rm]'), cq = e.target.closest('[data-chat-q]');
    if (q) { const i = +q.dataset.i; cart.setQty(i, items[i].qty + +q.dataset.q); return; }
    if (rm) { cart.remove(+rm.dataset.rm); return; }
    if (cq) { ask(cq.dataset.chatQ); return; }
    if (!a) return;
    const k = a.dataset.sx;
    if (k === 'menu') openDrawer('sx-menu');
    else if (k === 'cart') openDrawer('sx-cart');
    else if (k === 'close') closeDrawer();
    else if (k === 'checkout') closeDrawer(true); /* link continues to /shop#checkout */
    else if (k === 'chat') toggleChat();
    else if (k === 'chat-close') toggleChat(false);
    else if (k === 'chat-sam' || k === 'open-sam') { e.preventDefault(); SIXXO.openChat('sam'); }
    else if (k === 'chat-back') showChatHome();
    else if (k === 'open-chat') { e.preventDefault(); SIXXO.openChat(); }
  });
  document.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-chat-form]')) return;
    e.preventDefault(); const i = e.target.elements.m; ask(i.value); i.value = '';
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (opened) closeDrawer(); else if ($('#sx-chat.on')) { toggleChat(false); $('.sx-fab').focus(); }
  });


  /* ==== SMOOTH FEEL ====
     1) Press feedback + ripple on buttons (pointer down, so it responds instantly on phones).
     2) Mouse-wheel smoothing on desktop: wheel notches glide instead of jumping. Trackpads, touch,
        inner scroll areas (cart, chat, menus) and pop-ups keep the browser's own scrolling. */
  (function () {
    var rm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var SEL = '.btn,.chip,.sx-btn,.sx-ib,.sg-open';
    document.addEventListener('pointerdown', function (e) {
      var b = e.target.closest && e.target.closest(SEL);
      if (!b || b.disabled || rm) return;
      b.classList.add('sx-press');
      var lift = function () { b.classList.remove('sx-press'); window.removeEventListener('pointerup', lift); window.removeEventListener('pointercancel', lift); };
      window.addEventListener('pointerup', lift); window.addEventListener('pointercancel', lift);
      var cs = getComputedStyle(b);
      if (cs.position === 'static') b.style.position = 'relative';
      if (cs.overflow !== 'hidden') b.style.overflow = 'hidden';
      var r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2, s = document.createElement('span');
      s.className = 'sx-ripple'; s.style.width = s.style.height = d + 'px';
      s.style.left = (e.clientX - r.left - d / 2) + 'px'; s.style.top = (e.clientY - r.top - d / 2) + 'px';
      b.appendChild(s); setTimeout(function () { s.remove(); }, 600);
    }, { passive: true });

    if (rm || !(window.matchMedia && matchMedia('(pointer: fine)').matches)) return;
    var target = null, raf = 0;
    function scrollableParent(el) {
      for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        var oy = getComputedStyle(el).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
      }
      return null;
    }
    function step() {
      var y = window.scrollY, d = target - y;
      if (Math.abs(d) < 0.6) { window.scrollTo(0, target); raf = 0; target = null; document.documentElement.style.scrollBehavior = ''; return; }
      window.scrollTo(0, y + d * 0.14);
      raf = requestAnimationFrame(step);
    }
    window.addEventListener('wheel', function (e) {
      if (e.ctrlKey || e.defaultPrevented || document.documentElement.classList.contains('sx-lock')) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      var dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY;
      if (e.deltaMode === 0 && Math.abs(dy) < 50) { target = null; return; } /* trackpad: leave it native */
      if (scrollableParent(e.target)) return;
      var max = document.documentElement.scrollHeight - innerHeight;
      e.preventDefault();
      document.documentElement.style.scrollBehavior = 'auto';
      target = Math.max(0, Math.min(max, (target == null ? window.scrollY : target) + dy));
      if (!raf) raf = requestAnimationFrame(step);
    }, { passive: false });
    window.addEventListener('keydown', function () { target = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } });
    window.addEventListener('mousedown', function () { target = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } });
  })();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountChrome);
  else mountChrome();
})();
