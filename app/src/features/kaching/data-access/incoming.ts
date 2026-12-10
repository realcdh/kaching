// Reads incoming payments to one address straight from a Solana RPC (devnet, mainnet or any cluster URL).
// Uses getSignaturesForAddress + getTransaction(jsonParsed) and the pre/post balance tables, so it sees
// SOL, SPL Token and Token-2022 transfers alike without knowing which program the sender used.

export type Incoming = {
  signature: string
  slot: number
  blockTime: number | null
  kind: 'sol' | 'token'
  mint: string | 'native'
  amountUi: number
  amountRaw: string
  decimals: number
  tokenProgram?: string
  from: string | null // sender wallet (owner)
  fromTokenAccount?: string | null
}

let rpcId = 1
async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    body: JSON.stringify({ id: rpcId++, jsonrpc: '2.0', method, params }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })
  const json = (await res.json()) as { result?: T; error?: { message: string } }
  if (json.error) throw new Error(`${method}: ${json.error.message}`)
  return json.result as T
}

type SigInfo = { signature: string; slot: number; err: unknown; blockTime: number | null }
type TokenBal = { accountIndex: number; mint: string; owner?: string; programId?: string; uiTokenAmount: { amount: string; decimals: number } }
type ParsedTx = {
  slot: number
  blockTime: number | null
  meta: { err: unknown; fee: number; preBalances: number[]; postBalances: number[]; preTokenBalances?: TokenBal[]; postTokenBalances?: TokenBal[] } | null
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } }
}

export async function latestSignatures(url: string, address: string, limit = 10, until?: string) {
  const opts: Record<string, unknown> = { commitment: 'confirmed', limit }
  if (until) opts.until = until
  const sigs = await rpc<SigInfo[]>(url, 'getSignaturesForAddress', [address, opts])
  return sigs.filter((s) => !s.err)
}

export async function readIncoming(url: string, address: string, signature: string): Promise<Incoming[]> {
  const tx = await rpc<ParsedTx | null>(url, 'getTransaction', [
    signature,
    { commitment: 'confirmed', encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 },
  ])
  if (!tx?.meta || tx.meta.err) return []
  return incomingFromTx(tx, address, signature)
}

export function incomingFromTx(tx: ParsedTx, address: string, signature: string): Incoming[] {
  const meta = tx.meta!
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey)
  const out: Incoming[] = []

  // SOL
  const idx = keys.indexOf(address)
  if (idx >= 0) {
    const feePaid = idx === 0 ? meta.fee : 0
    const delta = meta.postBalances[idx] - meta.preBalances[idx] + feePaid
    if (delta > 0) {
      let from: string | null = null
      let most = 0
      keys.forEach((k, i) => {
        const d = meta.postBalances[i] - meta.preBalances[i] + (i === 0 ? meta.fee : 0)
        if (d < most) {
          most = d
          from = k
        }
      })
      out.push({
        amountRaw: String(delta), amountUi: delta / 1e9, blockTime: tx.blockTime, decimals: 9, from, kind: 'sol',
        mint: 'native', signature, slot: tx.slot,
      })
    }
  }

  // Tokens
  const pre = meta.preTokenBalances ?? []
  const post = meta.postTokenBalances ?? []
  const amountAt = (list: TokenBal[], accountIndex: number) => BigInt(list.find((b) => b.accountIndex === accountIndex)?.uiTokenAmount.amount ?? '0')
  for (const b of post) {
    if (b.owner !== address) continue
    const delta = BigInt(b.uiTokenAmount.amount) - amountAt(pre, b.accountIndex)
    if (delta <= 0n) continue
    // sender = the other owner of the same mint whose balance went down
    let from: string | null = null
    let fromTokenAccount: string | null = null
    const indices = new Set([...pre, ...post].filter((x) => x.mint === b.mint).map((x) => x.accountIndex))
    for (const i of indices) {
      const owner = [...post, ...pre].find((x) => x.accountIndex === i)?.owner
      if (!owner || owner === address) continue
      if (amountAt(post, i) < amountAt(pre, i)) {
        from = owner
        fromTokenAccount = keys[i] ?? null
        break
      }
    }
    const decimals = b.uiTokenAmount.decimals
    out.push({
      amountRaw: delta.toString(), amountUi: Number(delta) / 10 ** decimals, blockTime: tx.blockTime, decimals, from,
      fromTokenAccount, kind: 'token', mint: b.mint, signature, slot: tx.slot, tokenProgram: b.programId,
    })
  }
  return out
}
