/** Link scene declarations to immutable plans without opening a device. @module */
import { compileTracks, type SequencePlan } from '../sequence/index.js'
import { allowsLate, dependencies, type Asset, type DependencyPlan } from '../observation/index.js'
import { compileExecution } from '../execution/index.js'
import { definitionSchema, linkPorts, read, type Definition, type Scene } from './author.js'
import { digest, snapshot } from './data.js'
import { fail, ok, type Result } from './result.js'
import { openSession, type OpenOptions, type Checkpoint, type Session } from './session.js'

export type Cut = { scope: { id: string; generation: number }; revision: number; through: number }
export type Location = {
  section: Scene['sections'][number]
  index: number
  rig: Scene['rigs'][number]
  definition: Definition
  path: (string | number)[]
}
export type Wiring = { index: number; from: string; to: string; factor: number; initial?: number }
export type Resources = {
  base: string
  assets: readonly Asset[]
  select?: Readonly<Record<string, string>>
  includeEdit?: boolean
  fallbacks?: readonly string[]
}
export type PlanData = {
  schema: 'cinematic.plan.1'
  sourceDigest: string
  compilerVersion: 1
  assets: DependencyPlan
  definitions: readonly Definition[]
  wiring: readonly Wiring[]
  cuts: number[]
}
export type Plan = Readonly<{
  scene: Scene
  tracks: readonly SequencePlan[]
  data: PlanData
  digest: string
  inspect(frame: number): Result<Location>
  open(options: OpenOptions, checkpoint?: Checkpoint): Result<Session>
}>

/** Compile named rig calls and their time index. Unlinked roles remain requirements of open(). */
export function compile(
  input: unknown,
  library: readonly Definition[] = [],
  resources?: Resources,
): Result<Plan> {
  const decoded = read(input)
  if (!decoded.ok) return decoded
  const scene = decoded.value.scene
  if (scene.dependencies.length && !resources) return fail('missing', ['dependencies'])
  let graph: DependencyPlan
  try {
    const assets = dependencies(scene.dependencies, resources?.assets ?? [], {
      base: resources?.base ?? 'file:///',
      duration: scene.end.at,
      select: resources?.select,
      includeEdit: resources?.includeEdit,
      fallbacks: resources?.fallbacks,
    })
    if (!assets.ok) return assets
    graph = snapshot(assets.value)
  } catch {
    return fail('schema', ['dependencies'])
  }
  for (const [i, cue] of scene.layers.entries()) {
    if (scene.layers.findIndex((c) => c.id === cue.id) !== i) return fail('duplicate', ['layers', i])
    if (
      cue.span[0] >= cue.span[1] ||
      cue.mouth.some(
        ([at], j) => at < cue.span[0] || at >= cue.span[1] || (j > 0 && at <= cue.mouth[j - 1][0]),
      )
    )
      return fail('range', ['layers', i])
  }
  for (const [i, item] of scene.decisions.entries()) {
    if (item.at >= scene.end.at) return fail('range', ['decisions', i])
    if (
      scene.decisions.findIndex((c) => c.id === item.id) !== i ||
      new Set(item.branches.map((b) => b.id)).size !== item.branches.length
    )
      return fail('duplicate', ['decisions', i])
  }
  const programs = compileTracks(scene.tracks)
  if (!programs.ok) return programs
  const bindings = linkPorts(scene.connections)
  if (!bindings.ok) return bindings
  const units = new Map<string, string>([
    ['lens.verticalRad', 'rad'],
    ['lens.heightM', 'm'],
  ])
  for (const [i, track] of programs.value.entries())
    for (const [j, lane] of track.source.lanes.entries()) {
      if (units.has(lane.port) && units.get(lane.port) !== lane.unit)
        return fail('unit', ['tracks', i, 'lanes', j, 'unit'], {
          port: lane.port,
          expected: units.get(lane.port),
        })
      if (bindings.value.some((b) => b.to === lane.port))
        return fail('writer', ['tracks', i, 'lanes', j], { port: lane.port })
      units.set(lane.port, lane.unit)
    }
  for (const [index, c] of scene.connections.entries())
    for (const end of ['from', 'to'] as const) {
      const e = c[end],
        key = e.owner + '.' + e.port
      if (units.has(key) && units.get(key) !== e.unit)
        return fail('unit', ['connections', index, end], { port: key, expected: units.get(key) })
      units.set(key, e.unit)
    }
  const defs = new Map<string, Definition>()
  for (const [n, group] of [library, scene.definitions].entries()) {
    const own = new Set<string>()
    for (const [i, def] of group.entries()) {
      const d = definitionSchema.safeParse(def)
      if (!d.success) return fail('schema', ['library', n, i])
      const key = def.call + '@' + def.v
      if (own.has(key)) return fail('duplicate', ['library', n, i])
      if (
        def.body.mode === 'rail' &&
        (!def.body.rail || !def.body.rail.some((v) => v.some((x, k) => x !== def.body.rail![0][k])))
      )
        return fail('path', ['library', n, i, 'body', 'rail'])
      own.add(key)
      defs.set(key, snapshot(d.data))
    }
  }
  const rigs = new Map<string, number>()
  for (const [i, ref] of scene.rigs.entries()) {
    if (rigs.has(ref.id)) return fail('duplicate', ['rigs', i], { other: rigs.get(ref.id) })
    if (!Object.hasOwn(scene.roles, ref.target)) return fail('missing', ['rigs', i, 'target'])
    if (!defs.has(ref.call + '@' + ref.v))
      return fail('missing', ['rigs', i, 'call'], { call: ref.call, v: ref.v })
    rigs.set(ref.id, i)
  }
  for (const [name, spec] of Object.entries(scene.uses)) {
    if (name !== 'play' && spec.borrow.length) return fail('authority', ['uses', name, 'borrow'])
    if (!allowsLate(name, spec.late)) return fail('authority', ['uses', name, 'late'])
  }
  const ids = new Set<string>(),
    locations: Location[] = []
  let end = 0
  for (const [i, section] of scene.sections.entries()) {
    const path = ['sections', i]
    if (ids.has(section.id)) return fail('duplicate', path)
    if ((i === 0) !== (section.entry === 'start') || section.span[0] !== end || section.span[1] <= end)
      return fail('range', path)
    ids.add(section.id)
    end = section.span[1]
    const index = rigs.get(section.rig)
    if (index === undefined) return fail('missing', [...path, 'rig'])
    const ref = scene.rigs[index]
    locations.push(
      snapshot({
        index: i,
        section,
        rig: ref,
        definition: defs.get(ref.call + '@' + ref.v)!,
        path: ['rigs', index],
      }),
    )
  }
  if (scene.end.at !== end) return fail('range', ['end', 'at'])
  const execution = compileExecution(
    {
      version: 1,
      sources: {},
      maps: {},
      root: {
        kind: 'group',
        id: 'cinema',
        pause: 'independent',
        inputs: {},
        outputs: {},
        children: [
          {
            kind: 'unit',
            id: 'sample',
            clock: 'request',
            work: 'present',
            reads: {},
            when: { kind: 'request', channel: 'frame' },
          },
        ],
      },
    },
    {
      contracts: {},
      work: { present: { executor: 'cine', inputs: {}, outputs: {}, writes: [], effects: ['submit'] } },
    },
  )
  if (!execution.ok) return execution
  const clock = execution.value
  const data: PlanData = snapshot({
    schema: 'cinematic.plan.1',
    sourceDigest: digest(scene),
    compilerVersion: 1,
    assets: graph,
    definitions: [...defs.values()],
    wiring: bindings.value,
    cuts: scene.sections.filter((s) => s.entry === 'cameraCut').map((s) => s.span[0]),
  })
  const plan: Plan = Object.freeze({
    scene,
    data,
    tracks: programs.value,
    digest: digest(data),
    inspect(frame: number): Result<Location> {
      if (!Number.isFinite(frame) || frame < 0 || frame > end) return fail('range', ['frame'])
      let l = 0,
        r = locations.length
      while (l + 1 < r) {
        const m = (l + r) >> 1
        if (locations[m].section.span[0] <= frame) l = m
        else r = m
      }
      return ok(locations[l])
    },
    open(options: OpenOptions, checkpoint?: Checkpoint) {
      return openSession(plan, clock, options, checkpoint)
    },
  })
  return ok(plan)
}

/** Apply the ordered port program without mutating either input. */
export function samplePorts(
  plan: Plan,
  values: Readonly<Record<string, number>>,
  previous: Readonly<Record<string, number>> = {},
): Result<Record<string, number>> {
  const next = { ...values }
  for (const edge of plan.data.wiring) {
    const x = edge.initial === undefined ? next[edge.from] : (previous[edge.from] ?? edge.initial)
    if (!Number.isFinite(x) || !Number.isFinite(x * edge.factor))
      return fail('missing', ['connections', edge.index, 'from'])
    next[edge.to] = x * edge.factor
  }
  return ok(Object.freeze(next))
}
