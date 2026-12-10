import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { announce } from '../util/announce'
import { latestSignatures, readIncoming } from './incoming'
import { $settings, addReceipt, evaluate, type Receipt } from './store'

export type WatchTarget = { address: string; rpcUrl: string; network: string }

const POLL_MS = 2500

/** Judge one transaction for one receiving address and store + announce every incoming transfer in it. */
export async function judgeSignature(target: WatchTarget, signature: string, fiat: string, voice: boolean) {
  const transfers = await readIncoming(target.rpcUrl, target.address, signature)
  const receipts: Receipt[] = []
  for (const t of transfers) {
    const verdict = await evaluate(t, fiat)
    const r: Receipt = { ...t, address: target.address, judgedAt: Date.now(), network: target.network, verdict }
    if (addReceipt(r)) {
      receipts.push(r)
      await announce(verdict, voice)
    }
  }
  return receipts
}

export function useCounterWatcher(target: WatchTarget | null) {
  const settings = useStore($settings)
  const [latest, setLatest] = useState<Receipt | null>(null)
  const [status, setStatus] = useState<'idle' | 'listening' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const baseline = useRef<string | undefined>(undefined)
  const busy = useRef(false)
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  useEffect(() => {
    if (!target) {
      setStatus('idle')
      return
    }
    let stopped = false
    baseline.current = undefined
    setStatus('listening')
    setError(null)

    const tick = async () => {
      if (busy.current || stopped) return
      busy.current = true
      try {
        if (baseline.current === undefined) {
          const sigs = await latestSignatures(target.rpcUrl, target.address, 1)
          baseline.current = sigs[0]?.signature ?? ''
        } else {
          const sigs = await latestSignatures(target.rpcUrl, target.address, 10, baseline.current || undefined)
          if (sigs.length) {
            baseline.current = sigs[0].signature
            for (const s of [...sigs].reverse()) {
              const got = await judgeSignature(target, s.signature, settingsRef.current.fiat, settingsRef.current.voice)
              if (got.length && !stopped) setLatest(got[got.length - 1])
            }
          }
        }
        if (!stopped) {
          setStatus('listening')
          setError(null)
        }
      } catch (e) {
        if (!stopped) {
          setStatus('error')
          setError(e instanceof Error ? e.message : String(e))
        }
      } finally {
        busy.current = false
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [target?.address, target?.rpcUrl, target?.network])

  const dismiss = useCallback(() => setLatest(null), [])
  return { dismiss, error, latest, setLatest, status }
}
