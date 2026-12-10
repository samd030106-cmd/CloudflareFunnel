// Cloudflare Worker: serves the site and creates Whop checkouts.
// Prices live HERE (server-side) so customers can't tamper with the total.
// Keep names/prices in sync with the display catalogue in public/assets/site.js.
const TEE_SIZES = ['XS', 'S', 'M', 'L', 'XL'];
// Defaults. The owner can change names, prices, shipping and texts live at /admin (saved in KV).
const PRODUCTS = {
  p1: { name: '01 Tee — Camo', price: 49, was: 79, sizes: TEE_SIZES },
  p2: { name: '01 Tee — Washed Black', price: 49, was: 79, sizes: TEE_SIZES },
  p3: { name: '01 Tee — Black / Red Stitch', price: 49, was: 79, sizes: TEE_SIZES },
  // £0.00 test item: lets you run a real order through Whop without paying. Remove when you go live.
  p4: { name: 'Sixxo Sticker Pack (Test item)', price: 0, was: 0, sizes: ['One size'] }
};
const CURRENCY = 'gbp'; // Whop currency code; the site shows £ (SIXXO.currency in site.js)
const SHIPPING = { std: 4.99, exp: 9.99, pri: 14.99 };
const INSURANCE = 2.49; // optional shipping insurance add-on (keep in sync with CONFIG.insurance in shop.html)
const EXPRESS_SHIPPING = 'std'; // shipping used for Apple/Google Pay on the shop page (keep in sync with shop.html)
const MAX_QTY = 10, MAX_LINES = 10;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

// Visit /api/checkout in a browser to confirm settings exist (never shows the values).
const handleGet = (env) =>
  json({
    ok: true,
    WHOP_API_KEY_set: !!(env.WHOP_API_KEY && env.WHOP_API_KEY.trim()),
    WHOP_COMPANY_ID_looks_right: /^biz_/.test((env.WHOP_COMPANY_ID || '').trim()),
    SITE_URL_looks_right: /^https:\/\//.test((env.SITE_URL || '').trim()),
    WHOP_PRODUCT_ID_set: !!(env.WHOP_PRODUCT_ID && env.WHOP_PRODUCT_ID.trim()),
    GEOAPIFY_KEY_set: !!(env.GEOAPIFY_KEY && env.GEOAPIFY_KEY.trim())
  });

// Address search. Uses Geoapify if GEOAPIFY_KEY is set (better accuracy); otherwise falls back to Photon.
const handleAddress = async (url, env) => {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
  const cc = (url.searchParams.get('country') || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 2);
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' };
  const out = (results) => new Response(JSON.stringify({ results }), { headers });
  if (q.length < 3) return out([]);
  const key = (env.GEOAPIFY_KEY || '').trim();
  try {
    let results = [];
    if (key) {
      const u = 'https://api.geoapify.com/v1/geocode/autocomplete?format=json&limit=6&lang=en&text=' + encodeURIComponent(q) +
        (cc ? '&filter=countrycode:' + cc : '') + '&apiKey=' + encodeURIComponent(key);
      const j = await (await fetch(u)).json();
      results = (j.results || []).map((r) => ({
        line1: r.housenumber && r.street ? r.housenumber + ' ' + r.street : (r.street || r.address_line1 || ''),
        city: r.city || r.town || r.village || r.suburb || r.county || '',
        state: r.state || r.state_code || '',
        zip: r.postcode || '',
        country: r.country || '',
        label: r.formatted || ''
      }));
    } else {
      const u = 'https://photon.komoot.io/api/?limit=10&lang=en&q=' + encodeURIComponent(q);
      const j = await (await fetch(u)).json();
      results = (j.features || []).map((f) => f.properties || {})
        .filter((p) => (p.street || p.name) && (!cc || (p.countrycode || '').toLowerCase() === cc))
        .map((p) => {
          const line1 = ((p.housenumber ? p.housenumber + ' ' : '') + (p.street || p.name)).trim();
          const city = p.city || p.town || p.village || p.county || '';
          return { line1, city, state: p.state || '', zip: p.postcode || '', country: p.country || '',
            label: [line1, city, p.state, p.postcode, p.country].filter(Boolean).join(', ') };
        });
    }
    const seen = new Set();
    results = results.filter((r) => r.line1 && !seen.has(r.label) && seen.add(r.label)).slice(0, 6);
    return out(results);
  } catch (e) {
    return out([]);
  }
};

// Cart orders send items: [{ product, size, qty }]. Express (wallet) orders send one product + size.
const readItems = (o, P = PRODUCTS) => {
  const raw = Array.isArray(o.items) ? o.items : [{ product: o.product, size: o.size, qty: 1 }];
  if (!raw.length || raw.length > MAX_LINES) return null;
  const out = [];
  for (const it of raw) {
    const p = P[it && it.product];
    const qty = Number(it && it.qty);
    if (!p || !p.sizes.includes(it.size) || !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) return null;
    out.push({ id: it.product, p, size: it.size, qty });
  }
  return out;
};

const handlePost = async (request, env) => {
  try {
    const o = await request.json().catch(() => ({}));
    const express = !!o.express;
    const shipId = express ? EXPRESS_SHIPPING : o.shipping;
    const cfg = await getConfig(env);
    const items = readItems(o, cfg.products);
    if (!items || cfg.shipping[shipId] === undefined) return json({ error: 'Invalid order' }, 400);
    if (!express && !/^\S+@\S+\.\S+$/.test(String(o.email || ''))) return json({ error: 'Invalid email' }, 400);
    const subtotal = items.reduce((n, l) => n + l.p.price * l.qty, 0);
    if (express && subtotal === 0) return json({ error: 'Free items go through the cart checkout' }, 400);
    const ship = cfg.shipping[shipId];
    const insured = o.insurance === true;

    const key = (env.WHOP_API_KEY || '').trim();
    const company = (env.WHOP_COMPANY_ID || '').trim();
    // SITE_URL is optional: without it, Whop sends buyers back to whichever address they're on (live site or preview).
    const site = (env.SITE_URL || new URL(request.url).origin).trim().replace(/\/$/, '');
    const product = (env.WHOP_PRODUCT_ID || '').trim();
    const missing = [!key && 'WHOP_API_KEY', !company && 'WHOP_COMPANY_ID'].filter(Boolean);
    if (missing.length) {
      const preview = /\.workers\.dev$/.test(new URL(request.url).hostname) && /-/.test(new URL(request.url).hostname.split('.')[0]);
      return json({ error: 'Payments are not set up yet', detail: 'Add ' + missing.join(' and ') + ' in Cloudflare → Workers → this worker → Settings → Variables and secrets' + (preview ? ' (for preview links, add them under "Previews" too).' : '.') }, 500);
    }

    const total = Math.round((subtotal + ship + (insured ? cfg.insurance : 0)) * 100) / 100;
    const summary = items.map((l) => l.p.name + ' (' + l.size + ')' + (l.qty > 1 ? ' x' + l.qty : '')).join(', ');
    const a = o.address || {};
    const r = await fetch((env.WHOP_API_BASE || 'https://api.whop.com/api/v1') + '/checkout_configurations', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        account_id: company,
        mode: 'payment',
        variant: Object.assign({
          billing_type: 'one_time',
          currency: CURRENCY,
          initial_price: total,
          title: (summary.length > 80 ? summary.slice(0, 77) + '...' : summary),
          visibility: 'hidden'
        }, product ? { product_id: product } : {}),
        redirect_url: site + '/shop',
        metadata: {
          flow: express ? 'express' : 'standard',
          items: summary.slice(0, 480),
          item_count: String(items.reduce((n, l) => n + l.qty, 0)),
          secret_gift: 'yes', // every order includes the free secret gift
          shipping_method: shipId,
          shipping_insurance: insured ? 'yes' : 'no',
          name: [o.firstName, o.lastName].filter(Boolean).map(String).join(' ').slice(0, 120),
          email: String(o.email || ''), phone: String(o.phone || ''),
          ship_to: [a.line1, a.line2, a.city, a.state, a.zip, a.country].filter(Boolean).join(', ')
        }
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) {
      const d = (j && j.error && (j.error.message || j.error)) || '';
      return json({ error: 'Could not start checkout', detail: (r.status + ' ' + (typeof d === 'string' ? d : JSON.stringify(d))).trim() }, 502);
    }
    return json({ id: j.id, url: j.purchase_url || ('https://whop.com/checkout/' + j.id + '/') });
  } catch (e) {
    return json({ error: 'Server error', detail: String((e && e.message) || e) }, 500);
  }
};

// ==== "Sam – Brand Owner" chat assistant (POST /api/chat) ====
// Free option: Cloudflare Workers AI (10,000 free "neurons" a day on the Workers Free plan, no API key needed).
// It is switched on by the "ai" binding in wrangler.jsonc. Without the binding, or if the daily free
// allowance runs out, the assistant answers common questions from the FAQ below and points to WhatsApp.
const CHAT_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
const WHATSAPP = '+44 7414 164435';
const SHOP_FACTS = `Sixxo is a streetwear brand from Malaysia and Singapore that also sells to the UK, US and EU.
Products: the 01 Tee in three colourways (Camo, Washed Black, Black / Red Stitch), £49 each (usually £79), sizes XS–XL. Boxy fit, distressed appliqué on the back, contrast stitching. Handmade in Chelsea, London by Sam Dixon from 100% organic cotton, sourced responsibly.
Delivery: 24–48 hours to Malaysia, Singapore and the UK; 3–5 days to the EU and US. Orders are dispatched the same or next working day. Tracking is emailed when the order ships.
Shipping options at checkout: Standard £4.99, Express £9.99, Priority + tracking £14.99. Optional shipping insurance £2.49 covers loss, theft and damage in transit.
Tracking: customers can check delivery progress at /tracking with their tracking number.
Secret gift: every order gets a free surprise gift packed in the parcel, unlocked as soon as anything is added to the cart. No code needed. It's a secret, so don't reveal what it is.
Returns: 14 days from delivery for unworn items with tags. Wrong or faulty items are replaced or refunded free. Refunds go back to the original payment method within 5–10 working days of the return arriving.
Sizing: regular fit; size up for an oversized look. If between sizes, message on WhatsApp for advice.
Payment: secure checkout by Whop with card, Apple Pay and Google Pay. Prices in GBP.
Contact: WhatsApp ${WHATSAPP} (https://wa.me/447414164435). Pages: /shop, /cart, /contact, /shipping-returns, /policies/refund-policy.`;
const SAM_PROMPT = `You are "Sam – Brand Owner", the automated shop assistant on the Sixxo website, speaking on behalf of Sam, who owns Sixxo.
Be warm, upbeat and brief: at most 3 short sentences, plain text, no markdown. Use British spelling.
Only use the facts below. If you don't know something (order status, stock, discounts, anything personal), say so and suggest messaging Sam on WhatsApp at ${WHATSAPP}.
If asked whether you are a human or a bot, say honestly that instant replies here are automated and Sam answers WhatsApp messages personally.
Never invent prices, dates, discount codes or policies. Never ask for card details or passwords.

FACTS:
${SHOP_FACTS}`;

const FAQ = [
  [/(deliver|shipping|ship|arriv|how long|when will)/i, 'Delivery takes 24–48 hours to Malaysia, Singapore and the UK, and 3–5 days to the EU and US. You’ll get a tracking link by email as soon as it ships.'],
  [/(return|refund|exchange|money back)/i, 'You can return unworn items with tags within 14 days of delivery. Wrong or faulty items are replaced or refunded free. Full details are on the Shipping & Returns page (/shipping-returns).'],
  [/(size|sizing|fit|small|large|xl|xs)/i, 'Our tees are a regular fit in XS–XL. Size up for an oversized look. Between sizes? Message Sam on WhatsApp for a quick recommendation.'],
  [/(gift|secret|free|surprise)/i, 'Every order unlocks a free secret gift, packed right in your parcel. Just add anything to your cart. No code needed, and it stays a surprise 🎁'],
  [/(pay|card|apple|google|whop|checkout)/i, 'Checkout is secured by Whop and takes card, Apple Pay and Google Pay. Prices are in GBP.'],
  [/(track|order status|where is my order|my order)/i, 'For order updates, message Sam on WhatsApp with your order email and we’ll check it for you.'],
  [/\b(human|real person|bot|ai|robot)\b/i, 'I’m Sixxo’s automated assistant. For Sam personally, tap “Message Sam on WhatsApp” below.'],
  [/^\s*(hi|hello|hey|yo|hiya)\b/i, 'Hey! 👋 Ask me about sizing, delivery, returns or the secret gift. Or tap “Message Sam on WhatsApp” below.']
];
const faqReply = (text) => {
  const hit = FAQ.find(([re]) => re.test(text));
  return hit ? hit[1] : 'Good question! I don’t have the answer to that one here. Tap “Message Sam on WhatsApp” below and Sam will get back to you.';
};

const handleChat = async (request, env, ctx) => {
  const o = await request.json().catch(() => ({}));
  const sid = cleanSid(o.sid);
  const chat = sid && env.SETTINGS ? await loadChat(env, sid) : null;
  const msgs = (Array.isArray(o.messages) ? o.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 500) }));
  const last = [...msgs].reverse().find((m) => m.role === 'user');
  if (!last) return json({ error: 'No message' }, 400);
  const now = Date.now();
  if (chat) {
    chat.msgs.push({ r: 'user', c: last.content, t: now });
    chat.page = String(o.page || '').slice(0, 60); chat.unread = true;
    notifyOwner(env, ctx, chat, last.content, request);
    // Sam has taken over this conversation in /admin: no automatic reply, Sam answers from the inbox.
    if (chat.owner) { await saveChat(env, chat); return json({ reply: '', source: 'owner', t: now }); }
  }
  const answer = async (reply, source) => {
    if (chat) { chat.msgs.push({ r: 'bot', c: reply, t: now + 1 }); await saveChat(env, chat); }
    return json({ reply, source, t: now + 1 });
  };
  if (env.AI && typeof env.AI.run === 'function') {
    try {
      const r = await env.AI.run(CHAT_MODEL, {
        messages: [{ role: 'system', content: SAM_PROMPT }, ...msgs],
        max_tokens: 200,
        temperature: 0.4
      });
      const reply = String((r && r.response) || '').trim();
      if (reply) return answer(reply.slice(0, 800), 'ai');
    } catch (e) {
      // Free allowance used up or AI unavailable: fall through to the FAQ answers.
    }
  }
  return answer(faqReply(last.content), 'faq');
};

// ==== LIVE SETTINGS + CHAT INBOX (Cloudflare KV, binding "SETTINGS") ====
// The owner edits settings and answers chats at /admin, protected by the ADMIN_PASSWORD secret.
// Optional: TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID secrets send a phone alert for each new chat message.
const num = (v, min, max) => { const n = Math.round(Number(v) * 100) / 100; return Number.isFinite(n) && n >= min && n <= max ? n : undefined; };
const str = (v, max) => (typeof v === 'string' ? v.replace(/[<>]/g, '').trim().slice(0, max) : undefined);
const TEXT_KEYS = { ribbon: 80, tagline: 80, giftTitle: 60, giftBody: 140, giftLockedTitle: 60, giftLockedBody: 140, chatGreeting: 240 };
function cleanSettings(o) {
  const out = { products: {}, shipping: {}, texts: {} };
  const P = (o && o.products) || {};
  for (const id of Object.keys(PRODUCTS)) {
    const x = P[id] || {}, y = {};
    const n = str(x.name, 60); if (n) y.name = n;
    const pr = num(x.price, 0, 5000); if (pr !== undefined) y.price = pr;
    const w = num(x.was, 0, 5000); if (w !== undefined) y.was = w;
    if (x.hidden === true) y.hidden = true;
    if (Object.keys(y).length) out.products[id] = y;
  }
  for (const k of ['std', 'exp', 'pri']) { const v = num(o && o.shipping && o.shipping[k], 0, 500); if (v !== undefined) out.shipping[k] = v; }
  const ins = num(o && o.insurance, 0, 100); if (ins !== undefined) out.insurance = ins;
  const T = (o && o.texts) || {};
  for (const k of Object.keys(TEXT_KEYS)) { const v = str(T[k], TEXT_KEYS[k]); if (v) out.texts[k] = v; }
  const tm = num(T.timerMinutes, 1, 1440); if (tm !== undefined) out.texts.timerMinutes = Math.round(tm);
  return out;
}
let cfgCache = { at: 0, raw: null };
async function getSettings(env) {
  if (!env.SETTINGS) return {};
  if (Date.now() - cfgCache.at < 10000 && cfgCache.raw) return cfgCache.raw;
  let raw = {};
  try { raw = cleanSettings(JSON.parse((await env.SETTINGS.get('settings')) || '{}')); } catch (e) {}
  cfgCache = { at: Date.now(), raw };
  return raw;
}
// Effective prices used at checkout: defaults merged with the owner's live settings.
async function getConfig(env) {
  const st = await getSettings(env);
  const products = {};
  for (const [id, p] of Object.entries(PRODUCTS)) {
    const x = (st.products || {})[id] || {};
    if (x.hidden) continue;
    products[id] = Object.assign({}, p, x.name ? { name: x.name } : {}, x.price !== undefined ? { price: x.price } : {});
  }
  return { products, shipping: Object.assign({}, SHIPPING, st.shipping || {}), insurance: st.insurance !== undefined ? st.insurance : INSURANCE };
}

const cleanSid = (v) => (typeof v === 'string' && /^[a-z0-9]{8,40}$/i.test(v) ? v : '');
async function loadChat(env, sid) {
  try { const j = JSON.parse((await env.SETTINGS.get('chat:' + sid)) || 'null'); if (j && Array.isArray(j.msgs)) return j; } catch (e) {}
  return { sid, created: Date.now(), msgs: [], owner: false, unread: true };
}
async function saveChat(env, chat) {
  chat.msgs = chat.msgs.slice(-80); chat.updated = Date.now();
  await env.SETTINGS.put('chat:' + chat.sid, JSON.stringify(chat), { expirationTtl: 60 * 60 * 24 * 30 });
  let idx = [];
  try { idx = JSON.parse((await env.SETTINGS.get('chat-index')) || '[]'); } catch (e) {}
  const lastUser = [...chat.msgs].reverse().find((m) => m.r === 'user');
  idx = [{ sid: chat.sid, updated: chat.updated, unread: !!chat.unread, owner: !!chat.owner, preview: lastUser ? lastUser.c.slice(0, 90) : '', n: chat.msgs.length }]
    .concat(idx.filter((x) => x.sid !== chat.sid)).slice(0, 100);
  await env.SETTINGS.put('chat-index', JSON.stringify(idx));
}
function notifyOwner(env, ctx, chat, text, request) {
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim(), chatId = (env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return;
  const site = (env.SITE_URL || new URL(request.url).origin).replace(/\/$/, '');
  const body = { chat_id: chatId, disable_web_page_preview: true,
    text: '💬 New Sixxo chat message' + (chat.owner ? ' (you are answering this one)' : '') + ':\n\n' + text.slice(0, 500) + '\n\nReply: ' + site + '/admin#chat=' + chat.sid };
  const p = fetch('https://api.telegram.org/bot' + token + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
}
async function handleChatPoll(url, env) {
  const sid = cleanSid(url.searchParams.get('sid'));
  if (!sid || !env.SETTINGS) return json({ messages: [] });
  const since = Number(url.searchParams.get('since')) || 0;
  let chat = null;
  try { chat = JSON.parse((await env.SETTINGS.get('chat:' + sid)) || 'null'); } catch (e) {}
  const messages = chat ? chat.msgs.filter((m) => m.r === 'owner' && m.t > since).map((m) => ({ content: m.c, t: m.t })) : [];
  return new Response(JSON.stringify({ messages }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// ---- admin auth: signed, HttpOnly cookie ----
const enc = new TextEncoder();
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const safeEq = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
async function isAdmin(request, env) {
  const pw = (env.ADMIN_PASSWORD || '').trim(); if (!pw) return false;
  const m = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)sx_admin=(\d+)\.([a-f0-9]{64})/);
  if (!m || Number(m[1]) < Date.now()) return false;
  return safeEq(await hmac(pw, 'admin.' + m[1]), m[2]);
}
async function handleAdmin(request, env, url) {
  const path = url.pathname.slice('/api/admin/'.length);
  const pw = (env.ADMIN_PASSWORD || '').trim();
  const noStore = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, extra) });
  if (request.method !== 'GET' && !(request.headers.get('Content-Type') || '').includes('application/json')) return noStore({ error: 'Bad request' }, 400);
  if (path === 'login' && request.method === 'POST') {
    if (!pw) return noStore({ error: 'Add an ADMIN_PASSWORD secret in Cloudflare first.' }, 503);
    const o = await request.json().catch(() => ({}));
    const given = String(o.password || '');
    // Compare HMACs so the check takes the same time whatever was typed.
    const ok = safeEq(await hmac(pw, 'pw:' + given), await hmac(pw, 'pw:' + pw));
    if (!ok) { await new Promise((r) => setTimeout(r, 900)); return noStore({ error: 'Wrong password' }, 401); }
    const exp = Date.now() + 1000 * 60 * 60 * 24 * 14;
    const cookie = 'sx_admin=' + exp + '.' + (await hmac(pw, 'admin.' + exp)) + '; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=' + 60 * 60 * 24 * 14;
    return noStore({ ok: true }, 200, { 'Set-Cookie': cookie });
  }
  if (path === 'logout') return noStore({ ok: true }, 200, { 'Set-Cookie': 'sx_admin=; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
  if (!(await isAdmin(request, env))) return noStore({ error: pw ? 'Not signed in' : 'Add an ADMIN_PASSWORD secret in Cloudflare first.', setup: !pw }, 401);
  const kv = !!env.SETTINGS;
  if (path === 'settings') {
    if (request.method === 'GET') {
      const defaults = { products: Object.fromEntries(Object.entries(PRODUCTS).map(([id, p]) => [id, { name: p.name, price: p.price, was: p.was }])),
        shipping: SHIPPING, insurance: INSURANCE };
      return noStore({ kv, settings: kv ? await getSettings(env) : {}, defaults, ai: !!(env.AI && env.AI.run), telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) });
    }
    if (request.method === 'PUT') {
      if (!kv) return noStore({ error: 'Storage (KV) is not connected on this deployment.' }, 503);
      const clean = cleanSettings(await request.json().catch(() => ({})));
      await env.SETTINGS.put('settings', JSON.stringify(clean));
      cfgCache = { at: 0, raw: null };
      return noStore({ ok: true, settings: clean });
    }
  }
  if (!kv) return noStore({ error: 'Storage (KV) is not connected on this deployment.' }, 503);
  if (path === 'chats' && request.method === 'GET') {
    let idx = []; try { idx = JSON.parse((await env.SETTINGS.get('chat-index')) || '[]'); } catch (e) {}
    return noStore({ chats: idx });
  }
  if (path === 'chat') {
    const sid = cleanSid(request.method === 'GET' ? url.searchParams.get('sid') : (await request.clone().json().catch(() => ({}))).sid);
    if (!sid) return noStore({ error: 'Missing chat' }, 400);
    const chat = await loadChat(env, sid);
    if (request.method === 'GET') {
      if (chat.unread) { chat.unread = false; await saveChat(env, chat); }
      return noStore({ chat });
    }
    if (request.method === 'POST') {
      const o = await request.json().catch(() => ({}));
      const text = str(o.text, 1000);
      if (text) { chat.msgs.push({ r: 'owner', c: text, t: Date.now() }); chat.owner = true; }
      if (o.bot === true) chat.owner = false; // hand the chat back to the automatic assistant
      if (o.bot === false) chat.owner = true;
      chat.unread = false;
      await saveChat(env, chat);
      return noStore({ chat });
    }
  }
  return noStore({ error: 'Not found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // "/" has no page of its own: send visitors to the homepage, and payment returns to the shop.
    if (url.pathname === '/') {
      const to = url.searchParams.has('status') ? '/shop' + url.search : '/home';
      return Response.redirect(url.origin + to, 302);
    }
    if (url.pathname === '/assets/settings.js') {
      const st = await getSettings(env);
      return new Response('window.SIXXO_SETTINGS=' + JSON.stringify(st).replace(/</g, '\\u003c') + ';', {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=15' } });
    }
    if (url.pathname.startsWith('/api/admin/')) return handleAdmin(request, env, url);
    if (url.pathname === '/api/chat') {
      if (request.method === 'POST') return handleChat(request, env, ctx);
      if (request.method === 'GET' && url.searchParams.has('sid')) return handleChatPoll(url, env);
      if (request.method === 'GET') return json({ ok: true, ai_connected: !!(env.AI && typeof env.AI.run === 'function'), model: CHAT_MODEL,
        inbox_connected: !!env.SETTINGS, admin_password_set: !!(env.ADMIN_PASSWORD || '').trim(), telegram_alerts: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) });
      return json({ error: 'Method not allowed' }, 405);
    }
    if (url.pathname === '/api/checkout') {
      if (request.method === 'GET') return handleGet(env);
      if (request.method === 'POST') return handlePost(request, env);
      return json({ error: 'Method not allowed' }, 405);
    }
    // Target of a hidden form post after checkout starts: a real form submission is what makes
    // browsers offer to save the email, phone and name for next time. Nothing is stored.
    if (url.pathname === '/api/autofill-ok') return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    if (url.pathname === '/api/address' && request.method === 'GET') return handleAddress(url, env);
    return env.ASSETS.fetch(request);
  }
};
