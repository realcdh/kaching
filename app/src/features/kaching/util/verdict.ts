// Pure verdict logic: what a received token is really worth to the person at the counter.
// No I/O here, so the same function runs in the app and in scripts/verdict-check.ts against live data.

import type { Evidence, PoolInfo, TokenInfo } from '../data-access/coingecko'

export const SOL_MINT = 'So11111111111111111111111111111111111111112'

/** Symbols people take as cash, with the Coingecko coin id of the real token. */
export const MAJORS: Record<string, { id: string; mint: string }> = {
  USDC: { id: 'usd-coin', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  USDT: { id: 'tether', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
  SOL: { id: 'wrapped-solana', mint: SOL_MINT },
  WSOL: { id: 'wrapped-solana', mint: SOL_MINT },
  SKR: { id: 'seeker', mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' },
  JUP: { id: 'jupiter-exchange-solana', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  BONK: { id: 'bonk', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  WIF: { id: 'dogwifcoin', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
  PYTH: { id: 'pyth-network', mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3' },
  RAY: { id: 'raydium', mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R' },
  JTO: { id: 'jito-governance-token', mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL' },
}

export type VerdictKind = 'genuine' | 'discount' | 'lookalike' | 'unknown' | 'worthless'

export type Verdict = {
  kind: VerdictKind
  symbol: string
  amountUi: number
  bookUsd: number // amount x Coingecko price
  sellUsd: number // what selling into the deepest pool would return now
  bookFiat: number
  sellFiat: number
  headline: string
  spoken: string
  reasons: string[]
  evidence: Evidence[]
}

export type VerdictInput = {
  mint: string | 'native'
  amountUi: number
  fiat: string
  usdToFiat: number
  solUsd: number
  info: TokenInfo | null
  pools: PoolInfo[]
}

const FIAT_WORDS: Record<string, [string, string]> = {
  krw: ['₩', 'won'], usd: ['$', 'dollars'], eur: ['€', 'euros'], jpy: ['¥', 'yen'], gbp: ['£', 'pounds'],
  inr: ['₹', 'rupees'], php: ['₱', 'pesos'], ngn: ['₦', 'naira'], vnd: ['₫', 'dong'], idr: ['Rp', 'rupiah'],
  brl: ['R$', 'reais'], try: ['₺', 'lira'], sgd: ['S$', 'Singapore dollars'], twd: ['NT$', 'Taiwan dollars'],
}

function groupDigits(n: number) {
  const [i, f] = n.toFixed(n >= 100 ? 0 : 2).split('.')
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return f && f !== '00' ? `${g}.${f}` : g
}

export function formatFiat(value: number, fiat: string) {
  const [sym] = FIAT_WORDS[fiat.toLowerCase()] ?? [fiat.toUpperCase() + ' ']
  return `${sym}${groupDigits(value)}`
}

export function speakFiat(value: number, fiat: string) {
  const [, word] = FIAT_WORDS[fiat.toLowerCase()] ?? ['', fiat.toUpperCase()]
  return `${groupDigits(value)} ${word}`
}

/** Constant-product estimate of what selling `usd` (at mid price) into a pool with total reserve R returns. */
export function constantProductSell(usd: number, reserveUsd: number) {
  if (!(reserveUsd > 0) || !(usd > 0)) return 0
  const half = reserveUsd / 2
  return (usd * half) / (half + usd)
}

export function deepestPool(pools: PoolInfo[]) {
  return pools.reduce<PoolInfo | null>((best, p) => (!best || p.reserve_in_usd > best.reserve_in_usd ? p : best), null)
}

export function judge(input: VerdictInput): Verdict {
  const { amountUi, fiat, usdToFiat, solUsd, info, pools } = input
  const ev: Evidence[] = []
  const reasons: string[] = []
  const toFiat = (usd: number) => usd * usdToFiat

  if (input.mint === 'native') {
    const book = amountUi * solUsd
    ev.push({ endpoint: '/simple/price?ids=solana&vs_currencies=usd', field: 'solana.usd', value: String(solUsd) })
    ev.push({ endpoint: '/exchange_rates', field: `rates.${fiat}/rates.usd`, value: usdToFiat.toFixed(4) })
    return {
      kind: 'genuine', symbol: 'SOL', amountUi, bookUsd: book, sellUsd: book, bookFiat: toFiat(book), sellFiat: toFiat(book),
      headline: `${formatFiat(toFiat(book), fiat)} received`,
      spoken: `${speakFiat(toFiat(book), fiat)} received.`,
      reasons: ['Native SOL — the real thing by definition.'], evidence: ev,
    }
  }

  const mint = input.mint
  if (!info) {
    ev.push({ endpoint: `/onchain/networks/solana/tokens/${mint}/info`, field: '(no data)', value: 'not found' })
    return {
      kind: 'unknown', symbol: '???', amountUi, bookUsd: 0, sellUsd: 0, bookFiat: 0, sellFiat: 0,
      headline: 'Unknown token — no market',
      spoken: 'Careful. Coingecko has no market for this token. Count it as zero.',
      reasons: ['Coingecko has no onchain record of this mint, so nobody is quoting a price for it.'], evidence: ev,
    }
  }

  const symbol = (info.symbol ?? '?').toUpperCase()
  const holders = info.holders?.count ?? null
  ev.push({ endpoint: `/onchain/networks/solana/tokens/${mint}/info`, field: 'coingecko_coin_id', value: String(info.coingecko_coin_id) })
  ev.push({ endpoint: `/onchain/networks/solana/tokens/${mint}/info`, field: 'holders.count', value: String(holders) })
  if (info.gt_score != null) ev.push({ endpoint: `/onchain/networks/solana/tokens/${mint}/info`, field: 'gt_score', value: info.gt_score.toFixed(1) })

  const major = MAJORS[symbol]
  if (major && info.coingecko_coin_id !== major.id && mint !== major.mint) {
    reasons.push(`Calls itself ${symbol}, but Coingecko does not link this mint to ${major.id}.`)
    if (holders != null) reasons.push(`Only ${groupDigits(holders)} holders.`)
    reasons.push(`Real ${symbol} mint: ${major.mint.slice(0, 4)}…${major.mint.slice(-4)}`)
    return {
      kind: 'lookalike', symbol, amountUi, bookUsd: 0, sellUsd: 0, bookFiat: 0, sellFiat: 0,
      headline: `Not real ${symbol}`,
      spoken: `Warning. This is not real ${symbol}. Do not hand over the goods.`,
      reasons, evidence: ev,
    }
  }

  const pool = deepestPool(pools)
  const price = pool?.token_price_usd ?? null
  if (!pool || price == null) {
    ev.push({ endpoint: `/onchain/networks/solana/tokens/${mint}/pools`, field: 'data', value: 'no pools' })
    return {
      kind: 'worthless', symbol, amountUi, bookUsd: 0, sellUsd: 0, bookFiat: 0, sellFiat: 0,
      headline: `${symbol} has no pool to sell into`,
      spoken: `Careful. ${symbol} has no market. Count it as zero.`,
      reasons: ['No trading pool found on Coingecko for this token.'], evidence: ev,
    }
  }
  ev.push({ endpoint: `/onchain/networks/solana/tokens/${mint}/pools`, field: 'token_price_usd (deepest pool)', value: String(price) })
  ev.push({ endpoint: `/onchain/networks/solana/tokens/${mint}/pools`, field: 'reserve_in_usd (deepest pool)', value: pool.reserve_in_usd.toFixed(0) })
  ev.push({ endpoint: '/exchange_rates', field: `rates.${fiat}/rates.usd`, value: usdToFiat.toFixed(4) })

  const book = amountUi * price
  // A huge "reserve" behind a token almost nobody holds is self-quoted liquidity, not an exit.
  const reserveCredible = !(holders != null && holders < 200 && pool.reserve_in_usd > 1_000_000)
  const sell = reserveCredible ? constantProductSell(book, pool.reserve_in_usd) : 0
  if (!reserveCredible) reasons.push(`Pool claims $${groupDigits(pool.reserve_in_usd)} liquidity with ${holders} holders — not a real exit.`)
  if (!info.coingecko_coin_id) reasons.push('Not listed as a coin on Coingecko (pool data only).')
  if (info.mint_authority === 'yes' && !info.coingecko_coin_id) reasons.push('Issuer can still mint more.')
  if (info.freeze_authority === 'yes' && !info.coingecko_coin_id) reasons.push('Issuer can freeze your balance.')

  const keep = book > 0 ? sell / book : 0
  if (book > 0) reasons.push(`Selling now keeps about ${(keep * 100).toFixed(keep > 0.995 ? 1 : 0)}% of the paper value.`)

  // Worthless = selling returns under 5 % of paper value (or the pool is not a real exit). A small but real payment is not worthless.
  if (book > 0 && (!reserveCredible || keep < 0.05)) {
    return {
      kind: 'worthless', symbol, amountUi, bookUsd: book, sellUsd: sell, bookFiat: toFiat(book), sellFiat: toFiat(sell),
      headline: `${symbol}: worth almost nothing if sold`,
      spoken: `Careful. ${symbol} is worth almost nothing if you sell it.`,
      reasons, evidence: ev,
    }
  }
  if (info.coingecko_coin_id && keep >= 0.97) {
    return {
      kind: 'genuine', symbol, amountUi, bookUsd: book, sellUsd: sell, bookFiat: toFiat(book), sellFiat: toFiat(sell),
      headline: `${formatFiat(toFiat(sell), fiat)} received`,
      spoken: `${speakFiat(toFiat(sell), fiat)} received in ${symbol}.`,
      reasons, evidence: ev,
    }
  }
  return {
    kind: 'discount', symbol, amountUi, bookUsd: book, sellUsd: sell, bookFiat: toFiat(book), sellFiat: toFiat(sell),
    headline: `${formatFiat(toFiat(sell), fiat)} if sold (${formatFiat(toFiat(book), fiat)} on paper)`,
    spoken: `Received ${symbol}. Worth about ${speakFiat(toFiat(sell), fiat)} if sold now.`,
    reasons, evidence: ev,
  }
}
