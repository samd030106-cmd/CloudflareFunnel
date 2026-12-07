// Cloudflare Worker: serves the site and creates Whop checkouts.
// Prices live HERE (server-side) so customers can't tamper with the total.
const PRODUCTS = {
  p1: { name: 'Option One', price: 49 },
  p2: { name: 'Option Two', price: 49 },
  p3: { name: 'Option Three', price: 49 }
};
const SHIPPING = { std: 4.99, exp: 9.99, pri: 14.99 };
const EXPRESS_SHIPPING = 'std'; // shipping used for Apple/Google Pay on page 1 (keep in sync with index.html)
const SIZES = ['XS', 'S', 'M', 'L', 'XL'];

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

const handlePost = async (request, env) => {
  try {
    const o = await request.json().catch(() => ({}));
    const express = !!o.express;
    const shipId = express ? EXPRESS_SHIPPING : o.shipping;
    const p = PRODUCTS[o.product];
    const ship = SHIPPING[shipId];
    if (!p || ship === undefined || !SIZES.includes(o.size)) return json({ error: 'Invalid order' }, 400);
    if (!express && !/^\S+@\S+\.\S+$/.test(String(o.email || ''))) return json({ error: 'Invalid email' }, 400);

    const key = (env.WHOP_API_KEY || '').trim();
    const company = (env.WHOP_COMPANY_ID || '').trim();
    const site = (env.SITE_URL || '').trim().replace(/\/$/, '');
    const product = (env.WHOP_PRODUCT_ID || '').trim();
    if (!key || !company || !site) return json({ error: 'Server settings missing', detail: 'Add WHOP_API_KEY, WHOP_COMPANY_ID and SITE_URL in Cloudflare.' }, 500);

    const total = Math.round((p.price + ship) * 100) / 100;
    const a = o.address || {};
    const r = await fetch((env.WHOP_API_BASE || 'https://api.whop.com/api/v1') + '/checkout_configurations', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        account_id: company,
        mode: 'payment',
        variant: Object.assign({
          billing_type: 'one_time',
          currency: 'usd',
          initial_price: total,
          title: p.name + ' (' + o.size + ')',
          visibility: 'hidden'
        }, product ? { product_id: product } : {}),
        redirect_url: site + '/',
        metadata: {
          flow: express ? 'express' : 'standard',
          product: p.name, size: o.size, shipping_method: shipId,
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/checkout') {
      if (request.method === 'GET') return handleGet(env);
      if (request.method === 'POST') return handlePost(request, env);
      return json({ error: 'Method not allowed' }, 405);
    }
    if (url.pathname === '/api/address' && request.method === 'GET') return handleAddress(url, env);
    return env.ASSETS.fetch(request);
  }
};
