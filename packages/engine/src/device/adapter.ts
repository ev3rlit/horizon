import { freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { err, issue, ok, type Result } from '../result.js'
import { valid, type Catalog, type Channel } from './catalog.js'

/** One observed transition, normalized to the session clock in microseconds. */
export interface Sample {
  readonly sourceId: string
  readonly sourceEpoch: number
  readonly sequence: number
  readonly atUs: number
  readonly channel: string
  readonly value: unknown
  readonly repeat?: boolean
}

export type Emit = (sample: Sample) => unknown
export type Disconnect = (sourceId: string, sourceEpoch: number, atUs: number) => void
export interface AdapterOptions {
  catalog: Catalog
  sourceId: string
  sourceEpoch: number
  emit: Emit
  disconnect?: Disconnect
}

function refuse(code: string) {
  return err(issue(code, { phase: 'runtime', kind: 'rejection' }))
}

/** Convert a calibrated scalar at ingress. Replay already carries normalized values. */
export function normalize(channel: Channel, raw: unknown): Result<unknown> {
  if (channel.direction === 'output') return refuse('input.direction')
  let value = raw
  if (channel.rawRange) {
    const [lo, hi] = channel.rawRange
    if (
      typeof raw !== 'number' ||
      !Number.isFinite(raw) ||
      raw < lo ||
      raw > hi ||
      !channel.range ||
      !(lo < hi)
    )
      return refuse('input.range')
    const [a, b] = channel.range
    value = raw === lo ? a : raw === hi ? b : a + ((raw - lo) / (hi - lo)) * (b - a)
  }
  return valid(channel, value)
    ? ok(typeof value === 'object' ? freeze(structuredClone(value)) : value)
    : refuse('input.value')
}

/** Bind an immutable catalog to one physical, virtual or replay connection. */
export function adapter({ catalog, sourceId, sourceEpoch, emit, disconnect }: AdapterOptions) {
  if (!id.safeParse(sourceId).success || !Number.isSafeInteger(sourceEpoch) || sourceEpoch < 1)
    throw new RangeError('device.identity')
  let open = true,
    lastTime = -1,
    sequence = 0
  return Object.freeze({
    get connected() {
      return open
    },
    get lastActive() {
      return lastTime < 0 ? undefined : lastTime
    },
    available(channel: string) {
      return open && Object.hasOwn(catalog, channel) && catalog[channel].direction !== 'output'
    },
    submit(channel: string, raw: unknown, atUs: number, repeat = false): Result<Sample> {
      if (!open) return refuse('input.generation')
      if (!Number.isSafeInteger(atUs) || atUs < 0 || atUs < lastTime) return refuse('input.order')
      if (!Object.hasOwn(catalog, channel)) return refuse('input.channel')
      const value = normalize(catalog[channel], raw)
      if (!value.ok) return value
      const sample = Object.freeze({
        sourceId,
        sourceEpoch,
        sequence: ++sequence,
        atUs,
        channel,
        value: value.value,
        ...(repeat ? { repeat: true } : {}),
      })
      lastTime = atUs
      emit(sample)
      return ok(sample)
    },
    close(atUs: number) {
      if (!open) return
      if (!Number.isSafeInteger(atUs) || atUs < 0) throw new RangeError('input.order')
      open = false
      disconnect?.(sourceId, sourceEpoch, Math.max(atUs, lastTime))
    },
  })
}

/** Connect a virtual adapter to an immutable scenario on an explicit clock. */
export function timeline(
  options: AdapterOptions,
  steps: readonly Pick<Sample, 'atUs' | 'value' | 'channel'>[],
) {
  let cursor = 0
  const stream = adapter(options)
  const entries = steps.map(({ atUs, channel, value }, i) => {
    if (!Number.isSafeInteger(atUs) || atUs < 0 || (i > 0 && atUs < steps[i - 1].atUs))
      throw new RangeError('input.order')
    if (!stream.available(channel) || !normalize(options.catalog[channel], value).ok)
      throw new RangeError('input.value')
    return { atUs, channel, value: structuredClone(value) }
  })
  return {
    advance(throughUs: number): Result<number> {
      if (!Number.isSafeInteger(throughUs) || throughUs < 0) return refuse('input.order')
      const start = cursor
      while (cursor < entries.length && entries[cursor].atUs <= throughUs) {
        const { channel, value, atUs } = entries[cursor]
        const result = stream.submit(channel, value, atUs)
        if (!result.ok) return result
        cursor++
      }
      return ok(cursor - start)
    },
    close: stream.close,
  }
}
