import Ionicons from '@expo/vector-icons/Ionicons'
import { Button } from 'heroui-native/button'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import type { Receipt } from '../data-access/store'
import { formatFiat, type VerdictKind } from '../util/verdict'

const STYLE: Record<VerdictKind, { bg: string; icon: keyof typeof Ionicons.glyphMap; label: string }> = {
  discount: { bg: '#B45309', icon: 'alert-circle', label: 'PAPER VALUE ONLY' },
  genuine: { bg: '#15803D', icon: 'checkmark-circle', label: 'PAID' },
  lookalike: { bg: '#B91C1C', icon: 'close-circle', label: 'FAKE TOKEN' },
  unknown: { bg: '#B91C1C', icon: 'help-circle', label: 'NO MARKET' },
  worthless: { bg: '#B91C1C', icon: 'trash-bin', label: 'NEARLY WORTHLESS' },
}

export function KachingVerdictCard({
  fiat,
  onDismiss,
  onRefund,
  receipt,
  refunding,
}: {
  fiat: string
  onDismiss?: () => void
  onRefund?: () => void
  receipt: Receipt
  refunding?: boolean
}) {
  const [showData, setShowData] = useState(false)
  const v = receipt.verdict
  const s = STYLE[v.kind]
  const amount = v.amountUi.toLocaleString(undefined, { maximumFractionDigits: 6 })

  return (
    <View className="w-full gap-3 rounded-3xl p-5" style={{ backgroundColor: s.bg }} testID={`verdict-${v.kind}`}>
      <View className="flex-row items-center gap-2">
        <Ionicons color="white" name={s.icon} size={28} />
        <Text className="text-sm font-bold tracking-widest text-white">{s.label}</Text>
        <Text className="ml-auto text-xs text-white/80">{receipt.network}</Text>
      </View>
      <Text className="text-3xl font-extrabold text-white">{v.headline}</Text>
      <Text className="text-base text-white/90">
        {amount} {v.symbol}
        {v.kind !== 'genuine' && v.bookFiat > 0 ? ` · paper ${formatFiat(v.bookFiat, fiat)}` : ''}
      </Text>
      {v.reasons.map((r) => (
        <Text className="text-sm text-white" key={r}>
          • {r}
        </Text>
      ))}
      <Text className="text-xs text-white/80">
        From {receipt.from ? `${receipt.from.slice(0, 4)}…${receipt.from.slice(-4)}` : 'unknown'} · tx {receipt.signature.slice(0, 8)}…
      </Text>
      <Pressable accessibilityLabel="Show the data behind this verdict" onPress={() => setShowData((x) => !x)}>
        <Text className="text-xs font-semibold text-white underline">{showData ? 'Hide the data' : 'Show the data'} · Data by Coingecko API</Text>
      </Pressable>
      {showData ? (
        <View className="gap-1 rounded-xl bg-black/25 p-3">
          {v.evidence.map((e) => (
            <Text className="font-mono text-[11px] text-white" key={e.endpoint + e.field}>
              {e.endpoint} → {e.field} = {e.value}
            </Text>
          ))}
        </View>
      ) : null}
      <View className="flex-row gap-2">
        {onRefund && receipt.from && !receipt.refundSignature ? (
          <Button className="flex-1" isDisabled={refunding} onPress={onRefund} variant="secondary">
            {refunding ? 'Waiting for wallet…' : v.kind === 'genuine' ? 'Refund' : 'Send it back'}
          </Button>
        ) : null}
        {receipt.refundSignature ? (
          <Text className="flex-1 self-center text-sm font-semibold text-white">Returned · {receipt.refundSignature.slice(0, 8)}…</Text>
        ) : null}
        {onDismiss ? (
          <Button className="flex-1" onPress={onDismiss} variant="tertiary">
            Next customer
          </Button>
        ) : null}
      </View>
    </View>
  )
}
