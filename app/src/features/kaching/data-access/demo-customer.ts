// "Test customer" so a judge can try the counter alone: a throwaway keypair (set at build time through
// EXPO_PUBLIC_DEMO_CUSTOMER_SECRET) pays the counter. Devnet: SOL from the faucet. Localnet = a Surfpool fork of
// mainnet: real mainnet mints (real USDC, lookalike "SOL") are minted to the customer with Surfpool's
// surfnet_setTokenAccount cheatcode, so the counter judges real mint addresses with zero value at stake.
// It refuses mainnet and testnet; refunds go straight back to it, so its balance recycles.

import {
  address as toAddress,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction,
} from '@solana/kit'
import { getTransferSolInstruction } from '@solana-program/system'
import {
  fetchMint,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getTransferCheckedInstruction,
} from '@solana-program/token'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'

const SECRET = process.env.EXPO_PUBLIC_DEMO_CUSTOMER_SECRET ?? ''

export function hasDemoCustomer() {
  return SECRET.trim().startsWith('[')
}

export async function demoCustomerAddress() {
  if (!hasDemoCustomer()) return null
  return (await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(SECRET)))).address
}

/** Tokens the test customer can pay with on a localnet mainnet fork (real mainnet mints). */
export const FORK_COINS = [
  { amount: 18, label: 'real USDC', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { amount: 25, label: 'fake “SOL” token', mint: 'AyiQP43hqPXRfJNH1kcRVS7jq1AjbCqXK2E4jxmWVP5u' },
  { amount: 3_500_000, label: 'TWO (thin pool)', mint: '7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump' },
] as const

const ALLOWED = ['solana:devnet', 'solana:localnet']

async function rawRpc(url: string, method: string, params: unknown[]) {
  const res = await fetch(url, { body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }), headers: { 'content-type': 'application/json' }, method: 'POST' })
  const j = (await res.json()) as { error?: { message: string }; result?: unknown }
  if (j.error) throw new Error(`${method}: ${j.error.message}`)
  return j.result
}

export async function demoCustomerPay({
  client,
  clusterId,
  lamports,
  mint,
  rpcUrl,
  to,
  uiAmount,
}: {
  client: SolanaClient
  clusterId: string
  lamports?: number
  mint?: string
  rpcUrl: string
  to: string
  uiAmount?: number
}) {
  if (!ALLOWED.includes(clusterId)) throw new Error('The test customer only pays on devnet or a local fork.')
  if (!hasDemoCustomer()) throw new Error('No test customer in this build.')
  const payer = await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(SECRET)))
  let ixs
  if (!mint) {
    const amount = BigInt(Math.min(Math.max(Math.round(lamports ?? 10_000_000), 1_000_000), 50_000_000))
    const { value: bal } = await client.rpc.getBalance(payer.address, { commitment: 'confirmed' }).send()
    if (bal < amount + 10_000n) throw new Error(`Test customer ${payer.address} has no devnet SOL. Fund it at https://faucet.solana.com`)
    ixs = [getTransferSolInstruction({ amount, destination: toAddress(to), source: payer })]
  } else {
    if (clusterId !== 'solana:localnet') throw new Error('Token payments need a local mainnet fork.')
    const m = await fetchMint(client.rpc, toAddress(mint))
    const tokenProgram = m.programAddress
    const raw = BigInt(Math.round((uiAmount ?? 1) * 10 ** m.data.decimals))
    await rawRpc(rpcUrl, 'surfnet_setTokenAccount', [payer.address, mint, { amount: Number(raw) }, tokenProgram])
    const [source] = await findAssociatedTokenPda({ mint: toAddress(mint), owner: payer.address, tokenProgram })
    const [destination] = await findAssociatedTokenPda({ mint: toAddress(mint), owner: toAddress(to), tokenProgram })
    ixs = [
      await getCreateAssociatedTokenIdempotentInstructionAsync({ mint: toAddress(mint), owner: toAddress(to), payer, tokenProgram }),
      getTransferCheckedInstruction({ amount: raw, authority: payer, decimals: m.data.decimals, destination, mint: toAddress(mint), source }, { programAddress: tokenProgram }),
    ]
  }
  const { value: blockhash } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  )
  const signed = await signTransactionMessageWithSigners(msg)
  await client.rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send()
  return getSignatureFromTransaction(signed)
}
