import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import type { Address } from '@solana/kit'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Input } from 'heroui-native/input'
import { useEffect, useMemo, useState } from 'react'
import { announce } from './util/announce'
import { Modal, Pressable, ScrollView, Share, Text, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { useGetPrimarySkrDomain } from '@/features/wallet/data-access/use-get-primary-skr-domain'
import { useHasSeekerGenesisToken } from '@/features/wallet/data-access/use-has-seeker-genesis-token'
import { useWalletSignIn } from '@/features/wallet/data-access/use-wallet-sign-in'
import { mainnetRpc } from '@/features/wallet/data-access/mainnet-rpc'
import { formatError } from '@/features/wallet/util/format-error'

import { coingeckoRoute } from './data-access/coingecko'
import { demoCustomerPay, FORK_COINS, hasDemoCustomer } from './data-access/demo-customer'
import EXAMPLES from './data-access/examples.json'
import { refundReceipt } from './data-access/refund'
import { $settings, markRefunded, type Receipt } from './data-access/store'
import { judgeSignature, useCounterWatcher, type WatchTarget } from './data-access/use-counter-watcher'
import { KachingVerdictCard } from './ui/verdict-card'
import { ACCEPT_TOKENS, type AcceptToken, type PayQuote, quote } from './util/pay-request'
import { formatFiat } from './util/verdict'

void mainnetRpc
const MAINNET_URL = 'https://api.mainnet-beta.solana.com'
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

type Example = { label: string; symbol: string; signature: string; receiver: string; amount_ui: number }

export function KachingFeatureCounter() {
  const wallet = useMobileWallet()
  const { client, cluster } = useAppCluster()
  const settings = useStore($settings)
  const { account, connect } = wallet
  const [signedInAs, setSignedInAs] = useState<string | null>(null)
  const [watchInput, setWatchInput] = useState('')
  const [watchAddress, setWatchAddress] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [replay, setReplay] = useState<Receipt | null>(null)

  const network = cluster.label.toLowerCase()
  // A wallet may hold a different account per cluster: sign in again after a switch.
  useEffect(() => {
    setSignedInAs(null)
    setNote(null)
  }, [cluster.id])
  const target: WatchTarget | null = useMemo(() => {
    if (watchAddress) return { address: watchAddress, network: 'mainnet · watch', rpcUrl: MAINNET_URL }
    if (account && signedInAs === account.address.toString())
      return { address: account.address.toString(), network, rpcUrl: cluster.url }
    return null
  }, [watchAddress, account, signedInAs, network, cluster.url])

  const watcher = useCounterWatcher(target)

  useEffect(() => {
    if (!target) return
    void activateKeepAwakeAsync('counter')
    return () => void deactivateKeepAwake('counter')
  }, [target])

  const shown = watcher.latest ?? replay

  async function doRefund(r: Receipt) {
    if (!account) return
    setBusy('refund')
    try {
      const sig = await refundReceipt({
        client,
        getTransactionSigner: wallet.getTransactionSigner,
        owner: account.address,
        receipt: r,
      })
      markRefunded(r.signature, r.mint, sig)
      const next = { ...r, refundSignature: sig }
      if (watcher.latest?.signature === r.signature) watcher.setLatest(next)
      setNote(`Sent back. Signature ${sig.slice(0, 12)}…`)
    } catch (e) {
      setNote(`Refund failed: ${formatError(e)}`)
    } finally {
      setBusy(null)
    }
  }

  async function replayExample(ex: Example) {
    setBusy('replay:' + ex.signature)
    setNote(null)
    try {
      const got = await judgeSignature(
        { address: ex.receiver, network: 'mainnet · replay', rpcUrl: MAINNET_URL },
        ex.signature,
        settings.fiat,
        settings.voice,
      )
      if (!got.length) {
        // already judged before: show the stored receipt again
        const { $receipts } = await import('./data-access/store')
        const old = $receipts.get().find((r) => r.signature === ex.signature && r.address === ex.receiver)
        if (old) {
          setReplay(old)
          void announce(old.verdict, settings.voice)
        }
      } else setReplay(got[got.length - 1])
    } catch (e) {
      setNote(formatError(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <ShellUiPage>
      <CounterHeader address={account?.address} />

      <Modal
        animationType="fade"
        onRequestClose={() => {
          watcher.dismiss()
          setReplay(null)
        }}
        statusBarTranslucent
        transparent
        visible={!!shown}
      >
        <View className="flex-1 justify-center bg-black/80 p-4">
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
            {shown ? (
              <KachingVerdictCard
                fiat={settings.fiat}
                onDismiss={() => {
                  watcher.dismiss()
                  setReplay(null)
                }}
                onRefund={
                  shown === watcher.latest && account && shown.address === account.address.toString()
                    ? () => void doRefund(shown)
                    : undefined
                }
                receipt={shown}
                refunding={busy === 'refund'}
              />
            ) : null}
            {shown && note ? <Text className="mt-3 text-center text-sm text-white">{note}</Text> : null}
          </ScrollView>
        </View>
      </Modal>

      {note ? <Text className="text-sm text-neutral-600 dark:text-neutral-300">{note}</Text> : null}

      {!target ? (
        <>
          <Card className="w-full gap-3 p-4">
            <Card.Body className="gap-3">
              <Card.Title className="text-xl font-bold">Open the counter</Card.Title>
              <Card.Description>
                Prop your phone up at the till. Every payment that reaches your wallet is checked against Coingecko and
                read out loud in your currency — what it is really worth if you sell it, and whether the token is fake.
              </Card.Description>
              {!account ? (
                <Button onPress={() => void connect().catch((e) => setNote(formatError(e)))} testID="connect">
                  Connect wallet
                </Button>
              ) : (
                <SignInButton
                  account={account}
                  onDone={(a) => {
                    setNote(null)
                    setSignedInAs(a)
                  }}
                  onError={(e) => setNote(e)}
                  signIn={wallet.signIn}
                />
              )}
            </Card.Body>
          </Card>

          <Card className="w-full gap-3 p-4">
            <Card.Body className="gap-3">
              <Card.Title className="text-lg font-bold">Watch any address (read-only)</Card.Title>
              <Card.Description>
                Listen to a mainnet address without connecting — no signing, nothing moves.
              </Card.Description>
              <Input
                autoCapitalize="none"
                onChangeText={setWatchInput}
                placeholder="Solana address"
                value={watchInput}
              />
              <Button
                isDisabled={watchInput.trim().length < 32}
                onPress={() => setWatchAddress(watchInput.trim())}
                variant="outline"
              >
                Start listening
              </Button>
            </Card.Body>
          </Card>
        </>
      ) : (
        <ListeningPanel
          address={target.address}
          fiat={settings.fiat}
          isWatch={!!watchAddress}
          network={target.network}
          onClose={() => {
            setWatchAddress(null)
            setSignedInAs(null)
          }}
          onNote={setNote}
          status={watcher.status}
          statusError={watcher.error}
        />
      )}

      <Card className="w-full gap-2 p-4">
        <Card.Body className="gap-2">
          <Card.Title className="text-lg font-bold">Real mainnet payments to try</Card.Title>
          <Card.Description>
            Recorded mainnet transfers (read-only). Tap one to hear what the counter would have said to the person who
            received it.
          </Card.Description>
          {(EXAMPLES as Example[]).map((ex) => (
            <Pressable
              className="flex-row items-center gap-2 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800"
              disabled={!!busy}
              key={ex.signature}
              onPress={() => void replayExample(ex)}
              testID={`example-${ex.label}`}
            >
              <Ionicons
                color="#208AEF"
                name={busy === 'replay:' + ex.signature ? 'hourglass-outline' : 'play-circle-outline'}
                size={22}
              />
              <View className="flex-1">
                <Text className="font-semibold text-neutral-900 dark:text-white">
                  {ex.amount_ui.toLocaleString(undefined, { maximumFractionDigits: 4 })} {ex.symbol} received
                </Text>
                <Text className="text-xs text-neutral-500">
                  to {short(ex.receiver)} · tx {ex.signature.slice(0, 10)}…
                </Text>
              </View>
            </Pressable>
          ))}
        </Card.Body>
      </Card>
      <Text className="pb-6 text-center text-xs text-neutral-500">
        Data by Coingecko API · {coingeckoRoute() === 'proxy' ? 'via Ka-Ching proxy' : 'public endpoints'}
      </Text>
    </ShellUiPage>
  )
}

function CounterHeader({ address }: { address?: Address }) {
  if (!address) return null
  return <SeekerBadges address={address} />
}

function SeekerBadges({ address }: { address: Address }) {
  const sgt = useHasSeekerGenesisToken(address)
  const skr = useGetPrimarySkrDomain(address)
  const domain =
    (skr.data as { domain?: string } | null | undefined)?.domain ?? (typeof skr.data === 'string' ? skr.data : null)
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      <Text className="text-sm text-neutral-600 dark:text-neutral-300">
        Counter wallet {domain ?? short(address.toString())}
      </Text>
      {sgt.data ? (
        <View className="rounded-full bg-violet-600 px-2 py-0.5">
          <Text className="text-xs font-bold text-white">Seeker verified</Text>
        </View>
      ) : null}
    </View>
  )
}

function SignInButton({
  account,
  onDone,
  onError,
  signIn,
}: {
  account: NonNullable<ReturnType<typeof useMobileWallet>['account']>
  onDone: (address: string) => void
  onError: (msg: string) => void
  signIn: ReturnType<typeof useMobileWallet>['signIn']
}) {
  const { cluster } = useAppCluster()
  const m = useWalletSignIn({ account, cluster: cluster.id, signIn })
  return (
    <Button
      isDisabled={m.isPending}
      onPress={async () => {
        try {
          await m.mutateAsync('Open a Ka-Ching counter for this wallet. Payments to it will be read out loud.')
          onDone(account.address.toString())
        } catch (e) {
          onError(formatError(e))
        }
      }}
      testID="sign-in"
    >
      {m.isPending ? 'Waiting for wallet…' : `Sign in as ${short(account.address.toString())} and open`}
    </Button>
  )
}

function ListeningPanel({
  address,
  fiat,
  isWatch,
  network,
  onClose,
  onNote,
  status,
  statusError,
}: {
  address: string
  fiat: string
  isWatch: boolean
  network: string
  onClose: () => void
  onNote: (s: string | null) => void
  status: string
  statusError: string | null
}) {
  const [amount, setAmount] = useState('')
  const [token, setToken] = useState<AcceptToken>('SOL')
  const [q, setQ] = useState<PayQuote | null>(null)
  const [botBusy, setBotBusy] = useState(false)
  const { client, cluster } = useAppCluster()
  const plainNetwork = network.split(' ')[0]

  async function makeQuote() {
    const n = Number(amount.replace(/,/g, ''))
    if (!(n > 0)) return
    try {
      setQ(await quote(n, fiat, plainNetwork === 'mainnet' ? token : 'SOL', address, plainNetwork))
    } catch (e) {
      onNote(formatError(e))
    }
  }

  async function testCustomer(coin?: (typeof FORK_COINS)[number]) {
    setBotBusy(true)
    onNote(null)
    try {
      const lamports = q && q.token === 'SOL' ? q.tokenAmount * 1e9 : 10_000_000
      const sig = await demoCustomerPay({
        client,
        clusterId: cluster.id,
        lamports,
        mint: coin?.mint,
        rpcUrl: cluster.url,
        to: address,
        uiAmount: coin?.amount,
      })
      onNote(`Test customer paid on ${plainNetwork} (tx ${sig.slice(0, 10)}…) — listening`)
    } catch (e) {
      onNote(`Test customer unavailable: ${formatError(e)}`)
    } finally {
      setBotBusy(false)
    }
  }

  return (
    <Card className="w-full gap-3 p-4">
      <Card.Body className="gap-3">
        <View className="flex-row items-center gap-2">
          <View className={`h-3 w-3 rounded-full ${status === 'error' ? 'bg-red-500' : 'bg-green-500'}`} />
          <Text className="flex-1 font-semibold text-neutral-900 dark:text-white" testID="listening">
            {status === 'error' ? 'Connection problem — retrying' : 'Listening'} · {network} · {short(address)}
          </Text>
          <Pressable accessibilityLabel="Close counter" onPress={onClose}>
            <Ionicons color="#6B7280" name="close" size={20} />
          </Pressable>
        </View>
        {statusError ? <Text className="text-xs text-red-500">{statusError}</Text> : null}

        {!isWatch ? (
          <>
            <Text className="text-sm text-neutral-600 dark:text-neutral-300">
              Ask for an amount in {fiat.toUpperCase()}
            </Text>
            <View className="flex-row gap-2">
              <Input
                className="flex-1"
                keyboardType="decimal-pad"
                onChangeText={setAmount}
                placeholder={`e.g. ${fiat === 'krw' ? '24000' : '18'}`}
                value={amount}
                testID="amount"
              />
              <Button onPress={() => void makeQuote()} testID="make-qr">
                QR
              </Button>
            </View>
            {plainNetwork === 'mainnet' ? (
              <View className="flex-row gap-2">
                {ACCEPT_TOKENS.map((t) => (
                  <Pressable
                    className={`rounded-full px-3 py-1 ${t === token ? 'bg-blue-600' : 'bg-neutral-200 dark:bg-neutral-800'}`}
                    key={t}
                    onPress={() => setToken(t)}
                  >
                    <Text className={t === token ? 'text-white' : 'text-neutral-800 dark:text-neutral-200'}>{t}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {q ? (
              <View className="items-center gap-2 rounded-2xl bg-white p-4">
                <QRCode size={200} value={q.url} />
                <Text className="text-lg font-bold text-neutral-900">
                  {formatFiat(q.fiatAmount, q.fiat)} = {q.tokenAmount} {q.token}
                </Text>
                <Text className="text-xs text-neutral-500">Solana Pay · priced by Coingecko just now</Text>
                <Button onPress={() => void Share.share({ message: q.url })} size="sm" variant="outline">
                  Share payment link
                </Button>
              </View>
            ) : null}
            {hasDemoCustomer() && (plainNetwork === 'devnet' || plainNetwork === 'localnet') && !isWatch ? (
              <Button
                isDisabled={botBusy}
                onPress={() => void testCustomer()}
                testID="test-customer"
                variant="secondary"
              >
                {botBusy ? 'Test customer is paying…' : `Test customer pays in SOL (${plainNetwork})`}
              </Button>
            ) : null}
            {hasDemoCustomer() && plainNetwork === 'localnet' && !isWatch
              ? FORK_COINS.map((c) => (
                  <Button
                    isDisabled={botBusy}
                    key={c.mint}
                    onPress={() => void testCustomer(c)}
                    testID={`test-customer-${c.label}`}
                    variant="outline"
                  >
                    {`Test customer pays ${c.amount.toLocaleString()} ${c.label}`}
                  </Button>
                ))
              : null}
          </>
        ) : (
          <Text className="text-sm text-neutral-600 dark:text-neutral-300">
            Read-only. New transfers to this address are judged and read out as they land.
          </Text>
        )}
      </Card.Body>
    </Card>
  )
}
