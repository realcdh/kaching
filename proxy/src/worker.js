// Ka-Ching proxy (Cloudflare Worker).
//  GET /api/v3/*  -> Coingecko API with the key added here, so no key ever ships in the APK.
//  GET /health    -> which Coingecko plan the proxy is using (never the key itself).

const UA = 'kaching-proxy/1.0 (+https://github.com/realcdh/kaching)'

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status })
}

async function coingecko(request, env, url) {
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405)
  const pro = (env.CG_PLAN ?? 'pro') === 'pro'
  const upstream = new URL((pro ? 'https://pro-api.coingecko.com' : 'https://api.coingecko.com') + url.pathname + url.search)
  const cache = caches.default
  const cacheKey = new Request(upstream.toString())
  const hit = await cache.match(cacheKey)
  if (hit) return hit
  const headers = { accept: 'application/json', 'user-agent': UA }
  if (env.CG_KEY) headers[pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = env.CG_KEY
  const res = await fetch(upstream, { headers })
  const out = new Response(res.body, res)
  out.headers.set('cache-control', 'public, max-age=20')
  out.headers.delete('set-cookie')
  if (res.ok) await cache.put(cacheKey, out.clone())
  return out
}

const ALLOWED = [
  /^\/api\/v3\/simple\/price$/,
  /^\/api\/v3\/exchange_rates$/,
  /^\/api\/v3\/onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}\/(info|pools)$/,
]

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    try {
      // Only the four endpoints the app uses, so nobody can spend the key on anything else.
      if (ALLOWED.some((re) => re.test(url.pathname))) return await coingecko(request, env, url)
      if (url.pathname === '/health') return json({ coingecko: env.CG_KEY ? (env.CG_PLAN ?? 'pro') : 'no key' })
      return json({ error: 'not found' }, 404)
    } catch (e) {
      return json({ error: String(e.message ?? e) }, 500)
    }
  },
}
