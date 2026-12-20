import { z } from 'zod'
import { marker, markerSchema, playheadSchema } from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { effectParts } from './effect-authoring.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { orderedOrigins } from './ordered-parts.js'
import { markerParts, prepareHead } from './playhead-authoring.js'
import { atOrTick, elapsed, exactPlay, play, program, simulate, tick } from './program.js'
import { inputFile, reject, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

const input = z.strictObject({ ...source, passThrough })
const index = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .describe('Zero-based playhead marker index')
function select(head: z.infer<typeof playheadSchema>, id: string) {
  const found = head.markers?.[Number(id)]
  if (!found) reject('marker.missing', ['resource', 'id'], '재생 마커 번호를 확인하세요.', { id })
  return found
}

export const markers: Resource = {
  kind: 'marker',
  aliases: ['markers'],
  identifier: index,
  summary: 'An ordered group of effects at a local playhead position',
  schemas: { marker: markerSchema, markers: markerParts.schema },
  async identifiers({ env, file }) {
    if (!file) return []
    return (await prepareHead(env, { file })).ir.markers?.map((_, i) => String(i)) ?? []
  },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Place one effect or a list at a local position before binding to a playhead',
      args: input.extend({
        at: play.at.unwrap().describe('Local position in seconds or as a duration'),
      }),
      result: markerSchema,
      async run({ env }, args) {
        const at = elapsed(args.at)
        return marker(at, effectParts.read(await readSource(env, args)))
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append effects to a marker without changing its position',
      args: input.extend({ with: inputFile('Effect or ordered list to append (- for stdin)') }),
      result: markerSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const base = await readSource(files, args)
        const current = base.interpret(markerSchema.parse)
        const more = await readOperand(files, args.with, 'with')
        const rest = effectParts.read(more)
        const diagnose = orderedOrigins('effects', base, current.effects.length, false, more)
        return located(diagnose, () => markerSchema.parse(marker(current.at, current.effects, rest)))
      },
    }),
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List playhead markers in declaration order',
      args: input,
      result: z.array(markerSchema),
      async run({ env }, args) {
        return (await prepareHead(env, args)).ir.markers ?? []
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract a marker or its ordered effects from a playhead',
      args: input.extend({ emit: z.enum(['marker', 'effects']).optional() }),
      result: z.union([markerSchema, markerSchema.shape.effects]),
      async run({ env, command }, args) {
        const value = select((await prepareHead(env, args)).ir, command.resource.id!)
        return args.emit === 'effects' ? value.effects : value
      },
    }),
    operation({
      verb: 'inspect',
      id: 'required',
      summary: 'Read one marker and its scheduled game tick at a selected simulation time',
      effect: 'read',
      permissions: ['read', 'filesystem', 'execute'],
      args: z.strictObject(exactPlay).omit({ trace: true, data: true, plugins: true }),
      conditions: [atOrTick],
      result: z.strictObject({
        marker: markerSchema,
        index: z.int().nonnegative(),
        rule: z.string(),
        tick,
        position: z.int().nonnegative(),
        due: z.int().nonnegative().nullable(),
      }),
      async run({ env, command }, args) {
        const data = await program(env, args, 'playhead')
        if (data.kind !== 'playhead') reject('input.kind', ['kind'], '재생 시계 선언이 필요합니다.')
        const id = command.resource.id!
        const marker = select(data.ir, id)
        const index = Number(id)
        // Resolve the compiled rule by its source address. The compiler owns
        // both generated IDs and the relative order of controls and markers.
        const row = data.plan.graph.rules.find(({ path }) => {
          const [group, i] = data.part.sourcePath(path)
          return group === 'markers' && i === index
        })
        if (!row)
          reject('marker.unbound', ['resource', 'id'], '마커에 연결된 규칙을 찾을 수 없습니다.', { id })
        const rule = row.id
        return simulate(data, args, (run) => ({
          reading: {
            index,
            marker,
            rule,
            tick: run.tick,
            position: run.read(data.part.position),
            due: unwrap(run.timerQueue()).find((item) => item.rule === rule)?.due ?? null,
          },
        })).reading
      },
    }),
  ],
}
