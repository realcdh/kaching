import * as Haptics from 'expo-haptics'
import * as Speech from 'expo-speech'

import type { Verdict } from './verdict'

/** Say the verdict out loud and buzz, so the seller knows without looking at the screen. */
export async function announce(v: Verdict, voice: boolean) {
  try {
    if (v.kind === 'genuine') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } else if (v.kind === 'discount') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
    } else {
      // three hard pulses for anything that should stop the handover
      for (let i = 0; i < 3; i++) {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
        await new Promise((r) => setTimeout(r, 180))
      }
    }
  } catch {
    // haptics unavailable (some emulators) — the voice still carries the message
  }
  if (voice) {
    Speech.stop()
    Speech.speak(v.spoken, {
      language: 'en-US',
      pitch: v.kind === 'genuine' ? 1.1 : 0.8,
      rate: v.kind === 'genuine' ? 1.0 : 0.92,
    })
  }
}
