// Solana Pay transfer-request URL (https://docs.solanapay.com/spec) priced in local fiat via Coingecko.

import { getSolUsd, getTopPools, getUsdToFiat } from '../data-access/coingecko'
import { deepestPool, MAJORS } from './verdict'

export type AcceptToken = 'SOL' | 'USDC' | 'SKR'
export const ACCEPT_TOKENS: AcceptToken[] = ['SOL', 'USDC', 'SKR']

export type PayQuote = { token: AcceptToken; tokenAmount: number; usd: number; fiatAmount: number; fiat: string; url: string }

function decimalsFor(t: AcceptToken) {
  return t === 'SOL' ? 9 : 6
}

export async function quote(fiatAmount: number, fiat: string, token: AcceptToken, recipient: string, network: string): Promise<PayQuote> {
  const usdToFiat = await getUsdToFiat(fiat)
  const usd = fiatAmount / usdToFiat
  let priceUsd = 1
  if (token === 'SOL') priceUsd = await getSolUsd()
  if (token === 'SKR') {
    const pool = deepestPool(await getTopPools(MAJORS.SKR.mint))
    if (!pool?.token_price_usd) throw new Error('No SKR price')
    priceUsd = pool.token_price_usd
  }
  const tokenAmount = Number((usd / priceUsd).toFixed(decimalsFor(token)))
  const params = new URLSearchParams()
  params.set('amount', String(tokenAmount))
  // SPL tokens only exist on mainnet under these mints; on devnet the request is always SOL.
  if (token !== 'SOL' && network === 'mainnet') params.set('spl-token', MAJORS[token].mint)
  params.set('label', 'Ka-Ching counter')
  params.set('message', `${fiatAmount} ${fiat.toUpperCase()}`)
  return { fiat, fiatAmount, token, tokenAmount, url: `solana:${recipient}?${params.toString()}`, usd }
}
