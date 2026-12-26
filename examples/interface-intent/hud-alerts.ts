export type HudSettings = {
  language: 'ko' | 'en'
  fontSize: number
  muted: boolean
  reducedMotion: boolean
}

export type AlertDelivery = {
  key: string
  channel: 'caption' | 'sound' | 'flash' | 'speech'
  text: string
  fontSize: number
}

export type AlertStream = {
  gap: boolean
  entries: { key: string; timeUs: number; cue: string }[]
}

type Channel = AlertDelivery['channel']
type Progress = { pending: Set<Channel>; sending: boolean }

/** Retain one logical receiver at the host across media and reconnects. Only delivery bits survive, never text. */
export function createAlertReceiver() {
  const receipts = new Map<string, Progress>()
  return (
    scope: string,
    key: string,
    settings: HudSettings,
    current: () => boolean,
    send: (delivery: AlertDelivery) => boolean,
  ) => {
    const id = JSON.stringify([scope, key])
    let receipt = receipts.get(id)
    if (!receipt) {
      const pending = new Set<Channel>(['caption'])
      pending.add(settings.muted ? 'speech' : 'sound')
      if (!settings.reducedMotion) pending.add('flash')
      receipt = { pending, sending: false }
      receipts.set(id, receipt)
    }
    if (receipt.sending) return false
    receipt.sending = true
    try {
      for (const channel of receipt.pending) {
        if (!current()) return false
        // A preference change may suppress a pending device, never add a new route to an old cue.
        if ((channel === 'sound' && settings.muted) || (channel === 'flash' && settings.reducedMotion)) {
          receipt.pending.delete(channel)
          continue
        }
        const text = settings.language === 'ko' ? '위험' : 'Danger'
        try {
          if (send({ key, channel, text, fontSize: settings.fontSize })) receipt.pending.delete(channel)
        } catch {
          // Only the failed route remains outstanding. The host retries with this same key.
        }
      }
      return current() && receipt.pending.size === 0
    } finally {
      receipt.sending = false
    }
  }
}
