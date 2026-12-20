import { z } from 'zod'
import {
  asIssue,
  clock,
  clockSchema,
  compileClock,
  duration,
  instant,
  inZone,
  rate,
  resolveTime,
  seconds,
  type SourcePath,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { remapSource } from './locations.js'
import { elapsed } from './program.js'
import { inputFile, reject, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

const shape = clockSchema.unwrap().shape
const origin = shape.origin.unwrap().shape
const rates = shape.rate.unwrap().shape
const step = origin.steps.unwrap().element
const zone = step.unwrap().options[0].shape.name
const doc = z.strictObject({ ...source, passThrough })
type Spec = z.output<typeof clockSchema>

function invalid(error: unknown, path: SourcePath): never {
  reject(
    'time.invalid',
    path,
    '달력 시각과 시간대를 확인하세요.',
    {},
    asIssue(error, 'validation', 'clock.invalid'),
  )
}

// An invalid named zone or calendar date can survive schema validation.
// Ask the public time interpreter for the first failing prefix only on
// failure. Clock evaluation and rounding stay in the engine.
function prepare(spec: Spec, flags = false) {
  try {
    return compileClock(spec)
  } catch (error) {
    const { at, steps } = spec.origin
    for (let i = 0; i <= steps.length; i++) {
      try {
        resolveTime(instant(at, ...steps.slice(0, i)))
      } catch {
        if (!i) invalid(error, flags ? ['arguments', 'origin'] : ['origin', 'at'])
        const path: SourcePath =
          steps[i - 1].kind === 'zone' ? ['origin', 'steps', i - 1, 'name'] : ['origin', 'steps', i - 1]
        invalid(error, flags ? ['arguments', 'zone'] : path)
      }
    }
    invalid(error, flags ? ['arguments', 'rate'] : ['rate'])
  }
}
const read = (value: unknown) => prepare(clockSchema.parse(value))

export const calendarClock: Resource = {
  kind: 'clock',
  aliases: ['clocks'],
  summary: 'A calendar origin, ordered adjustments and a rational game-time rate',
  schemas: { clock: clockSchema, instant: shape.origin, 'clock-adjustment': step },
  operations: [
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      summary: 'Declare a calendar origin and the amount of game time per elapsed interval',
      args: z.strictObject({
        origin: origin.at.describe('RFC3339 start with an explicit offset'),
        zone: zone.describe('UTC or an explicit IANA time zone').optional(),
        rate: rates.game.describe('Game duration per interval (default 1s)').optional(),
        elapsed: rates.elapsed.describe('Elapsed interval (default 1s)').optional(),
        passThrough,
      }),
      result: clockSchema,
      run(_, args) {
        const start = instant(args.origin, ...(args.zone ? [inZone(args.zone)] : []))
        return prepare(clock(start, rate(args.rate ?? '1s', args.elapsed)), true).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append time-zone, calendar, shift or rounding adjustments to the origin',
      args: doc.extend({ with: inputFile('Clock adjustment or array of adjustments (- for stdin)') }),
      result: clockSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const base = await readSource(files, args)
        const spec = base.interpret(clockSchema.parse)
        const extra = await readOperand(files, args.with, 'with')
        const additions = extra.interpret((raw) =>
          Array.isArray(raw) ? z.array(step).parse(raw) : [step.parse(raw)],
        )
        const start = spec.origin.steps.length
        const locate = remapSource(base.diagnose, extra.diagnose, ([key, steps, i, ...path]) => {
          if (key === 'origin' && steps === 'steps' && typeof i === 'number' && i >= start)
            return Array.isArray(extra.value) ? [i - start, ...path] : path
        })
        // The total step limit belongs to the composed declaration.
        const next = clock(instant(spec.origin, ...additions), spec.rate)
        located(locate, () => prepare(next))
        return next
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the clock and resolve its starting instant',
      args: doc,
      result: z.union([clockSchema, z.strictObject({ valid: z.literal(true), origin: z.string() })]),
      async run({ env }, args) {
        const input = await readSource(env, args)
        const plan = input.interpret(read)
        return args.passThrough ? input.value : { valid: true, origin: plan.timeAt(seconds(0)).toJSON() }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Normalize duration spellings and preserve calendar steps',
      args: doc,
      result: clockSchema,
      async run({ env }, args) {
        return (await readSource(env, args)).interpret(read).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary:
        'Translate elapsed time or a calendar target into a simulation tick and its calendar time',
      args: z.strictObject({
        ...source,
        at: text.describe('Seconds, Go duration or RFC3339 target'),
        layout: z.string().min(1).max(256).describe('Optional Go time layout').optional(),
      }),
      result: z.strictObject({
        elapsed: z.number(),
        time: z.string(),
        formatted: z.string().optional(),
      }),
      async run({ env }, args) {
        const plan = (await readSource(env, args)).interpret(read)
        const at = elapsed(args.at, plan)
        try {
          const tick = duration(at)
          const time = plan.timeAt(tick)
          return {
            elapsed: tick,
            time: time.toJSON(),
            ...(args.layout && { formatted: time.Format(args.layout) }),
          }
        } catch (error) {
          invalid(error, ['arguments', 'at'])
        }
      },
    }),
  ],
}
