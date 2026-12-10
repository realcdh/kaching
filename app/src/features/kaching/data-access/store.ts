import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import type { Incoming } from './incoming'
import { getSolUsd, getTokenInfo, getTopPools, getUsdToFiat } from './coingecko'
import { judge, type Verdict } from '../util/verdict'

const storage = createMMKV({ id: 'kaching' })

export type Receipt = Incoming & {
  address: string // the counter address that received it
  network: string // cluster label, e.g. devnet / mainnet
  verdict: Verdict
  judgedAt: number
  refundSignature?: string
}

export type CounterSettings = { fiat: string; voice: boolean }

function load<T>(key: string, fallback: T): T {
  try {
    const raw = storage.getString(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export const $settings = atom<CounterSettings>(load('settings', { fiat: 'usd', voice: true }))
$settings.listen((v) => storage.set('settings', JSON.stringify(v)))

export const $receipts = atom<Receipt[]>(load('receipts', []))
$receipts.listen((v) => storage.set('receipts', JSON.stringify(v.slice(0, 200))))

export function addReceipt(r: Receipt) {
  if ($receipts.get().some((x) => x.signature === r.signature && x.mint === r.mint && x.address === r.address)) return false
  $receipts.set([r, ...$receipts.get()])
  return true
}

export function markRefunded(signature: string, mint: string, refundSignature: string) {
  $receipts.set($receipts.get().map((r) => (r.signature === signature && r.mint === mint ? { ...r, refundSignature } : r)))
}

export function clearReceipts() {
  $receipts.set([])
}

/** Look up everything Coingecko knows about the received token and turn it into a verdict. */
export async function evaluate(incoming: Incoming, fiat: string): Promise<Verdict> {
  const [usdToFiat, solUsd] = await Promise.all([getUsdToFiat(fiat), getSolUsd()])
  if (incoming.mint === 'native') {
    return judge({ amountUi: incoming.amountUi, fiat, info: null, mint: 'native', pools: [], solUsd, usdToFiat })
  }
  const info = await getTokenInfo(incoming.mint)
  const pools = info ? await getTopPools(incoming.mint) : []
  return judge({ amountUi: incoming.amountUi, fiat, info, mint: incoming.mint, pools, solUsd, usdToFiat })
}
