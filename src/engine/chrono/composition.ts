import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { LoadLocation, ParseInLocation, RFC3339Nano, UTC, Unix } from './go/index.js'
import { seconds, span, type Span } from './units.js'
import type { Seconds } from '../composition/schema.js'

const text = z.string().min(1).max(128)
const interval = text.refine((source) => {
  try {
    span(source)
    return true
  } catch {
    return false
  }
}, 'Expected a Go duration')
const positive = interval.refine((source) => {
  try {
    return span(source).Nanoseconds() > 0n
  } catch {
    return false
  }
}, 'Expected a positive duration')
const integer = z.int().min(-1000000).max(1000000)
const adjustmentSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('zone'),
      name: text.refine((name) => name !== 'Local', 'Specify an IANA zone or UTC'),
    }),
    z.strictObject({ kind: z.literal('calendar'), years: integer, months: integer, days: integer }),
    z.strictObject({ kind: z.literal('shift'), by: interval }),
    z.strictObject({ kind: z.enum(['round', 'truncate']), by: positive }),
  ])
  .readonly()
export const instantSchema = z
  .strictObject({
    at: text.regex(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/,
    ),
    steps: z.array(adjustmentSchema).max(128).readonly(),
  })
  .readonly()
const rateSchema = z.strictObject({ game: positive, elapsed: positive }).readonly()
export const clockSchema = z
  .strictObject({
    version: z.literal(1),
    origin: instantSchema,
    rate: rateSchema,
  })
  .readonly()

export type Adjustment = z.infer<typeof adjustmentSchema>
export type InstantSpec = z.infer<typeof instantSchema>
export type ClockSpec = z.infer<typeof clockSchema>
export const inZone = (name: string): Adjustment => ({ kind: 'zone', name })
export const calendar = ({
  years = 0,
  months = 0,
  days = 0,
}: {
  years?: number
  months?: number
  days?: number
}): Adjustment => ({ kind: 'calendar', years, months, days })
export const shift = (by: Span): Adjustment => ({ kind: 'shift', by: span(by).String() })
export const roundTo = (by: Span): Adjustment => ({ kind: 'round', by: span(by).String() })
export const truncateTo = (by: Span): Adjustment => ({ kind: 'truncate', by: span(by).String() })

/** Extending a declaration keeps every operation, including the order of zone changes. */
export function instant(source: string | InstantSpec, ...steps: Adjustment[]): InstantSpec {
  return instantSchema.parse(
    typeof source === 'string'
      ? { at: source, steps }
      : {
          at: source.at,
          steps: [...source.steps, ...steps],
        },
  )
}

function evaluate(spec: InstantSpec) {
  // UTC as the parser's default avoids guessing a location from the machine's offset.
  let time = ParseInLocation(RFC3339Nano, spec.at, UTC)
  for (const step of spec.steps) {
    switch (step.kind) {
      case 'zone':
        time = time.In(LoadLocation(step.name))
        break
      case 'calendar':
        time = time.AddDate(step.years, step.months, step.days)
        break
      case 'shift':
        time = time.Add(span(step.by))
        break
      case 'round':
        time = time.Round(span(step.by))
        break
      case 'truncate':
        time = time.Truncate(span(step.by))
        break
    }
  }
  return time
}
export const resolveTime = (spec: InstantSpec) => evaluate(instantSchema.parse(spec))
export const format = (spec: InstantSpec, layout = RFC3339Nano) => resolveTime(spec).Format(layout)
export const difference = (end: InstantSpec, start: InstantSpec) =>
  resolveTime(end).Sub(resolveTime(start))

/** A rational rate expresses e.g. one world hour per real second without drift. */
export const rate = (game: Span, elapsed: Span = '1s') =>
  rateSchema.parse({ game: span(game).String(), elapsed: span(elapsed).String() })
export const clock = (origin: InstantSpec, speed = rate('1s')) =>
  clockSchema.parse({ version: 1, origin, rate: speed })

/** Seek by absolute elapsed time, with no host timers or mutable clock in the IR. */
export function compileClock(document: unknown) {
  checkTree(document)
  const spec = clockSchema.parse(document)
  // Normalize authoring spellings such as "1h" and "3600s" in the IR.
  // Calendar adjustments remain ordered; an elapsed day is not a calendar day.
  const ir = clockSchema.parse({
    ...spec,
    rate: rate(spec.rate.game, spec.rate.elapsed),
    origin: {
      ...spec.origin,
      steps: spec.origin.steps.map((step) =>
        'by' in step ? { ...step, by: span(step.by).String() } : step,
      ),
    },
  })
  const origin = evaluate(ir.origin)
  const game = span(ir.rate.game).Nanoseconds()
  const elapsed = span(ir.rate.elapsed).Nanoseconds()
  const epoch = origin.UnixNano()
  const perTick = 1000n * game
  // A scaled calendar can span centuries. Only the rate terms are Go
  // Durations. Keep the absolute target in nanoseconds across the whole seek.
  const atTick = (ticks: bigint) => Unix(0n, epoch + (ticks * perTick) / elapsed).In(origin.Location())
  return Object.freeze({
    ir,
    timeAt(at: Seconds) {
      return atTick(BigInt(Math.round(seconds(at) * 1e6)))
    },
    /** First simulation tick at or after the requested world time. */
    elapsedAt(target: InstantSpec) {
      const delta = resolveTime(target).UnixNano() - epoch
      if (delta < 0n) throw new RangeError('Target precedes the clock origin')
      const ticks = (delta * elapsed + perTick - 1n) / perTick
      const at = seconds(Number(ticks) / 1e6)
      // Extremely fast clocks can jump outside the representable range
      // between a valid calendar target and the first simulation tick.
      atTick(ticks)
      return at
    },
  })
}
