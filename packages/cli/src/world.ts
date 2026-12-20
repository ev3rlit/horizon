import { z } from 'zod'
import {
  changedParts,
  compileClock,
  compileGame,
  defineWorld,
  evaluate,
  generateParts,
  geometryGraph,
  geometryKeys,
  geometryOrder,
  replaySchema,
  seconds,
  serializeWorld,
  timeline,
  worldSchema,
  type World,
} from './core.js'
import { graph, passThrough, readFile, runFile } from './contracts.js'
import {
  document,
  documents,
  publishDocument,
  edit,
  encode,
  expectRevision,
  preview,
} from './documents.js'
import {
  decode,
  auxiliarySource,
  readOperand,
  readSource,
  source,
  located,
  type Diagnose,
} from './input.js'
import { overlaidSource } from './locations.js'
import { elapsed, observe, play } from './program.js'
import { inputFile, identifier, LocatedFailure, reject, text } from './protocol.js'
import { runWorld, suggestBookmarks } from './headless.js'
import { cameraConditions, cameraFields, selectedFrame } from './camera-frame.js'
import { FlyCamera } from './core-camera.js'
import { testWorld } from './world-test.js'
import { worldRecipes } from './recipes.js'
import { operation, type Resource, type Call } from './registry.js'

export const featureSchema = worldSchema.shape.architecture.shape.features.element
export const featureId = featureSchema.options[0].shape.id.unwrap()
const units = {
  height: 'm',
  width: 'm',
  radius: 'm',
  pylon: 'm',
  yaw: 'deg',
  tilt: 'deg',
  segments: '',
  spans: '',
} as const
const property = z.enum(Object.keys(units) as [keyof typeof units, ...(keyof typeof units)[]])
const assignment = {
  property: property.describe('Lengths in m, angles in deg, spans and segments as counts'),
  value: text.describe('A unit-bearing value such as 510m, 15deg or a count'),
}
const change = z.strictObject({ id: featureId, ...assignment })
export const worldEditSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('world-edit'),
  world: text,
  expectedRevision: identifier.optional(),
  changes: z.array(change).min(1).max(256),
})
const pinnedEdit = worldEditSchema.required({ expectedRevision: true })
type WorldEdit = z.infer<typeof worldEditSchema>
const delta = z.strictObject({
  id: featureId,
  property,
  unit: z.string(),
  before: z.number(),
  after: z.number(),
  path: z.array(z.union([z.string(), z.int()])),
})
const report = z.strictObject({
  world: text,
  baseRevision: identifier,
  nextRevision: identifier,
  applied: z.boolean(),
  changes: z.array(delta),
  recompile: z.array(z.string()),
  undo: pinnedEdit.optional(),
})
const location = {
  file: text.describe('World file within the project').optional(),
  world: text.describe('World path or ID under worlds/').optional(),
}
const dryRun = z.boolean().describe('Validate all changes without committing').optional()
export function worldPath({ file, world }: { file?: string; world?: string }) {
  if (file && world)
    reject('input.conflict', ['arguments', 'world'], '--file과 --world 중 하나만 지정하세요.')
  if (file) return file
  if (!world) reject('input.required', ['arguments', 'file'], '월드 파일을 지정하세요.')
  return /^[a-zA-Z0-9_-]+$/.test(world) ? 'worlds/' + world + '.json' : world
}
function find(world: World, id: string) {
  const index = world.architecture.features.findIndex((item) => item.id === id)
  if (index < 0)
    reject('feature.missing', ['resource', 'id'], '월드에 지정한 구조물이 없습니다.', { id })
  return { index, item: world.architecture.features[index] }
}
function quantity({ id, property, value }: z.infer<typeof change>, index: number) {
  // An inverse may contain a small angle formatted in scientific notation.
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)(m|deg)?$/.exec(value)
  const unit = units[property]
  const number = Number(match?.[1])
  if (
    !match ||
    (match[2] ?? '') !== unit ||
    !Number.isFinite(number) ||
    (number === 0 && /[1-9]/.test(match[1].split(/[eE]/, 1)[0]))
  )
    reject('unit.invalid', ['changes', index, 'value'], '속성의 단위를 확인하세요.', {
      id,
      property,
      unit,
      value,
    })
  return number
}

function candidate(original: World, changes: WorldEdit['changes']) {
  const next = structuredClone(original)
  const seen = new Set<string>()
  const deltas: z.infer<typeof delta>[] = []
  for (const [n, op] of changes.entries()) {
    const { id, property } = op
    const key = id + '.' + property
    if (seen.has(key))
      reject('change.duplicate', ['changes', n], '같은 속성을 두 번 지정했습니다.', { key })
    seen.add(key)
    const { index, item } = find(next, id)
    const before: unknown = Reflect.get(item, property)
    if (!Object.hasOwn(item, property) || typeof before !== 'number')
      reject('property.invalid', ['changes', n, 'property'], '이 구조물에 없는 속성입니다.', {
        id,
        property,
      })
    const after = quantity(op, n)
    if (after === before) continue
    Reflect.set(item, property, after)
    deltas.push({
      id,
      property,
      unit: units[property],
      before,
      after,
      path: ['architecture', 'features', index, property],
    })
  }
  const world = defineWorld(next)
  const parts = changedParts(geometryKeys(world), geometryKeys(original))
  // An otherwise valid declaration may still fail the engine's generation limits.
  if (parts.sections) generateParts({ world, changes: parts })
  return { world, changes: deltas, recompile: geometryOrder.filter((key) => parts[key]) }
}

async function stage({ env, command }: Call, spec: WorldEdit) {
  const options = command.arguments
  const target = worldPath({ world: spec.world })
  const base = await document(env, target, defineWorld)
  const apply = ['set', 'apply'].includes(command.verb) && !options.dryRun
  const expected = command.context.expectedRevision
  if (spec.expectedRevision && expected && spec.expectedRevision !== expected)
    reject('revision.conflict', ['expectedRevision'], '명령과 변경안의 기준 버전이 다릅니다.')
  expectRevision(expected ?? spec.expectedRevision, base.revision, apply)
  const { world, changes, recompile } = candidate(base.value, spec.changes)
  const output = /\.json$/i.test(target) ? serializeWorld(world) : encode(target, world)
  const reread = defineWorld(decode(output, target))
  if (serializeWorld(reread) !== serializeWorld(world))
    reject('world.roundTrip', ['world'], '저장 후 월드가 일치하지 않습니다.')
  const store = documents(env)
  const nextRevision = changes.length ? store.revision(output) : base.revision
  const result = report.parse({
    world: target,
    baseRevision: base.revision,
    nextRevision,
    ...(changes.length > 0 && {
      undo: {
        version: 1,
        kind: 'world-edit',
        world: target,
        expectedRevision: nextRevision,
        changes: changes.map(({ id, property, before }) => ({
          id,
          property,
          value: String(before) + units[property],
        })),
      },
    }),
    changes,
    recompile,
    applied: apply && changes.length > 0,
  })
  await publishDocument(store, target, base.revision, output, result.applied)
  if (options.passThrough || command.verb === 'compose')
    return { ...spec, world: target, expectedRevision: base.revision }
  return result
}

function changePolicy(verb: 'plan' | 'diff' | 'apply' | 'set') {
  return verb === 'apply' || verb === 'set' ? edit : { ...preview, revision: true }
}
const feature: Resource = {
  kind: 'feature',
  aliases: ['features'],
  identifier: featureId,
  async identifiers({ env, file, world }) {
    if (!file && !world) return []
    const base = (await auxiliarySource(env, worldPath({ file, world }), 'world')).interpret(defineWorld)
    return base.architecture.features.flatMap((f) => (f.id ? [f.id] : []))
  },
  summary: 'An architecture feature identified in a world',
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List architecture features and document revision',
      args: z.strictObject(location),
      result: z.strictObject({ revision: identifier, features: z.array(featureSchema) }),
      async run({ env }, args) {
        const { revision, value } = await document(env, worldPath(args), defineWorld)
        return { revision, features: value.architecture.features }
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      id: 'required',
      summary: 'Read a feature by stable ID',
      args: z.strictObject(location),
      result: z.strictObject({ revision: identifier, spec: featureSchema }),
      async run({ env, command }, args) {
        const { revision, value } = await document(env, worldPath(args), defineWorld)
        return { revision, spec: find(value, command.resource.id!).item }
      },
    }),
    ...(['plan', 'diff', 'set', 'apply'] as const).map((verb) =>
      operation({
        ...changePolicy(verb),
        verb,
        id: 'required',
        positional: ['property', 'value'],
        summary:
          verb === 'plan' || verb === 'diff'
            ? 'Preview the world delta and affected geometry'
            : 'Commit one validated property with --expected-revision',
        args: z.strictObject({
          ...location,
          ...assignment,
          ...(verb === 'plan' ? { passThrough } : verb === 'diff' ? {} : { dryRun }),
        }),
        result: verb === 'plan' ? z.union([report, pinnedEdit]) : report,
        run(call, args) {
          const { property, value } = args
          return stage(call, {
            version: 1,
            kind: 'world-edit',
            world: worldPath(args),
            changes: [{ id: call.command.resource.id!, property, value }],
          })
        },
      }),
    ),
  ],
}

const edits: Resource = {
  kind: 'world-edit',
  aliases: ['world-edits'],
  summary: 'One atomic batch of world feature changes',
  operations: [
    operation({
      ...preview,
      revision: true,
      verb: 'compose',
      summary: 'Combine two compatible edits into one checked, revision-pinned declaration',
      args: z.strictObject({
        ...source,
        with: inputFile('Second world edit path (- for stdin)'),
        passThrough,
      }),
      result: pinnedEdit,
      async run(call, args) {
        const first = (await readSource(call.env, args)).interpret(worldEditSchema.parse)
        const next = await readOperand(call.env, args.with, 'with')
        const second = next.interpret(worldEditSchema.parse)
        const world = worldPath({ world: first.world })
        if (world !== worldPath({ world: second.world }))
          reject('world.mismatch', ['arguments', 'with'], '같은 월드의 변경안만 합성할 수 있습니다.')
        if (
          first.expectedRevision &&
          second.expectedRevision &&
          first.expectedRevision !== second.expectedRevision
        )
          reject('revision.conflict', ['arguments', 'with'], '변경안의 기준 버전이 다릅니다.')
        const combined = worldEditSchema.parse({
          ...first,
          world,
          expectedRevision: first.expectedRevision ?? second.expectedRevision,
          changes: [...first.changes, ...second.changes],
        })
        return stage(call, combined)
      },
    }),
    ...(['plan', 'diff', 'apply'] as const).map((verb) =>
      operation({
        ...changePolicy(verb),
        verb,
        defaultResource: true,
        summary:
          verb === 'apply'
            ? 'Commit a revision-pinned world edit'
            : 'Validate a world edit and report the delta',
        args: z.strictObject({
          ...source,
          ...(verb === 'plan' ? { passThrough } : verb === 'apply' ? { dryRun } : {}),
        }),
        result: verb === 'plan' ? z.union([report, pinnedEdit]) : report,
        async run(call, args) {
          const input = await readSource(call.env, args)
          return stage(call, input.interpret(worldEditSchema.parse))
        },
      }),
    ),
  ],
}

const world: Resource = {
  kind: 'world',
  aliases: ['worlds'],
  summary: 'A headless Everlight world',
  suggestions: { bookmark: suggestBookmarks() },
  operations: [
    ...worldRecipes,
    runWorld(),
    testWorld(),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate world structure and simulation bindings',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        z.strictObject({ valid: z.literal(true), name: z.string(), features: z.int() }),
        z.record(z.string(), z.json()),
      ]),
      async run({ env }, args) {
        const input = await readSource(env, args)
        const value = input.interpret(defineWorld)
        return args.passThrough
          ? input.value
          : { valid: true, name: value.name, features: value.architecture.features.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Normalize the declaration to the engine world IR',
      args: z.strictObject({ ...source, passThrough }),
      result: worldSchema,
      async run({ env }, args) {
        return (await readSource(env, args)).interpret(defineWorld)
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Inspect geometry and simulation dependencies',
      args: z.strictObject(source),
      result: z.strictObject({ geometry: z.json(), simulation: graph.optional() }),
      async run({ env }, args) {
        const world = (await readSource(env, args)).interpret(defineWorld)
        return {
          geometry: { inputs: geometryGraph, order: geometryOrder },
          ...(world.simulation && { simulation: compileGame(world.simulation.game).graph }),
        }
      },
    }),
    operation({
      ...runFile,
      verb: 'simulate',
      summary: 'Evaluate a camera frame and simulation without rendering',
      args: z.strictObject({
        ...source,
        ...cameraFields,
        at: play.at,
        clock: play.clock,
        replay: play.replay,
        trace: play.trace,
      }),
      conditions: cameraConditions,
      result: z.record(z.string(), z.json()),
      async run({ env }, args) {
        const input = await readSource(env, args)
        let world = input.interpret(defineWorld)
        const selection = selectedFrame(world, args)
        const clock = args.clock
          ? (await readOperand(env, args.clock, 'clock')).interpret(compileClock)
          : undefined
        const replay = args.replay ? await readOperand(env, args.replay, 'replay') : undefined
        const inputs = replay?.interpret(replaySchema.parse)
        const combined = overlaidSource(input.diagnose, ['simulation', 'inputs'], replay?.diagnose)
        const diagnose: Diagnose = (issue) =>
          issue.path[0] === 'inputs' && replay ? replay.diagnose(issue) : combined(issue)
        if (inputs) {
          if (!world.simulation)
            reject('world.simulation', ['simulation'], '입력을 받을 게임이 없습니다.')
          world = located(diagnose, () =>
            defineWorld({ ...world, simulation: { ...world.simulation, inputs } }),
          )
        }
        const at =
          selection?.time ??
          (args.at === undefined ? seconds(inputs?.at(-1)?.at ?? 0) : elapsed(args.at, clock))
        const manual = selection?.bookmark && new FlyCamera(selection.bookmark).pose()
        const { simulation: score, seed, name } = world
        const playback = score && located(diagnose, () => timeline(score, seed))
        try {
          const { t, pose, environment, render } = located(diagnose, () =>
            evaluate(world, at, manual, playback),
          )
          const simulation = playback && located(diagnose, () => playback.inspect(t))
          const history = simulation?.diagnostics
          const events = observe(args.trace, undefined, diagnose)
          // A display timeline may continue past a consumed failure. Simulation
          // remains strict. If the timeline dropped old entries, obtain the
          // first error from the same private run used to collect traces.
          if ((args.trace || history?.omitted) && score) {
            const sim = located(diagnose, () =>
              compileGame(score.game).prepare({
                seed,
                inputs: score.inputs,
                ...events.observers,
              }),
            )
            try {
              const result = sim.tryAdvanceTo(t)
              if (!result.ok) throw new LocatedFailure(result.error, diagnose(result.error))
            } finally {
              sim.dispose()
            }
          }
          const unhandled = history?.entries.find((entry) => entry.handling === 'unhandled')
          if (unhandled) throw new LocatedFailure(unhandled.error, diagnose(unhandled.error))
          return {
            kind: 'world',
            name,
            seed,
            geometry: { inputs: geometryGraph, order: geometryOrder },
            frame: { t, pose, environment, render },
            ...(clock && { time: clock.timeAt(seconds(t)).toJSON() }),
            ...(simulation && { simulation: { enabled: score?.enabled !== false, ...simulation } }),
            ...(args.trace && events.report()),
          }
        } finally {
          playback?.dispose()
        }
      },
    }),
  ],
}
export const worldResources = [feature, edits, world]
