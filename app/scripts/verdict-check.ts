// Live check of the verdict rule against the bundled mainnet examples (real Coingecko data, read-only).
// Run: node scripts/verdict-check.ts   (Node 22.6+ strips the types)
import examples from '../src/features/kaching/data-access/examples.json' with { type: 'json' }
import { getSolUsd, getTokenInfo, getTopPools, getUsdToFiat } from '../src/features/kaching/data-access/coingecko.ts'
import { judge } from '../src/features/kaching/util/verdict.ts'

const [solUsd, usdToFiat] = [await getSolUsd(), await getUsdToFiat('usd')]
let bad = 0
for (const ex of examples) {
  const [info, pools] = [await getTokenInfo(ex.mint), await getTopPools(ex.mint)]
  const v = judge({ amountUi: ex.amount_ui, fiat: 'usd', info, mint: ex.mint, pools, solUsd, usdToFiat })
  const ok = ex.label.startsWith('real') ? v.kind === 'genuine' || v.kind === 'discount' : v.kind === 'lookalike'
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', ex.label.padEnd(15), v.kind.padEnd(10), v.headline)
}
console.log(bad ? `${bad} wrong` : 'all verdicts as expected')
process.exit(bad ? 1 : 0)
