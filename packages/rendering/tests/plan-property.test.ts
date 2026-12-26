import assert from 'node:assert/strict'
import test from 'node:test'
import { EngineFault } from '../src/engine'
import {
  compilePlan,
  createSchedule,
  cycle,
  extent,
  input,
  inspectPlan,
  lifetime,
  scheduleFrame,
  update,
  type Capabilities,
  type FeaturePart,
  type Id,
  type Plan,
  type ScheduleState,
} from '../src/index'
import {
  color,
  documentOf,
  draw,
  image,
  pass,
  random,
  read,
  show,
  webgl,
  webgpu,
  write,
} from './graph-fixtures'
import { dictionary, output, Simulator, type Seen, type Words } from './graph-simulator'

type Rng = ReturnType<typeof random>
type Node = {
  id: Id
  type: 'image' | 'raster' | 'compute' | 'copy'
  reads: { as: string; resource: Id; stage?: number; previous?: number; mip?: number }[]
  writes: { as: string; resource: Id; stage: number; modify: boolean; mip: number }[]
  when?: Id
}
type Graph = {
  resources: { id: Id; kind: 'transient' | 'history' | 'persistent'; mips: number; stages: number }[]
  nodes: Node[]
  parts: FeaturePart[]
}

/** Grows a random graph whose meaning is known without a planner, and shuffles it. */
function grow(rng: Rng, compute: boolean): Graph {
  const resources: Graph['resources'] = []
  const nodes: Node[] = []
  const formats = ['rgba16float', 'rgba8unorm'] as const
  const format = new Map<Id, (typeof formats)[number]>()
  // Reading always happens at the newest stage, so the graph has at least one valid order.
  const readable = () => resources.filter((item) => item.stages > 0)
  const count = 4 + rng.int(12)
  for (let i = 0; i < count; i++) {
    const type = rng.pick(['image', 'raster', compute ? 'compute' : 'raster', 'image'] as const)
    const node: Node = { id: `p${i}`, type, reads: [], writes: [] }
    const source = readable()
    const chains = source.filter((item) => item.mips > 1)
    if (chains.length && rng.chance(0.3)) {
      // Copies the whole chain into another one.
      const { id: from, mips } = rng.pick(chains)
      const id = `t${resources.length}`
      format.set(id, format.get(from)!)
      resources.push({ id, kind: 'transient', mips, stages: 1 })
      node.type = 'copy'
      node.reads.push({ as: 'from', resource: from, stage: 0 })
      for (let mip = 0; mip < mips; mip++)
        node.writes.push({ as: 'to', resource: id, stage: 0, modify: false, mip })
      if (rng.chance(0.3)) node.when = `on${rng.int(3)}`
      nodes.push(node)
      continue
    }
    for (const item of source)
      if (rng.chance(2 / source.length)) {
        const mip = item.mips > 1 && rng.chance(0.5) ? rng.int(item.mips) : undefined
        node.reads.push({ as: `r${node.reads.length}`, resource: item.id, stage: item.stages - 1, mip })
      }
    for (const item of resources)
      if (item.kind === 'history' && rng.chance(0.4))
        node.reads.push({ as: `r${node.reads.length}`, resource: item.id, previous: 1 + rng.int(2) })
    const changed = source.filter((item) => item.mips === 1)
    if (changed.length && rng.chance(0.4)) {
      const item = rng.pick(changed)
      const modify = rng.chance(0.6)
      const own = node.reads.findIndex((entry) => entry.resource === item.id)
      if (own >= 0) node.reads.splice(own, 1)
      // An image pass replaces everything, so it can only modify what it reads.
      if (node.type === 'image' && modify) node.reads.push({ as: 'own', resource: item.id })
      node.writes.push({ as: 'o0', resource: item.id, stage: item.stages, modify, mip: 0 })
      if (rng.chance(0.3)) node.when = `on${rng.int(3)}`
      item.stages++
      nodes.push(node)
      continue
    }
    const targets = rng.chance(0.25) ? 2 : 1
    for (let k = 0; k < targets; k++) {
      const kind = rng.pick(['transient', 'transient', 'transient', 'history', 'persistent'] as const)
      const mips = targets === 1 && kind === 'transient' && rng.chance(0.2) ? 3 : 1
      const id = `t${resources.length}`
      format.set(id, rng.pick(formats))
      resources.push({ id, kind, mips, stages: 1 })
      const modify = kind === 'persistent' && node.type !== 'image'
      node.writes.push({ as: `o${k}`, resource: id, stage: 0, modify, mip: 0 })
      for (let mip = 1; mip < mips; mip++)
        nodes.push({
          id: `p${i}.${mip}`,
          type: 'image',
          reads: [{ as: 'finer', resource: id, stage: 0, mip: mip - 1 }],
          writes: [{ as: 'o0', resource: id, stage: 0, modify: false, mip }],
        })
    }
    if (rng.chance(0.2)) node.when = `on${rng.int(3)}`
    nodes.splice(nodes.findIndex((item) => item.id.startsWith(`${node.id}.`)) >>> 0, 0, node)
  }
  const last = rng.pick(readable())
  const stageOf = (id: Id, stage: number | undefined) =>
    stage === undefined || resources.find((item) => item.id === id)!.stages === 1
      ? undefined
      : `s${stage}`
  const parts: FeaturePart[] = [
    ...resources.map(({ id, kind, mips, stages }) =>
      color(
        id,
        {
          size: extent.fixed(8, 8),
          mips,
          lifetime:
            kind === 'history'
              ? lifetime.history(2)
              : kind === 'persistent'
                ? lifetime.persistent()
                : undefined,
          ...(stages > 1 && { stages: Array.from({ length: stages }, (_, i) => `s${i}`) }),
        },
        format.get(id),
      ),
    ),
    ...nodes.map((node) => {
      const when = node.when && { when: input(node.when) }
      if (node.type === 'copy')
        return pass.copy(node.id, { from: node.reads[0].resource, to: node.writes[0].resource, ...when })
      return builders[node.type](node.id, {
        reads: node.reads.map(({ as, resource, stage, previous, mip }) =>
          read(resource, { as, previous, mip, stage: stageOf(resource, stage) }),
        ),
        writes: node.writes.map(({ as, resource, stage, modify, mip }) =>
          write(resource, {
            as,
            stage: stageOf(resource, stage),
            ...(mip && { mip }),
            ...(modify && { mode: 'modify' }),
            // Without it a compute pass finds undefined content.
            ...(node.type === 'compute' && !modify && { clear: [0, 0, 0, 0] }),
          }),
        ),
        ...when,
      })
    }),
    show(last.id),
    ...(rng.chance(0.5) ? [pass.readback('back', { from: rng.pick(readable()).id, to: 'data' })] : []),
  ]
  for (let i = parts.length - 1; i > 0; i--) {
    const j = rng.int(i + 1)
    ;[parts[i], parts[j]] = [parts[j], parts[i]]
  }
  return { resources, nodes, parts }
}

const builders = {
  image,
  raster: draw,
  compute: (id: Id, options: Omit<Parameters<typeof pass.compute>[1], 'program' | 'workgroups'>) =>
    pass.compute(id, { program: '', workgroups: [1, 1, 1], ...options }),
}

type Shot = { frame: number; inputs: Record<Id, number>; cut: boolean }
/** Works out what a pass has to see from the declarations alone. */
class Oracle {
  private readonly memory = new Map<string, string>()
  constructor(
    private readonly graph: Graph,
    private readonly words: Words,
    private readonly shots: Shot[],
  ) {}
  private shot(frame: number) {
    return this.shots.find((item) => item.frame === frame)
  }
  private runs(node: Node, frame: number) {
    return !node.when || this.shot(frame)!.inputs[node.when] !== 0
  }
  /** Rows of a resource after a stage, or what a pass that changes it finds. */
  content(resource: Id, stage: number, frame: number, mip = 0): string {
    const key = `${resource}/${stage}/${frame}/${mip}`
    const known = this.memory.get(key)
    if (known) return known
    const { kind, stages } = this.graph.resources.find((item) => item.id === resource)!
    let found: string
    if (stage < 0) {
      const before = this.shots.filter((item) => item.frame < frame).at(-1)
      if (kind !== 'persistent') found = 'clear'
      else found = before ? this.content(resource, stages - 1, before.frame, mip) : 'zero'
    } else {
      const node = this.graph.nodes.find((item) =>
        item.writes.some((w) => w.resource === resource && w.stage === stage && w.mip === mip),
      )!
      const target = node.writes.find((w) => w.resource === resource && w.stage === stage)!
      if (!this.runs(node, frame)) found = this.content(resource, stage - 1, frame, mip)
      else if (node.type === 'copy') found = this.content(node.reads[0].resource, 0, frame, mip)
      else {
        const word = output(this.words, node.id, target.as, frame, this.seen(node, frame))
        found =
          node.type === 'image'
            ? word
            : this.words(
                'over',
                target.modify ? this.content(resource, stage - 1, frame, mip) : 'clear',
                word,
              )
      }
    }
    this.memory.set(key, found)
    return found
  }
  seen(node: Node, frame: number): string[] {
    return node.reads.map((entry) => {
      const item = this.graph.resources.find(({ id }) => id === entry.resource)!
      if (entry.previous !== undefined) {
        const earlier = frame - entry.previous
        const cut = this.shots.filter((shot) => shot.cut && shot.frame <= frame).at(-1)?.frame ?? 0
        if (!this.shot(earlier) || earlier < cut) return 'invalid'
        // A frame in which nobody made the resource leaves nothing to remember.
        const makers = this.graph.nodes.filter((n) => n.writes.some((w) => w.resource === item.id))
        if (!makers.some((maker) => this.runs(maker, earlier))) return 'invalid'
        return this.content(item.id, item.stages - 1, earlier)
      }
      const own = node.writes.find((w) => w.resource === entry.resource && w.mip === (entry.mip ?? 0))
      const stage = entry.stage ?? (own ? own.stage - 1 : item.stages - 1)
      if (entry.mip !== undefined || item.mips === 1)
        return this.content(item.id, stage, frame, entry.mip)
      const rows = Array.from({ length: item.mips }, (_, mip) =>
        Array<string>(8 >> mip).fill(this.content(item.id, stage, frame, mip)),
      ).flat()
      return new Set(rows).size === 1 ? rows[0] : this.words(...rows)
    })
  }
}

function checkPlan(plan: Plan) {
  const position = new Map(plan.passes.map((item, i) => [item.pass.id, i]))
  plan.passes.forEach((item, i) => {
    for (const id of item.after) assert(position.get(id)! < i, `${id} runs after ${item.pass.id}`)
  })
  for (const a of plan.resources) {
    assert(a.first <= a.last)
    for (const b of plan.resources) {
      if (a === b || !a.slot || a.slot !== b.slot) continue
      assert(a.last < b.first || b.last < a.first, `${a.resource.id} and ${b.resource.id} overlap`)
      const shape = ({ resource }: typeof a) => ({ ...resource, id: '', stages: [] })
      assert.deepEqual(shape(a), shape(b))
    }
  }
}
const word = (words: Words, rows: Seen['rows']) => (new Set(rows).size === 1 ? rows[0] : words(...rows))

/** Raise it to search longer: `RENDER_CASES=20 node --import tsx --test ...`. */
const cases = Number(process.env.RENDER_CASES ?? 1)

test('Every read of a random graph sees what its declaration says, on both kinds of device', () => {
  let [shared, culled, skipped, compared] = [0, 0, 0, 0]
  for (let seed = 1; seed <= 400 * cases; seed++) {
    const rng = random(seed)
    const graph = grow(rng, seed % 2 === 1)
    const plan = compilePlan(documentOf(...graph.parts), seed % 2 ? webgpu : webgl)
    checkPlan(plan)
    const slots = plan.resources.flatMap((item) => item.slot ?? [])
    shared += slots.length - new Set(slots).size
    culled += plan.culled.length
    const words = dictionary()
    const simulator = new Simulator(plan, words)
    const shots: Shot[] = []
    const oracle = new Oracle(graph, words, shots)
    let state = createSchedule(plan)
    let frame = 0
    for (let i = 0; i < 7; i++) {
      // Some frames are missing and some are cuts.
      frame += rng.chance(0.15) ? 2 : 1
      const cut = rng.chance(0.15)
      const inputs = Object.fromEntries([0, 1, 2].map((k) => [`on${k}`, rng.int(2)]))
      shots.push({ frame, inputs, cut })
      const request = { time: frame / 60, delta: 1 / 60, frame, cut, inputs, sizes }
      const made = scheduleFrame(state, request)
      state = made.state
      skipped += made.passes.filter((item) => item.state === 'disabled').length
      let observed: Seen[]
      try {
        observed = simulator.run(made)
      } catch (error) {
        throw new Error(`seed ${seed}, frame ${frame}`, { cause: error })
      }
      for (const item of observed) {
        const node = graph.nodes.find((entry) => entry.id === item.pass)
        if (!node) continue
        const at = node.reads.findIndex((entry) => entry.as === item.as)
        const expected = oracle.seen(node, frame)[at]
        const actual = item.step.valid ? word(words, item.rows) : 'invalid'
        assert.equal(actual, expected, `seed ${seed}, frame ${frame}, ${item.pass} reads ${item.as}`)
        compared++
      }
    }
  }
  // The generator would prove little if these situations never came up.
  for (const [name, count] of Object.entries({ shared, culled, skipped, compared }))
    assert(count > 50, `${name} happened ${count} times`)
})
const sizes = { render: [64, 32], output: [128, 64] } as const

/** Cycles of random kinds on top of each other, and passes that read them in every frame. */
function growCycles(rng: Rng) {
  const parts: FeaturePart[] = [color('screen')]
  const made: { id: Id; cycle: Id; blend: boolean; live: boolean }[] = []
  const cycles = 1 + rng.int(4)
  for (let c = 0; c < cycles; c++) {
    const id = `c${c}`
    const interpolate = rng.chance(0.4)
    const policy = rng.pick([
      update.frequency(rng.pick([4, 9, 20, 200])),
      update.onChange('sun'),
      update.onDemand(),
      update.once(),
      update.everyFrame(),
    ])
    const count = rng.pick([1, 1, 2, 5, 16])
    parts.push(cycle(id, { update: policy, parts: count, ...(interpolate && { interpolate }) }))
    const own: typeof made = []
    for (let k = 0; k < 1 + rng.int(3); k++) {
      const name = `${id}.t${k}`
      const history = rng.chance(0.25)
      const lasting = !history && rng.chance(0.2)
      parts.push(
        color(name, {
          ...(rng.chance(0.3)
            ? { size: extent.fixed(4, 4, 6), shape: '3d' }
            : { size: extent.fixed(8, 8) }),
          ...(history && { lifetime: lifetime.history(1) }),
          ...(lasting && { lifetime: lifetime.persistent() }),
        }),
      )
      const reads = [...made, ...own].filter(() => rng.chance(0.4)).map((item) => read(item.id))
      if (history && rng.chance(0.5)) reads.push(read(name, { as: 'before', previous: 1 }))
      parts.push(image(`${name}.make`, { cycle: id, reads, writes: [write(name)] }))
      const live = policy.kind === 'everyFrame' && count === 1
      own.push({ id: name, cycle: id, blend: interpolate, live })
    }
    made.push(...own)
  }
  const readers = made.filter(() => rng.chance(0.7)).slice(0, 8)
  parts.push(
    image('look', {
      reads: readers.map((item) =>
        read(item.id, { as: item.id.replace('.', '_'), ...(item.blend && { blend: true }) }),
      ),
      writes: [write('screen')],
    }),
    show('screen'),
  )
  return { parts, made }
}

test('Consumers of random cycles only ever see complete results that belong together', () => {
  const states = new Map<string, number>()
  for (let seed = 1; seed <= 150 * cases; seed++) {
    const rng = random(seed * 7919)
    const { parts, made } = growCycles(rng)
    const plan = compilePlan(documentOf(...parts), rng.chance(0.5) ? webgpu : webgl)
    const words = dictionary()
    // Words that tell only the cycle and the frame in which it began.
    const origin = new Map<string, string>()
    const tell: Words = (...args) => {
      const found = words(...args)
      if (args[0] === 'out') origin.set(found, `${args[1]}@${args[3]}`)
      return found
    }
    const simulator = new Simulator(plan, tell)
    let state = createSchedule(plan)
    let time = 0
    let sun = 0
    const cycleOf = new Map(plan.passes.map((item) => [item.pass.id, item.pass.cycle]))
    const reading = new Map<string, string>()
    for (let frame = 1; frame <= 40; frame++) {
      const delta = rng.pick([1 / 60, 1 / 30, 0.2])
      time += delta
      if (rng.chance(0.2)) sun++
      const before: ScheduleState = state
      const result = scheduleFrame(state, {
        time,
        delta,
        frame,
        sizes,
        inputs: { sun: [sun, 0, 0] },
        ...(rng.chance(0.5) && { budget: rng.int(3) }),
      })
      state = result.state
      for (const item of result.passes) states.set(item.state, (states.get(item.state) ?? 0) + 1)
      const starts = new Map<Id, Set<string>>()
      for (const seen of simulator.run(result)) {
        const label = `seed ${seed}, frame ${frame}, ${seen.pass} reads ${seen.step.resource}`
        const maker = made.find((item) => item.id === seen.step.resource)
        if (!maker || !seen.step.valid) continue
        for (const rows of [seen.rows, seen.next]) {
          const from = new Set(rows.map((row) => origin.get(row)))
          assert.equal(from.size, 1, `${label}: a mix of ${[...from].join(', ')}`)
        }
        const start = origin.get(seen.next[0])!.split('@')[1]
        const reader = cycleOf.get(seen.pass)
        if (reader === undefined) {
          // Everything a frame shows of one cycle began in the same frame.
          starts.set(maker.cycle, (starts.get(maker.cycle) ?? new Set()).add(start))
          assert(seen.step.mix >= 0 && seen.step.mix <= 1, label)
        } else if (reader !== maker.cycle && !maker.live) {
          // A cycle in parts keeps reading the same results until it is done, unless they are
          // made again in every frame. The planner leaves a note about those.
          const step = result.steps.find((item) => item.kind === 'pass' && item.pass === seen.pass)!
          assert(step.kind === 'pass')
          const key = `${reader}/${step.captured}/${seen.step.resource}`
          assert.equal(reading.get(key) ?? start, start, label)
          reading.set(key, start)
        }
      }
      for (const [id, found] of starts)
        assert.equal(found.size, 1, `seed ${seed}, frame ${frame}: ${id} shows ${[...found].join(', ')}`)
      assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
      if (frame % 10 === 0) {
        const again = scheduleFrame(JSON.parse(JSON.stringify(before)) as ScheduleState, {
          time,
          delta,
          frame,
          sizes,
          inputs: { sun: [sun, 0, 0] },
        })
        assert.deepEqual(
          again,
          scheduleFrame(before, { time, delta, frame, sizes, inputs: { sun: [sun, 0, 0] } }),
        )
      }
    }
  }
  for (const name of ['ran', 'part', 'fresh']) assert(states.get(name)! > 100, name)
})

test('The order of declaration changes neither the meaning nor what runs', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const graph = grow(random(seed), true)
    const names = (parts: FeaturePart[]) => {
      const plan = compilePlan(documentOf(...parts), webgpu)
      return {
        passes: plan.passes.map((item) => item.pass.id).sort(),
        reads: Object.fromEntries(
          plan.passes.map((item) => [item.pass.id, item.reads.map((entry) => entry.from?.version)]),
        ),
        copies: Object.fromEntries(plan.resources.map((item) => [item.resource.id, item.copies])),
      }
    }
    assert.deepEqual(names([...graph.parts].reverse()), names(graph.parts), `seed ${seed}`)
  }
})

test('Whatever a random document gets wrong, it ends in a fault with a path and never in a crash', () => {
  const codes = new Map<string, number>()
  for (let seed = 1; seed <= 1500 * cases; seed++) {
    const rng = random(seed * 104729)
    const stages = ['a', 'b']
    const names = Array.from({ length: 1 + rng.int(5) }, (_, i) => `t${i}`)
    const staged = new Set(names.filter(() => rng.chance(0.3)))
    const resource = (id: Id) =>
      color(
        id,
        {
          size: !rng.chance(0.1)
            ? extent.render()
            : rng.pick([extent.fixed(8, 8), extent.fixed(4, 4, 4), extent.of(rng.pick(names))]),
          ...(staged.has(id) && { stages }),
          ...(rng.chance(0.2) && { lifetime: lifetime.history(1) }),
          ...(rng.chance(0.05) && { shape: rng.pick(['2d-array', 'cube', '3d'] as const) }),
          ...(rng.chance(0.2) && { mips: rng.pick([2, 'full'] as const) }),
        },
        rng.chance(0.8) ? 'rgba16float' : rng.pick(['rgba8unorm', 'r32uint', 'depth32float', 'r8unorm']),
      )
    const stage = (id: Id) => (staged.has(id) !== rng.chance(0.05) ? { stage: rng.pick(stages) } : {})
    const access = () => {
      const id = rng.pick(names)
      return read(id, {
        ...(rng.chance(0.5) && stage(id)),
        ...(rng.chance(0.2) && { previous: 1 }),
        ...(rng.chance(0.1) && { optional: true }),
        ...(rng.chance(0.1) && { mip: rng.int(3) }),
      })
    }
    const target = () => {
      const id = rng.pick(names)
      return write(id, {
        ...stage(id),
        ...(rng.chance(0.3) && { mode: 'modify' }),
        ...(rng.chance(0.2) && { blend: 'over' }),
        ...(rng.chance(0.2) && { commutes: true }),
        ...(rng.chance(0.03) && { layer: rng.int(3) }),
      })
    }
    const passes = Array.from({ length: 1 + rng.int(5) }, (_, i) =>
      rng.pick([image, draw])(`p${i}`, {
        reads: Array.from({ length: rng.int(3) }, (_, k) => ({ ...access(), as: `r${k}` })),
        writes: Array.from({ length: 1 + rng.int(2) }, (_, k) => ({ ...target(), as: `o${k}` })),
        ...(rng.chance(0.2) && { cycle: 'c' }),
      }),
    )
    const capabilities: Capabilities = rng.pick([webgpu, webgl])
    try {
      const plan = compilePlan(
        documentOf(
          ...names.map(resource),
          ...passes,
          cycle('c', { update: update.frequency(5), parts: 1 + rng.int(3) }),
          show(rng.pick(names)),
        ),
        capabilities,
      )
      checkPlan(plan)
      inspectPlan(plan)
      const simulator = new Simulator(plan, dictionary(), false)
      let state = createSchedule(plan)
      for (let frame = 1; frame < 5; frame++) {
        const made = scheduleFrame(state, { time: frame / 9, delta: 1 / 9, frame, sizes })
        simulator.run(made)
        state = made.state
      }
      codes.set('fine', (codes.get('fine') ?? 0) + 1)
    } catch (error) {
      assert(error instanceof EngineFault, `seed ${seed}: ${error instanceof Error ? error.stack : ''}`)
      assert(error.data.path.length > 0, `seed ${seed}: ${error.message}`)
      assert.notEqual(error.data.code, 'render.copies', `seed ${seed}: ${error.message}`)
      codes.set(error.data.code, (codes.get(error.data.code) ?? 0) + 1)
    }
  }
  assert(codes.get('fine')! > 20 && codes.size > 10, JSON.stringify([...codes]))
})
