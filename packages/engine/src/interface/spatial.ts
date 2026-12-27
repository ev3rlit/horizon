import { projectMarker } from '../ui/navigation.js'

/** One authorized observation, with the same target and opaque basis as its nonvisual view. */
export type InterfaceMarker = Readonly<{
  id: string
  target: string
  basis: string
  ratio: number
  /** Homogeneous coordinates from the presenting camera, before perspective division. */
  clip: readonly [number, number, number, number]
  /** Optional result of the host's depth test. Omission requests frustum clipping only. */
  occluded?: boolean
}>

export type MarkerCommand = Pick<InterfaceMarker, 'id' | 'target' | 'basis' | 'ratio'> &
  Readonly<{ x: number; y: number }>

type Viewport = Readonly<Parameters<typeof projectMarker>[1]>

export type MarkerFrame = Readonly<{
  viewport: Viewport
  commands: readonly MarkerCommand[]
  total: number
  below: number
}>

/** Project current public observations into CSS pixels and count the unrounded ratios below a threshold.
 * Supply undefined for denied views. Replace the whole frame on invalidation, including input targets.
 * The optional instrumentation hook counts CPU command construction, not device presentation. */
export function projectMarkers(
  markers: readonly (InterfaceMarker | undefined)[],
  viewport: Viewport,
  threshold = 0.2,
  onCommand?: (command: MarkerCommand) => void,
): MarkerFrame {
  if (!Number.isFinite(threshold)) throw new RangeError('interface.threshold')
  const { left, top, width, height } = viewport
  const bounds = Object.freeze({ left, top, width, height })
  const seen = new Set<string>()
  const commands: MarkerCommand[] = []
  let below = 0
  for (const marker of markers) {
    if (marker === undefined) continue
    const { id, target, basis, ratio, clip, occluded } = marker
    if (
      typeof id !== 'string' ||
      !id ||
      typeof target !== 'string' ||
      !target ||
      typeof basis !== 'string' ||
      !basis ||
      !Number.isFinite(ratio) ||
      seen.has(id)
    )
      throw new RangeError('interface.marker')
    seen.add(id)
    // Visibility affects drawing and picking only. The subject can still query this observation.
    if (ratio < threshold) below++
    const point = projectMarker(clip, bounds)
    if (!point || occluded || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    const command = Object.freeze({ id, target, basis, ratio, x: point.x, y: point.y })
    commands.push(command)
    onCommand?.(command)
  }
  return Object.freeze({ viewport: bounds, commands: Object.freeze(commands), total: seen.size, below })
}

/** Hit-test the displayed frame in reverse paint order. The owner must still validate the returned basis. */
export function pickMarker(frame: MarkerFrame, x: number, y: number, radius: number) {
  const { left, top, width, height } = frame.viewport
  if (
    !Number.isFinite(radius) ||
    radius < 0 ||
    x < left ||
    x >= left + width ||
    y < top ||
    y >= top + height
  )
    return
  return frame.commands.findLast((point) => Math.hypot(point.x - x, point.y - y) <= radius)
}

/** Speech supplies assistive text to a live region. Only sound requests audible output. */
export type CueChannel = 'caption' | 'sound' | 'flash' | 'speech'

/** Keep one receipt per scoped publication for the lifetime of a logical receiver.
 * A true send result acknowledges that route only, without inferring human perception. */
export function createCueReceiver() {
  const receipts = new Map<string, { pending: Set<CueChannel>; sending: boolean }>()
  return (
    scope: string,
    key: string,
    settings: { muted: boolean; reducedMotion: boolean },
    current: () => boolean,
    send: (channel: CueChannel) => boolean,
  ): boolean => {
    if (!scope || !key || !current()) return false
    const id = JSON.stringify([scope, key])
    let receipt = receipts.get(id)
    if (!receipt) {
      const pending = new Set<CueChannel>(['caption', settings.muted ? 'speech' : 'sound'])
      if (!settings.reducedMotion) pending.add('flash')
      receipt = { pending, sending: false }
      receipts.set(id, receipt)
    }
    if (receipt.sending) return false
    receipt.sending = true
    try {
      for (const channel of receipt.pending) {
        if (!current()) return false
        // A preference change can suppress a pending device but cannot republish a past event.
        if ((channel === 'sound' && settings.muted) || (channel === 'flash' && settings.reducedMotion)) {
          receipt.pending.delete(channel)
          continue
        }
        try {
          if (send(channel) === true) receipt.pending.delete(channel)
        } catch {
          // Other routes still run. Retry only failed routes with the original key.
        }
      }
      return current() && receipt.pending.size === 0
    } finally {
      receipt.sending = false
    }
  }
}
