import { z } from 'zod'
import {
  asIssue,
  compile,
  decodeElevation,
  defineWorld,
  EngineFault,
  issue,
  replaySchema,
  Runtime,
  serializeWorld,
  type Frame,
  type Geometry,
  type World,
} from './core.js'
import { runFile } from './contracts.js'
import { document, documents, publishDocument, edit, encode, expectRevision } from './documents.js'
import { decode, readSource, source, type SourceDocument, type Diagnose } from './input.js'
import { elapsed, eventFields, observe, play } from './program.js'
import { checkCancelled, identifier, reject, text, type Environment } from './protocol.js'
import { operation } from './registry.js'

export type WorldSource = (input: SourceDocument) => { world: World; diagnose: Diagnose }
export const worldDocument: WorldSource = (input) => ({
  world: input.interpret(defineWorld),
  diagnose: input.diagnose,
})
const relief = text.describe('Elevation directory, defaults to worlds/relief').optional()
const geometry = z.strictObject({
  triangles: z.int(),
  sections: z.int(),
  plants: z.int(),
  rocks: z.int(),
  relief: z.array(text),
})
function describe(data: Geometry, relief: string[]) {
  return {
    triangles: data.terrain.indices.length / 3,
    sections: data.sections.length,
    plants: data.plants.length,
    rocks: data.rocks.length,
    relief,
  }
}
async function prepare(world: World, env: Environment, root = 'worlds/relief', signal?: AbortSignal) {
  const files: string[] = []
  const { elevation } = world.terrain
  const check = () => {
    checkCancelled(env.signal)
    checkCancelled(signal)
  }
  async function load(id: string, surround = false) {
    const path = root + (surround ? '/surround/' : '/') + id + '.r16.gz'
    if (!env.readBinary)
      reject(
        'storage.unavailable',
        ['terrain', 'elevation', 'id'],
        '압축 표고 자료를 제공하는 호스트가 필요합니다.',
        { file: path },
      )
    files.push(path)
    try {
      const bytes = await env.readBinary(path)
      check()
      return await decodeElevation(surround ? id + '-surround' : id, bytes)
    } catch (error) {
      check()
      throw new EngineFault(
        issue('world.elevation', {
          phase: 'compile',
          path: ['terrain', 'elevation', 'id'],
          context: { file: path },
          message: '월드의 표고 자료를 열 수 없습니다.',
          cause: asIssue(error, 'compile', 'elevation.read'),
        }),
      )
    }
  }
  check()
  const grid = elevation && (await load(elevation.id))
  const surround = elevation?.surround ? await load(elevation.id, true) : undefined
  check()
  const data = compile(world, world.render.terrainCells, grid, surround)
  check()
  return { data, summary: describe(data, files) }
}

const frameReport = z.strictObject({
  name: text,
  seed: z.uint32(),
  generation: z.int(),
  geometry,
  frame: z.strictObject({
    t: z.number(),
    pose: z.json(),
    sun: z.array(z.number()),
    environment: z.json(),
    render: z.json(),
  }),
  simulation: z.record(z.string(), z.json()).optional(),
  recording: replaySchema,
  outputs: eventFields.outputs,
  omitted: eventFields.omitted,
  diagnosticLocations: eventFields.diagnosticLocations,
})
export function worldTime(world: World, at?: string) {
  const duration = world.camera.at(-1)!.at
  const t = at === undefined ? duration : elapsed(at)
  if (t > duration)
    reject('world.duration', ['arguments', 'at'], '카메라 타임라인의 끝을 초과합니다.', {
      duration,
      requested: t,
    })
  return t
}

/** Consume the frame committed by Runtime. No canvas or device is created. */
export function runWorld(resolve: WorldSource = worldDocument, defaultResource = false) {
  return operation({
    ...runFile,
    verb: 'run',
    defaultResource,
    summary: 'Compile geometry and draw a headless runtime frame',
    args: z.strictObject({ ...source, at: play.at, relief }),
    result: frameReport,
    async run({ env }, args) {
      const { world, diagnose } = resolve(await readSource(env, args))
      const at = worldTime(world, args.at)
      const events = observe()
      let stats: z.output<typeof geometry> | undefined, drawn: Frame | undefined
      const runtime = new Runtime(
        {
          prepare() {
            return {
              draw(frame) {
                drawn = frame
              },
              dispose() {
                drawn = undefined
              },
            }
          },
          resize() {},
          dispose() {},
        },
        async (world, signal) => {
          const { data, summary } = await prepare(world, env, args.relief, signal)
          stats = summary
          return data
        },
      )
      let detach: (() => void) | undefined
      try {
        if (!(await runtime.load(world)))
          reject('world.cancelled', ['arguments', 'file'], '월드 준비가 취소되었습니다.')
        if (world.simulation && world.simulation.enabled !== false)
          detach = runtime.subscribeOutput(events.observers.onEmit!)
        runtime.clock.playing = true
        runtime.clock.seek(at)
        runtime.draw()
        const presented = runtime.displayed
        if (!presented || presented.frame !== drawn)
          throw new EngineFault(issue('world.presentation', { kind: 'invariant' }))
        const { t, pose, sun, environment, render } = presented.frame
        const { outputs, omitted } = events.report()
        const simulation = detach && runtime.inspectSimulation()
        const entries = simulation?.diagnostics?.entries
        return {
          name: world.name,
          seed: world.seed,
          generation: presented.generation,
          geometry: stats,
          frame: { t, pose, sun, environment, render },
          ...(simulation && { simulation }),
          ...(entries?.length && { diagnosticLocations: entries.map(({ error }) => diagnose(error)) }),
          recording: runtime.recording(),
          outputs,
          omitted,
        }
      } finally {
        detach?.()
        await runtime.dispose()
      }
    },
  })
}
const buildReport = z.strictObject({
  file: text,
  name: text,
  geometry,
  baseRevision: identifier.nullable(),
  nextRevision: identifier,
  applied: z.boolean(),
})
export function buildProject(resolve: WorldSource) {
  return operation({
    ...edit,
    permissions: [...edit.permissions, 'execute'],
    previewPermissions: [...edit.previewPermissions, 'execute'],
    verb: 'build',
    defaultResource: true,
    summary: 'Check geometry and publish a standalone engine world',
    args: z.strictObject({
      ...source,
      relief,
      output: text.describe('New world file or versioned target'),
      dryRun: z.boolean().optional(),
    }),
    result: buildReport,
    async run({ env, command }, args) {
      const { world } = resolve(await readSource(env, args))
      const file = args.output
      const baseRevision = command.context.expectedRevision ?? null
      if (baseRevision) {
        const current = await document(env, file, defineWorld)
        expectRevision(baseRevision, current.revision, true)
      }
      const output = /\.json$/i.test(file) ? serializeWorld(world) : encode(file, world)
      const opened = defineWorld(decode(output, file))
      if (serializeWorld(opened) !== serializeWorld(world))
        reject('world.roundTrip', ['arguments', 'output'], '빌드한 월드가 원본 선언과 다릅니다.')
      const { summary } = await prepare(opened, env, args.relief)
      const store = documents(env)
      const nextRevision = store.revision(output)
      const report = buildReport.parse({
        file,
        name: world.name,
        geometry: summary,
        baseRevision,
        nextRevision,
        applied: !args.dryRun && nextRevision !== baseRevision,
      })
      await publishDocument(store, file, baseRevision, output, report.applied)
      return report
    },
  })
}
