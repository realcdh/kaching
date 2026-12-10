// Coingecko API client for Ka-Ching.
//
// No API key ever ships in the APK. Two routes:
//  1. EXPO_PUBLIC_KACHING_API set -> our proxy (proxy/worker.js) forwards /api/v3/* to pro-api.coingecko.com
//     and adds the key server-side.
//  2. Not set -> keyless public Coingecko endpoints: api.coingecko.com/api/v3 for coin data and the public
//     onchain API (api.geckoterminal.com/api/v2, same response schema as /api/v3/onchain) for Solana tokens.
//
// Every call is recorded in an evidence trail so each number on screen can be traced to the endpoint and field.

export const PROXY_BASE = (process.env.EXPO_PUBLIC_KACHING_API ?? '').replace(/\/$/, '')
const PUBLIC_COINS = 'https://api.coingecko.com/api/v3'
const PUBLIC_ONCHAIN = 'https://api.geckoterminal.com/api/v2'

export type Evidence = { endpoint: string; field: string; value: string }

type CacheEntry = { at: number; data: unknown }
const cache = new Map<string, CacheEntry>()

export function coingeckoRoute(): 'proxy' | 'public' {
  return PROXY_BASE ? 'proxy' : 'public'
}

function urlFor(path: string) {
  // path always in Coingecko API v3 form, e.g. /onchain/networks/solana/tokens/<mint>/info or /simple/price?...
  if (PROXY_BASE) return `${PROXY_BASE}/api/v3${path}`
  if (path.startsWith('/onchain/')) return PUBLIC_ONCHAIN + path.slice('/onchain'.length)
  return PUBLIC_COINS + path
}

export async function cgGet<T>(path: string, ttlMs = 30_000): Promise<T> {
  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T
  let lastError: unknown
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(urlFor(path), { headers: { accept: 'application/json' } })
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, [2000, 6000, 15000, 0][attempt])) // public keyless limit is ~30 calls/min
        continue
      }
      if (res.status === 404) {
        cache.set(path, { at: Date.now(), data: null })
        return null as T
      }
      if (!res.ok) throw new Error(`Coingecko ${res.status} on ${path}`)
      const data = (await res.json()) as T
      cache.set(path, { at: Date.now(), data })
      return data
    } catch (e) {
      lastError = e
    }
  }
  throw lastError ?? new Error(`Coingecko unavailable: ${path}`)
}

// ---------- typed helpers ----------

export type TokenInfo = {
  address: string
  name: string
  symbol: string
  image_url?: string | null
  coingecko_coin_id: string | null
  gt_score: number | null
  holders?: { count: number | null; distribution_percentage?: Record<string, string> } | null
  mint_authority?: string | null
  freeze_authority?: string | null
  is_honeypot?: string | null
}

export type PoolInfo = {
  address: string
  name: string
  reserve_in_usd: number
  token_price_usd: number | null
  pool_created_at: string | null
  h24_buys: number
  h24_sells: number
}

export async function getTokenInfo(mint: string): Promise<TokenInfo | null> {
  const res = await cgGet<{ data?: { attributes: TokenInfo } } | null>(`/onchain/networks/solana/tokens/${mint}/info`, 10 * 60_000)
  return res?.data?.attributes ?? null
}

export async function getTopPools(mint: string): Promise<PoolInfo[]> {
  type Raw = {
    attributes: {
      address: string
      name: string
      reserve_in_usd?: string
      token_price_usd?: string
      pool_created_at?: string
      transactions?: { h24?: { buys?: number; sells?: number } }
    }
  }
  const res = await cgGet<{ data?: Raw[] } | null>(`/onchain/networks/solana/tokens/${mint}/pools?page=1`, 60_000)
  return (res?.data ?? []).map((p) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    reserve_in_usd: Number(p.attributes.reserve_in_usd ?? 0),
    token_price_usd: p.attributes.token_price_usd != null ? Number(p.attributes.token_price_usd) : null,
    pool_created_at: p.attributes.pool_created_at ?? null,
    h24_buys: p.attributes.transactions?.h24?.buys ?? 0,
    h24_sells: p.attributes.transactions?.h24?.sells ?? 0,
  }))
}

/** USD price of SOL from /simple/price. */
export async function getSolUsd(): Promise<number> {
  const res = await cgGet<{ solana?: { usd?: number } }>(`/simple/price?ids=solana&vs_currencies=usd`, 60_000)
  if (!res?.solana?.usd) throw new Error('No SOL price')
  return res.solana.usd
}

/** USD -> local fiat rate, from /exchange_rates (BTC-denominated table, so fiat/usd = rate[fiat]/rate[usd]). */
export async function getUsdToFiat(fiat: string): Promise<number> {
  if (fiat.toLowerCase() === 'usd') return 1
  const res = await cgGet<{ rates: Record<string, { value: number }> }>(`/exchange_rates`, 10 * 60_000)
  const f = res?.rates?.[fiat.toLowerCase()]?.value
  const u = res?.rates?.usd?.value
  if (!f || !u) throw new Error(`No rate for ${fiat}`)
  return f / u
}
