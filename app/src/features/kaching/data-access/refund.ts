// Send a received payment back to whoever sent it, signed through Mobile Wallet Adapter.
// SOL -> System transfer. SPL Token / Token-2022 -> transferChecked from our ATA back to the sender's token account.

import {
  address as toAddress,
  appendTransactionMessageInstructions,
  type Address,
  assertIsTransactionMessageWithSingleSendingSigner,
  createTransactionMessage,
  getBase58Decoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  type TransactionSendingSigner,
} from '@solana/kit'
import { getAddMemoInstruction } from '@solana-program/memo'
import { getTransferSolInstruction } from '@solana-program/system'
import { findAssociatedTokenPda, getTransferCheckedInstruction } from '@solana-program/token'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import type { Receipt } from './store'

const FEE = 5_000n
const RENT_MIN = 890_880n // rent-exempt minimum of a plain system account

/** Refund the full amount if the counter can pay the fee on top; otherwise send back everything minus the fee
 *  (a counter that only ever held this payment must not be left below rent-exempt). */
async function solRefundAmount(client: SolanaClient, owner: Address, received: bigint) {
  const { value: balance } = await client.rpc.getBalance(owner, { commitment: 'confirmed' }).send()
  const left = balance - received - FEE
  if (left === 0n || left >= RENT_MIN) return received
  const all = balance - FEE
  if (all <= 0n) throw new Error('Not enough SOL on the counter to pay the network fee.')
  return all
}

export async function refundReceipt({
  client,
  getTransactionSigner,
  owner,
  receipt,
}: {
  client: SolanaClient
  getTransactionSigner: (address: Address, minContextSlot: bigint) => TransactionSendingSigner
  owner: Address
  receipt: Receipt
}) {
  if (!receipt.from) throw new Error('Sender unknown — cannot refund.')
  const {
    context: { slot },
    value: blockhash,
  } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
  const signer = getTransactionSigner(owner, slot)

  const transfer =
    receipt.kind === 'sol'
      ? getTransferSolInstruction({ amount: await solRefundAmount(client, owner, BigInt(receipt.amountRaw)), destination: toAddress(receipt.from), source: signer })
      : await (async () => {
          const tokenProgram = toAddress(receipt.tokenProgram ?? 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
          const [ourAta] = await findAssociatedTokenPda({ mint: toAddress(receipt.mint), owner, tokenProgram })
          if (!receipt.fromTokenAccount) throw new Error('Sender token account unknown — cannot refund.')
          return getTransferCheckedInstruction(
            {
              amount: BigInt(receipt.amountRaw),
              authority: signer,
              decimals: receipt.decimals,
              destination: toAddress(receipt.fromTokenAccount),
              mint: toAddress(receipt.mint),
              source: ourAta,
            },
            { programAddress: tokenProgram },
          )
        })()

  const memo = getAddMemoInstruction({ memo: `Ka-Ching refund of ${receipt.signature.slice(0, 16)}` })
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions([transfer, memo], m),
  )
  assertIsTransactionMessageWithSingleSendingSigner(message)
  const sig = await signAndSendTransactionMessageWithSigners(message)
  return getBase58Decoder().decode(sig)
}
