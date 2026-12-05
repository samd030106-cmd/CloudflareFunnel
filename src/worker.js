// Cloudflare Pages Function: creates a Whop checkout and returns its URL.
// Prices live HERE (server-side) so customers can't tamper with the total.
const PRODUCTS = {
  p1: { name: 'Option One', price: 49 },
  p2: { name: 'Option Two', price: 49 },
  p3: { name: 'Option Three', price: 49 }
};
const SHIPPING = { std: 4.99, exp: 9.99, pri: 14.99 };
const SIZES = ['XS', 'S', 'M', 'L', 'XL'];

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

// Visit /api/checkout in a browser to confirm the settings are present (never shows the values).
const handleGet = (env) =>
  json({
    ok: true,
    WHOP_API_KEY_set: !!(env.WHOP_API_KEY && env.WHOP_API_KEY.trim()),
    WHOP_COMPANY_ID_looks_right: /^biz_/.test((env.WHOP_COMPANY_ID || '').trim()),
    SITE_URL_looks_right: /^https:\/\//.test((env.SITE_URL || '').trim()),
    WHOP_PRODUCT_ID_set: !!(env.WHOP_PRODUCT_ID && env.WHOP_PRODUCT_ID.trim())
  });

const handlePost = async (request, env) => {
  try {
    const o = await request.json().catch(() => ({}));
    const p = PRODUCTS[o.product];
    const ship = SHIPPING[o.shipping];
    if (!p || ship === undefined || !SIZES.includes(o.size)) return json({ error: 'Invalid order' }, 400);
    if (!/^\S+@\S+\.\S+$/.test(String(o.email || ''))) return json({ error: 'Invalid email' }, 400);

    const key = (env.WHOP_API_KEY || '').trim();
    const company = (env.WHOP_COMPANY_ID || '').trim();
    const site = (env.SITE_URL || '').trim();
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
        redirect_url: site,
        metadata: {
          product: p.name, size: o.size, shipping_method: o.shipping,
          email: String(o.email), phone: String(o.phone || ''),
          ship_to: [a.line1, a.line2, a.city, a.state, a.zip, a.country].filter(Boolean).join(', ')
        }
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.purchase_url) {
      const d = (j && j.error && (j.error.message || j.error)) || '';
      return json({ error: 'Could not start checkout', detail: (r.status + ' ' + (typeof d === 'string' ? d : JSON.stringify(d))).trim() }, 502);
    }
    return json({ url: j.purchase_url });
  } catch (e) {
    return json({ error: 'Server error', detail: String(e && e.message || e) }, 500);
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
    return env.ASSETS.fetch(request);
  }
};
