import { z } from 'zod'
import {
  asIssue,
  compileStreaming,
  errorSchema,
  memoryStore,
  ok,
  ref,
  replaySchema,
  streamingSchema,
  sweepSchema,
  type Diagnostic,
  type EngineIssue,
  type StreamEvent,
  type StreamOptions,
  type StreamSession,
} from './core.js'
import { argument, hit } from './domains.js'
import { passThrough, readFile, runFile } from './contracts.js'
import {
  auxiliarySource,
  located,
  readOperand,
  readSource,
  source,
  type Diagnose,
  type Source,
} from './input.js'
import { overlaidSource, remapSource } from './locations.js'
import { elapsed, entityId, eventFields, play } from './program.js'
import {
  checkCancelled,
  inputFile,
  LocatedFailure,
  ObservedFailure,
  parse,
  reject,
  text,
  unwrap,
  type Environment,
} from './protocol.js'
import { operation, type Resource } from './registry.js'
import { streamSaves, streamStorage } from './stream-saves.js'

const id = streamingSchema.shape.id
const coordinate = {
  x: z.number().describe('World X coordinate in metres'),
  z: z.number().describe('World Z coordinate in metres'),
}
const assets = z.record(entityId, text)
const target = { chunk: id }
const refFields = { ...target, entity: entityId, component: entityId }
const actions = z
  .array(
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('focus'), ...coordinate }),
      z.strictObject({ kind: z.literal('suspend') }),
      z.strictObject({ kind: z.literal('step'), ...target, at: z.union([text, z.number()]) }),
      z.strictObject({
        kind: z.literal('send'),
        ...target,
        event: replaySchema.element.shape.event,
        value: replaySchema.element.shape.value,
        entity: replaySchema.element.shape.entity,
      }),
      z.strictObject({ kind: z.literal('read'), ...refFields }),
      z.strictObject({ kind: z.literal('probe'), sweep: sweepSchema }),
      z.strictObject({ kind: z.literal('act'), sweep: sweepSchema, value: argument }),
      z.strictObject({ kind: z.literal('query'), components: z.array(entityId).max(256) }),
    ]),
  )
  .min(1)
  .max(1024)
const ids = z.array(id)
const tick = z.int().nonnegative()
const streamHit = hit.extend(target)
const step = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['focus', 'suspend']),
    active: ids,
    entered: ids,
    resumed: ids,
    left: ids,
  }),
  z.strictObject({ kind: z.literal('step'), ...target, tick }),
  z.strictObject({ kind: z.literal('send'), ...target, event: entityId }),
  z.strictObject({ kind: z.literal('probe'), hit: streamHit.nullable() }),
  z.strictObject({ kind: z.literal('act'), hit: streamHit }),
  z.strictObject({ kind: z.literal('read'), ...refFields, tick, value: z.number() }),
  z.strictObject({
    kind: z.literal('query'),
    entities: z.array(z.strictObject({ ...target, entity: entityId })),
  }),
])
const event = { step: z.int().nonnegative(), ...target }
const report = z.strictObject({
  id,
  active: ids,
  steps: z.array(step),
  events: z.array(
    z.discriminatedUnion('kind', [
      z.strictObject({ ...event, kind: z.literal('output'), output: eventFields.outputs.element }),
      z.strictObject({ ...event, kind: z.enum(['recovered', 'unhandled']), error: errorSchema }),
    ]),
  ),
  omitted: z.int().nonnegative(),
})
const options = z.strictObject({
  ...source,
  actions: inputFile('Ordered focus, local time and observation steps (- for stdin)'),
  assets: inputFile('Project-local mapping from asset IDs to files (- for stdin)').optional(),
  seed: play.seed,
  saves: inputFile('Resume a set of stream saves (- for stdin)').optional(),
  emit: z.literal('saves').describe('Suspend all active chunks and return the set of saves').optional(),
  passThrough,
})
async function compiled(env: Environment, args: Source) {
  const input = await readSource(env, args)
  return { plan: input.interpret(compileStreaming), diagnose: input.diagnose }
}

/** Never turn an asset identifier into a path. Only the explicitly supplied
 * mapping can grant a file binding. Defer opening games to the core loader. */
async function bindings(env: Environment, file?: string) {
  const input = file ? await readOperand(env, file, 'assets') : undefined
  const paths = input?.interpret(assets.parse)
  const loaded = new Map<string, Awaited<ReturnType<typeof auxiliarySource>>>()
  let syntax: readonly Diagnostic[] | undefined
  const load: StreamOptions['load'] = async (id, signal) => {
    checkCancelled(signal)
    if (!paths || !Object.hasOwn(paths, id))
      reject('asset.missing', ['arguments', 'assets'], '구역의 외부 게임 파일을 지정하세요.', { id })
    try {
      const document = loaded.get(id) ?? (await auxiliarySource(env, paths[id], 'assets'))
      loaded.set(id, document)
      return ok(document.value)
    } catch (error) {
      if (error instanceof LocatedFailure) syntax = error.locations
      throw error
    }
  }
  return {
    load: paths ? load : undefined,
    reset() {
      loaded.clear()
      syntax = undefined
    },
    diagnostics(id: string) {
      return loaded.get(id)?.diagnose
    },
    locations(id: string, error: EngineIssue) {
      if (syntax) return syntax
      if (error.code === 'asset.missing' || error.code === 'input.read')
        return input?.diagnose({ ...error, path: [id] })
      const latest = loaded.get(id)
      if (latest) {
        const detail = z.array(z.union([z.string(), z.number()])).safeParse(error.context.detailPath)
        return latest.diagnose({ ...error, path: detail.success ? detail.data : [] })
      }
    },
  }
}
type Action = z.output<typeof actions>[number]
function prepare(action: Action, index: number) {
  return action.kind === 'step'
    ? { ...action, at: elapsed(String(action.at), undefined, ['actions', index, 'at']) }
    : action
}
async function perform(world: StreamSession, action: ReturnType<typeof prepare>, signal?: AbortSignal) {
  switch (action.kind) {
    case 'focus':
      return { kind: action.kind, ...unwrap(await world.focus(action.x, action.z, signal)) }
    case 'suspend':
      return { kind: action.kind, ...unwrap(await world.suspend(signal)) }
    case 'probe':
      return { kind: action.kind, hit: unwrap(world.probe(action.sweep)) }
    case 'act':
      return { kind: action.kind, hit: unwrap(world.act(action.sweep, action.value)) }
    case 'query':
      return { kind: action.kind, entities: world.query(...action.components) }
    case 'step': {
      const view = unwrap(world.get(action.chunk))
      unwrap(view.advanceTo(action.at))
      return { kind: action.kind, chunk: action.chunk, tick: unwrap(view.snapshot()).tick }
    }
    case 'send': {
      unwrap(unwrap(world.get(action.chunk)).send(action.event, action.value, action.entity))
      return { kind: action.kind, chunk: action.chunk, event: action.event }
    }
    case 'read': {
      const view = unwrap(world.get(action.chunk))
      return {
        ...action,
        value: unwrap(view.read(ref(action.entity, action.component))),
        tick: unwrap(view.snapshot()).tick,
      }
    }
  }
}

function inputLocation(action: Action, index: number, error: EngineIssue) {
  if (error.code === 'stream.inactive') return [index, 'chunk']
  if (error.code === 'runtime.time') return [index, 'at']
  if (action.kind === 'send' && error.path.length && Object.hasOwn(action, error.path[0]))
    return [index, ...error.path]
  if (action.kind === 'probe' || action.kind === 'act') {
    if (error.code === 'domain.argument') return [index, 'value']
    if (['domain.event', 'domain.inputRange', 'stream.worldPoint', 'physics.miss'].includes(error.code))
      return [index, 'sweep', ...error.path]
  }
  return [index]
}

async function replay(env: Environment, args: z.output<typeof options>) {
  const { plan, diagnose } = await compiled(env, args)
  const file = await readOperand(env, args.actions, 'actions')
  const actionLocations = overlaidSource(file.diagnose, ['actions'], file.diagnose)
  const list = located(actionLocations, () => parse(actions, file.value, ['actions']).map(prepare))
  const external = await bindings(env, args.assets)
  const chunks = new Map(plan.ir.chunks.map((chunk, index) => [chunk.id, { chunk, index }]))
  const resident = new Map<string, Diagnose>()
  // A view keeps the text from its own visit. Remove the reference as soon
  // as the engine confirms departure, even when an asset is reused later.
  function changed(transition: z.output<typeof step>) {
    if (!('entered' in transition)) return
    for (const id of transition.left) resident.delete(id)
    for (const id of transition.entered) {
      const { chunk, index } = chunks.get(id)!
      const locate =
        'kind' in chunk.source
          ? external.diagnostics(chunk.source.id)
          : remapSource(diagnose, diagnose, (path) => ['chunks', index, 'source', ...path])
      if (locate) resident.set(id, locate)
    }
  }
  const exporting = args.emit === 'saves' || args.passThrough
  const storage =
    args.saves || exporting
      ? await streamStorage(env, plan.ir.id, new Set(chunks.keys()), args.saves)
      : undefined
  const world = plan.open(storage?.store ?? memoryStore(), { seed: args.seed ?? 0, load: external.load })
  const steps: z.output<typeof step>[] = []
  const events: (StreamEvent & { step: number })[] = []
  let omitted = 0
  function drain(index: number) {
    for (const event of world.drain()) {
      if (events.length < 4096) events.push({ ...event, step: index })
      else omitted++
    }
  }
  const result = () => ({ id: plan.ir.id, active: world.active, steps, events, omitted })
  try {
    if (exporting && list.at(-1)?.kind !== 'suspend') list.push({ kind: 'suspend' })
    for (const [index, action] of list.entries()) {
      external.reset()
      try {
        checkCancelled(env.signal)
        const performed = step.parse(await perform(world, action, env.signal))
        changed(performed)
        steps.push(performed)
        drain(index)
      } catch (error) {
        drain(index)
        const problem = asIssue(error, 'runtime', 'stream.replay')
        let locations: readonly Diagnostic[]
        if (problem.path[0] === 'chunks') {
          const source = plan.ir.chunks[Number(problem.path[1])]?.source
          const related =
            source && 'kind' in source && problem.path[2] === 'source'
              ? external.locations(source.id, problem)
              : undefined
          locations = [...diagnose(problem), ...(related ?? []), ...(storage?.locations(problem) ?? [])]
        } else {
          const current = 'chunk' in action ? action.chunk : problem.context.chunk
          const game =
            typeof current === 'string' &&
            ['entities', 'systems', 'relations'].includes(String(problem.path[0]))
              ? resident.get(current)
              : undefined
          locations = game
            ? game(problem)
            : file.diagnose({ ...problem, path: inputLocation(action, index, problem) })
        }
        throw new ObservedFailure(problem, { ...result(), failedStep: index }, locations)
      }
    }
    return exporting && storage ? storage.exportRecords() : result()
  } finally {
    world.discard()
  }
}

const streaming: Resource = {
  kind: 'streaming',
  summary: 'Independent game chunks with local clocks and deferred game loading',
  schemas: {
    streaming: streamingSchema,
    'streaming-assets': assets,
    'streaming-actions': actions,
    'streaming-saves': streamSaves,
    sweep: sweepSchema,
  },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Link inline games and list deferred asset IDs',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        streamingSchema,
        z.strictObject({ valid: z.literal(true), id, chunks: z.int(), assets: ids }),
      ]),
      async run({ env }, args) {
        const { ir } = (await compiled(env, args)).plan
        return args.passThrough
          ? ir
          : {
              valid: true,
              id: ir.id,
              chunks: ir.chunks.length,
              assets: [...new Set(ir.chunks.flatMap((c) => ('kind' in c.source ? [c.source.id] : [])))],
            }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the checked manifest without opening external assets',
      args: z.strictObject({ ...source, passThrough }),
      result: streamingSchema,
      async run({ env }, args) {
        return (await compiled(env, args)).plan.ir
      },
    }),
    operation({
      ...runFile,
      verb: 'replay',
      summary: 'Visit chunks and resume local clocks in an isolated in-memory store',
      args: options,
      result: z.union([report, streamSaves]),
      run: ({ env }, args) => replay(env, args),
    }),
  ],
}
const chunks: Resource = {
  kind: 'chunk',
  aliases: ['chunks'],
  summary: 'Game chunks selected by a horizontal position',
  operations: [
    operation({
      ...readFile,
      verb: 'select',
      summary: 'Select chunk IDs in manifest order without loading assets',
      args: z.strictObject({ ...source, ...coordinate, passThrough }),
      result: ids,
      async run({ env }, args) {
        const { plan } = await compiled(env, args)
        return unwrap(plan.select(args.x, args.z))
      },
    }),
  ],
}
export const streamingResources = [streaming, chunks]
