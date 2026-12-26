import { createCueReceiver, type CueChannel } from 'everlight-engine/interface'

export type HudSettings = {
  language: 'ko' | 'en'
  fontSize: number
  muted: boolean
  reducedMotion: boolean
}

export type AlertDelivery = {
  key: string
  channel: CueChannel
  text: string
  fontSize: number
}

export type AlertStream = {
  gap: boolean
  entries: { key: string; timeUs: number; cue: string }[]
}

// Localize one logical receiver without changing the publisher key or route acknowledgements.
export function createAlertReceiver() {
  const receive = createCueReceiver()
  return (
    scope: string,
    key: string,
    settings: HudSettings,
    current: () => boolean,
    send: (delivery: AlertDelivery) => boolean,
  ) =>
    receive(scope, key, settings, current, (channel) =>
      send({
        key,
        channel,
        text: settings.language === 'ko' ? '위험' : 'Danger',
        fontSize: settings.fontSize,
      }),
    )
}
