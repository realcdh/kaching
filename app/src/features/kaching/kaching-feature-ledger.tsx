import { useStore } from '@nanostores/react'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { formatError } from '@/features/wallet/util/format-error'

import { $receipts, $settings, clearReceipts, evaluate } from './data-access/store'
import { KachingVerdictCard } from './ui/verdict-card'
import { formatFiat } from './util/verdict'

const FIATS = ['usd', 'krw', 'eur', 'jpy', 'inr', 'php', 'ngn', 'vnd', 'idr', 'brl']

export function KachingFeatureLedger() {
  // Replayed examples are someone else's mainnet transfers: never count them as takings.
  const receipts = useStore($receipts).filter((r) => !r.network.includes('replay'))
  const settings = useStore($settings)
  // "Now" values are in the currency that was set when they were fetched; a currency change clears them
  // (otherwise a total fetched in won was shown with a dollar sign).
  const [nowAll, setNow] = useState<{ fiat: string; v: Record<string, number> }>({ fiat: settings.fiat, v: {} })
  const now = nowAll.fiat === settings.fiat ? nowAll.v : {}
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  // Totals at receive time stay in USD: each receipt was priced in whatever currency was set then.
  const totalPaper = receipts.reduce((s, r) => s + r.verdict.bookUsd, 0)
  const totalSell = receipts.reduce((s, r) => s + r.verdict.sellUsd, 0)
  const nowTotal = Object.keys(now).length ? receipts.reduce((s, r) => s + (now[r.signature + r.mint] ?? 0), 0) : null

  async function reprice() {
    setBusy(true)
    setErr(null)
    try {
      const out: Record<string, number> = {}
      const fiat = settings.fiat
      for (const r of receipts) out[r.signature + r.mint] = (await evaluate(r, fiat)).sellFiat
      setNow({ fiat, v: out })
    } catch (e) {
      setErr(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ShellUiPage>
      <Card className="w-full gap-2 p-4">
        <Card.Body className="gap-2">
          <Card.Title className="text-xl font-bold">Takings</Card.Title>
          <Text className="text-neutral-700 dark:text-neutral-200">
            {receipts.length} payments · paper {formatFiat(totalPaper, 'usd')} · sellable when received{' '}
            {formatFiat(totalSell, 'usd')}
          </Text>
          {nowTotal != null ? (
            <Text className="text-lg font-bold text-neutral-900 dark:text-white" testID="now-total">
              Sellable right now: {formatFiat(nowTotal, settings.fiat)}
            </Text>
          ) : null}
          {err ? <Text className="text-xs text-red-500">{err}</Text> : null}
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              isDisabled={busy || !receipts.length}
              onPress={() => void reprice()}
              variant="outline"
            >
              {busy ? 'Checking Coingecko…' : 'What is it worth now?'}
            </Button>
            <Button isDisabled={!receipts.length} onPress={clearReceipts} variant="ghost">
              Clear
            </Button>
          </View>
          <Text className="text-xs text-neutral-500">Currency</Text>
          <View className="flex-row flex-wrap gap-2">
            {FIATS.map((f) => (
              <Pressable
                className={`rounded-full px-3 py-1 ${f === settings.fiat ? 'bg-blue-600' : 'bg-neutral-200 dark:bg-neutral-800'}`}
                key={f}
                onPress={() => $settings.set({ ...settings, fiat: f })}
                testID={`fiat-${f}`}
              >
                <Text className={f === settings.fiat ? 'text-white' : 'text-neutral-800 dark:text-neutral-200'}>
                  {f.toUpperCase()}
                </Text>
              </Pressable>
            ))}
            <Pressable
              className={`rounded-full px-3 py-1 ${settings.voice ? 'bg-green-600' : 'bg-neutral-200 dark:bg-neutral-800'}`}
              onPress={() => $settings.set({ ...settings, voice: !settings.voice })}
            >
              <Text className={settings.voice ? 'text-white' : 'text-neutral-800 dark:text-neutral-200'}>
                Voice {settings.voice ? 'on' : 'off'}
              </Text>
            </Pressable>
          </View>
        </Card.Body>
      </Card>
      {receipts.map((r) => {
        const key = r.signature + r.mint
        return open === key ? (
          <KachingVerdictCard fiat={settings.fiat} key={key} onDismiss={() => setOpen(null)} receipt={r} />
        ) : (
          <Pressable
            className="flex-row items-center gap-3 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800"
            key={key}
            onPress={() => setOpen(key)}
          >
            <View
              className={`h-3 w-3 rounded-full ${r.verdict.kind === 'genuine' ? 'bg-green-600' : r.verdict.kind === 'discount' ? 'bg-amber-600' : 'bg-red-600'}`}
            />
            <View className="flex-1">
              <Text className="font-semibold text-neutral-900 dark:text-white">{r.verdict.headline}</Text>
              <Text className="text-xs text-neutral-500">
                {r.amountUi.toLocaleString(undefined, { maximumFractionDigits: 4 })} {r.verdict.symbol} · {r.network}
                {now[key] != null ? ` · now ${formatFiat(now[key], settings.fiat)}` : ''}
              </Text>
            </View>
          </Pressable>
        )
      })}
      <Text className="pb-6 text-center text-xs text-neutral-500">Data by Coingecko API</Text>
    </ShellUiPage>
  )
}
