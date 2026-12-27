import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compilePlan,
  createSchedule,
  cycle,
  extent,
  f32,
  input,
  lever,
  lifetime,
  partOf,
  scheduleFrame,
  slot,
  module,
  texture,
  update,
  type Capabilities,
  type FeaturePart,
  type FrameRequest,
  type Id,
  type PassStep,
  type ScheduledFrame,
  type StepRead,
} from '../src/index'
import {
  color,
  documentOf,
  draw,
  fault,
  image,
  pass,
  read,
  show,
  webgl,
  webgpu,
  words,
  write,
} from './graph-fixtures'

/** Runs frames one after another and keeps the state between them. */
function player(parts: FeaturePart[], capabilities: Capabilities = webgpu) {
  let state = createSchedule(compilePlan(documentOf(...parts), capabilities))
  let frame = 0
  let time = 0
  return {
    get state() {
      return state
    },
    next(options: Partial<FrameRequest> = {}): ScheduledFrame {
      const delta = options.delta ?? 1 / 60
      frame = options.frame ?? frame + 1
      time = options.time ?? time + delta
      const made = scheduleFrame(state, {
        sizes: { render: [320, 200], output: [640, 400] },
        ...options,
        frame,
        time,
        delta,
      })
      state = made.state
      return made
    },
  }
}
const step = (made: ScheduledFrame, id: Id) =>
  made.steps.find((item): item is PassStep => item.kind === 'pass' && item.pass === id)
const state = (made: ScheduledFrame, id: Id) => made.passes.find((item) => item.pass === id)!.state
const seen = (made: ScheduledFrame, id: Id, index = 0) => step(made, id)!.reads[index] as StepRead
const sky = (options: Parameters<typeof cycle>[1], more: FeaturePart[] = []): FeaturePart[] => [
  color('sky', { size: extent.fixed(64, 64) }),
  color('out'),
  cycle('sky.update', options),
  image('sky.make', { cycle: 'sky.update', writes: [write('sky')] }),
  image('use', {
    reads: [read('sky', options.interpolate ? { blend: true } : {})],
    writes: [write('out')],
  }),
  show('out'),
  ...more,
]

test('A pass in every frame runs in every frame with the inputs of that frame', () => {
  const play = player([
    color('out'),
    image('p', { writes: [write('out')], uniforms: { sun: { type: 'f32', value: input('sun') } } }),
    show('out'),
  ])
  for (let i = 1; i <= 3; i++) {
    const made = play.next({ inputs: { sun: i, unused: 3 } })
    assert.deepEqual(step(made, 'p')!.inputs, { sun: i })
    assert.equal(step(made, 'p')!.captured, i)
    assert.deepEqual(
      made.steps.map((item) => item.kind),
      ['pass', 'pass'],
    )
  }
  const issue = fault(() => play.next(), 'missingInput')
  assert.equal(issue.context.input, 'sun')
})

test('A frequency holds its period and does not depend on the frame rate', () => {
  const runs = (rate: number) => {
    const play = player(sky({ update: update.frequency(8) }))
    let count = 0
    for (let i = 0; i < rate * 2; i++)
      if (step(play.next({ delta: 1 / rate, time: i / rate }), 'sky.make')) count++
    return count
  }
  assert.deepEqual([runs(24), runs(60), runs(144)], [16, 16, 16])
  // A slower frame rate than the frequency runs it once per frame.
  assert.equal(runs(5), 10)
})

test('A cycle in parts captures its inputs once and publishes them all at once', () => {
  const play = player([
    texture('sky', { format: 'rgba16float', size: extent.fixed(64, 64) }),
    texture('light', { format: 'rgba16float', size: extent.fixed(4, 4, 8), shape: '3d' }),
    color('out'),
    cycle('sky.update', { update: update.onChange('sun'), parts: 4 }),
    image('light.make', {
      cycle: 'sky.update',
      reads: [read('sky')],
      writes: [write('light')],
      uniforms: { sun: { type: 'f32', value: input('sun') } },
    }),
    image('sky.make', {
      cycle: 'sky.update',
      writes: [write('sky')],
      uniforms: { sun: { type: 'f32', value: input('sun') } },
    }),
    image('use', { reads: [read('sky'), read('light')], writes: [write('out')] }),
    show('out'),
  ])
  // The first result has to be complete before anyone reads it.
  const first = play.next({ inputs: { sun: 0 } })
  assert.deepEqual([state(first, 'sky.make'), state(first, 'light.make')], ['ran', 'ran'])
  assert.equal(step(first, 'sky.make')!.region!.height, 64)
  const before = seen(first, 'use').copy
  assert.equal(state(play.next({ inputs: { sun: 0 } }), 'sky.make'), 'fresh')

  const frames = [1, 2, 3, 4].map((sun) => play.next({ inputs: { sun } }))
  const work = frames.flatMap((made) =>
    ['sky.make', 'light.make'].flatMap((id) => {
      const found = step(made, id)
      return found ? [found] : []
    }),
  )
  for (const item of work) {
    assert.deepEqual(item.inputs, { sun: 1 })
    assert.equal(item.captured, 3)
  }
  assert.deepEqual(
    frames.map((made) => seen(made, 'use').copy === before),
    [true, true, true, false],
  )
  assert.deepEqual(
    frames.map((made) => seen(made, 'use', 1).copy === seen(first, 'use', 1).copy),
    [true, true, true, false],
  )
  // Together the parts cover each target exactly once.
  const covered = (id: Id, side: 'height' | 'depth') =>
    work.filter((item) => item.pass === id).reduce((sum, item) => sum + item.region![side], 0)
  assert.equal(covered('sky.make', 'height'), 64)
  assert.equal(covered('light.make', 'depth'), 8)
  // The sun moved while the cycle was busy, so it starts again.
  assert.equal(step(play.next({ inputs: { sun: 4 } }), 'sky.make')!.captured, 7)
})

test('Interpolation moves from the last result to the newest one and then stays there', () => {
  const play = player(sky({ update: update.frequency(10), interpolate: true }))
  const at = (time: number) => seen(play.next({ time }), 'use')
  const first = at(0)
  assert.equal(first.copy, first.next)
  const second = at(0.1)
  assert.deepEqual([second.mix, second.copy, second.next !== second.copy], [0, first.next, true])
  assert(Math.abs(at(0.15).mix - 0.5) < 1e-9)
  // A late frame shows the newest result and does not run past it.
  const late = scheduleFrame(play.state, {
    time: 0.19999,
    delta: 0.05,
    frame: 99,
    sizes: { render: [1, 1], output: [1, 1] },
  })
  assert(seen(late, 'use').mix <= 1)
  const changed = player(sky({ update: update.onChange('sun'), parts: 4, interpolate: true }))
  const mixes: number[] = []
  for (let i = 0; i < 14; i++) {
    const made = changed.next({ inputs: { sun: i > 1 ? 1 : 0 }, delta: 0.1 })
    const { mix, copy, next } = seen(made, 'use')
    mixes.push(copy === next ? -1 : Number(mix.toFixed(2)))
  }
  // Four frames of work, then a blend over the time that the work took, then rest.
  assert.deepEqual(mixes, [-1, -1, -1, -1, -1, 0, 0.25, 0.5, 0.75, 1, 1, 1, 1, 1])
})

test('A cut ends blending and makes history invalid until it exists again', () => {
  const play = player([
    color('memory', { lifetime: lifetime.history(1) }),
    image('p', { reads: [read('memory', { as: 'before', previous: 1 })], writes: [write('memory')] }),
    show('memory'),
  ])
  const valid = (options?: Partial<FrameRequest>) => {
    const made = play.next(options)
    const { copy, valid: ok } = seen(made, 'p')
    assert.notEqual(copy, step(made, 'p')!.writes[0].copy)
    return ok
  }
  assert.deepEqual(
    [valid(), valid(), valid({ cut: true }), valid(), valid({ frame: 9 }), valid()],
    [false, true, false, true, false, true],
  )
  // A new size has new storage.
  const small = { render: [100, 100], output: [100, 100] } as const
  assert.equal(valid({ sizes: small }), false)
  assert.equal(valid({ sizes: small }), true)
  assert.equal(valid({ sizes: small, lost: ['memory'] }), false)

  const blending = player(sky({ update: update.frequency(10), interpolate: true }))
  blending.next({ time: 0 })
  blending.next({ time: 0.1 })
  const cut = seen(blending.next({ time: 0.15, cut: true }), 'use')
  assert.equal(cut.copy, cut.next)
})

test('Work on demand runs only when a running pass reads it and it is stale', () => {
  const parts: FeaturePart[] = [
    color('irradiance', { size: extent.fixed(32, 32) }),
    color('filtered', { size: extent.fixed(32, 32) }),
    color('out', { stages: ['base', 'reflections'] }),
    cycle('filter', { update: update.onDemand() }),
    cycle('gather', { update: update.onDemand() }),
    image('gather.make', {
      cycle: 'gather',
      writes: [write('irradiance')],
      uniforms: { sun: { type: 'f32', value: input('sun') } },
    }),
    image('filter.make', { cycle: 'filter', reads: [read('irradiance')], writes: [write('filtered')] }),
    image('base', { writes: [write('out', { stage: 'base' })] }),
    draw('reflect', {
      when: input('reflections'),
      reads: [read('filtered')],
      writes: [write('out', { stage: 'reflections', mode: 'modify', blend: 'add' })],
    }),
    show('out'),
  ]
  const play = player(parts)
  const ran = (inputs: Record<string, number>) => {
    const made = play.next({ inputs })
    return ['gather.make', 'filter.make', 'reflect'].filter((id) => step(made, id))
  }
  assert.deepEqual(ran({ sun: 1, reflections: 0 }), [])
  assert.deepEqual(ran({ sun: 1, reflections: 1 }), ['gather.make', 'filter.make', 'reflect'])
  assert.deepEqual(ran({ sun: 1, reflections: 1 }), ['reflect'])
  // The change of an input reaches the filter through what it reads.
  assert.deepEqual(ran({ sun: 2, reflections: 1 }), ['gather.make', 'filter.make', 'reflect'])
  assert.deepEqual(ran({ sun: 3, reflections: 0 }), [])
  assert.deepEqual(ran({ sun: 3, reflections: 1 }), ['gather.make', 'filter.make', 'reflect'])
})

test('A cycle that runs once runs again only when its storage is lost', () => {
  const play = player(sky({ update: update.once() }))
  const ran = (options?: Partial<FrameRequest>) => step(play.next(options), 'sky.make') !== undefined
  assert.deepEqual(
    [ran(), ran(), ran(), ran({ lost: ['sky'] }), ran()],
    [true, false, false, true, false],
  )
})

test('A condition skips a pass and its readers find a cleared texture', () => {
  const play = player([
    color('ao'),
    color('out'),
    image('occlusion', { when: input('ao'), writes: [write('ao', { clear: [1, 1, 1, 1] })] }),
    image('light', { reads: [read('ao')], writes: [write('out')] }),
    show('out'),
  ])
  const off = play.next({ inputs: { ao: 0 } })
  assert.equal(state(off, 'occlusion'), 'disabled')
  assert.deepEqual(off.steps[0], {
    kind: 'clear',
    resource: 'ao',
    copy: 0,
    mip: 0,
    layer: null,
    value: [1, 1, 1, 1],
  })
  assert.equal(state(play.next({ inputs: { ao: 1 } }), 'occlusion'), 'ran')
})

test('Skipping the first draw of a target leaves the clearing to the next one', () => {
  const play = player([
    color('scene', { stages: ['sky', 'solid'] }),
    draw('sky', { when: input('sky'), writes: [write('scene', { stage: 'sky' })] }),
    draw('solid', { writes: [write('scene', { stage: 'solid', mode: 'modify' })] }),
    show('scene'),
  ])
  const load = (sky: number) => step(play.next({ inputs: { sky } }), 'solid')!.writes[0].load
  assert.deepEqual([load(1), load(0), load(1)], ['load', 'clear', 'load'])
})

test('Mips that do not exist at the current size are skipped', () => {
  const play = player([
    color('pyramid', { mips: 'full' }),
    color('out'),
    image('m0', { writes: [write('pyramid')] }),
    ...[1, 2, 3, 4].map((mip) =>
      image(`m${mip}`, {
        reads: [read('pyramid', { as: 'finer', mip: mip - 1 })],
        writes: [write('pyramid', { mip })],
      }),
    ),
    image('use', { reads: [read('pyramid')], writes: [write('out')] }),
    show('out'),
  ])
  const states = (render: readonly [number, number]) =>
    play
      .next({ sizes: { render, output: [8, 8] } })
      .passes.filter((item) => item.pass.startsWith('m'))
      .map((item) => item.state)
  assert.deepEqual(states([8, 4]), ['ran', 'ran', 'ran', 'ran', 'outOfRange'])
  assert.deepEqual(states([2, 1]), ['ran', 'ran', 'outOfRange', 'outOfRange', 'outOfRange'])
  assert.deepEqual(states([640, 480]), ['ran', 'ran', 'ran', 'ran', 'ran'])
})

test('A budget limits the parts of a frame and starves no cycle', () => {
  const names = ['a', 'b', 'c']
  const play = player([
    ...names.flatMap((id) => [
      color(id, { size: extent.fixed(16, 16) }),
      cycle(`${id}.update`, { update: update.everyFrame(), parts: 4 }),
      image(`${id}.make`, { cycle: `${id}.update`, writes: [write(id)] }),
    ]),
    color('out'),
    image('use', { reads: names.map((id) => read(id)), writes: [write('out')] }),
    show('out'),
  ])
  const first = play.next({ budget: 1 })
  // Nobody has a result yet, so all of them have to run.
  for (const id of names) assert.equal(state(first, `${id}.make`), 'ran')
  const counts = new Map<string, number>()
  for (let i = 0; i < 30; i++) {
    const made = play.next({ budget: 1 })
    const ran = names.filter((id) => step(made, `${id}.make`))
    assert.equal(ran.length, 1)
    counts.set(ran[0], (counts.get(ran[0]) ?? 0) + 1)
  }
  assert.deepEqual([...counts.values()], [10, 10, 10])
  const stopped = play.next({ budget: 0 })
  assert(names.every((id) => !step(stopped, `${id}.make`)))
})

test('Work that falls behind its frequency runs more parts per frame', () => {
  const play = player(sky({ update: update.frequency(2), parts: 32 }))
  play.next({ time: 0 })
  const rows: number[] = []
  for (let i = 0; i < 10; i++) {
    const made = play.next({ time: 0.5 + i / 20, delta: 1 / 20 })
    rows.push(step(made, 'sky.make')?.region?.height ?? 0)
  }
  // Ten frames per period have to do 64 rows, which is more than one part of two rows each.
  assert.equal(
    rows.reduce((sum, item) => sum + item, 0),
    64,
  )
  assert(rows.every((item) => item > 2))
  // The next period begins on time.
  assert.equal(step(play.next({ time: 1, delta: 1 / 20 }), 'sky.make')!.region!.y, 0)
})

test('Levers change scale, uniforms and rates without a new plan', () => {
  const play = player([
    color('fog'),
    color('out'),
    cycle('fog.update', { update: update.frequency(10) }),
    image('fog.make', { cycle: 'fog.update', writes: [write('fog')], uniforms: { steps: f32(32) } }),
    image('use', { reads: [read('fog')], writes: [write('out')] }),
    show('out'),
    lever('fog.scale', {
      description: '',
      controls: { kind: 'scale', resources: ['fog'] },
      levels: [0.5, 0.75, 1],
    }),
    lever('fog.steps', {
      description: '',
      controls: { kind: 'uniform', pass: 'fog.make', name: 'steps' },
      levels: [8, 32],
    }),
    lever('fog.rate', {
      description: '',
      controls: { kind: 'rate', cycle: 'fog.update' },
      levels: [1, 10],
    }),
  ])
  const best = play.next({ time: 0 })
  assert.deepEqual(step(best, 'fog.make')!.uniforms, { steps: 32 })
  assert.deepEqual(step(best, 'fog.make')!.viewport, { width: 320, height: 200 })
  const levers = { 'fog.scale': 0.5, 'fog.steps': 8, 'fog.rate': 10 }
  const low = play.next({ time: 0.1, levers })
  assert.deepEqual(step(low, 'fog.make')!.viewport, { width: 160, height: 100 })
  assert.deepEqual(step(low, 'fog.make')!.uniforms, { steps: 8 })
  assert.equal(seen(low, 'use').scale, 0.5)
  // The storage keeps its size and its content keeps the scale it was made with.
  assert.deepEqual(low.sizes.fog, best.sizes.fog)
  assert.equal(seen(play.next({ time: 0.15 }), 'use').scale, 0.5)
  assert.equal(seen(play.next({ time: 0.2 }), 'use').scale, 1)
  const slow = [0.3, 0.6, 0.9].map((time) =>
    step(play.next({ time, levers: { 'fog.rate': 1 } }), 'fog.make'),
  )
  assert(slow.filter(Boolean).length <= 1)
  fault(() => play.next({ levers: { 'fog.scale': 2 } }), 'lever')
  fault(() => play.next({ levers: { 'fog.size': 1 } }), 'lever')
})

test('Persistent content starts as zeros and is changed in place', () => {
  const play = player([
    color('heat', { lifetime: lifetime.persistent('world'), size: extent.fixed(32, 32) }),
    draw('add', { writes: [write('heat', { mode: 'modify', blend: 'add' })] }),
  ])
  for (let i = 0; i < 3; i++)
    assert.deepEqual(step(play.next(), 'add')!.writes, [{ resource: 'heat', copy: 0, load: 'load' }])
})

test('Persistent content that a split cycle changes in part is copied out of sight first', () => {
  const play = player([
    color('map', {
      lifetime: lifetime.persistent(),
      shape: '2d-array',
      size: extent.fixed(16, 16, 2),
    }),
    color('out'),
    cycle('far', { update: update.onChange('sun'), parts: 2 }),
    image('make', { cycle: 'far', writes: [write('map', { layer: 1 })] }),
    image('use', { reads: [read('map')], writes: [write('out')] }),
    show('out'),
  ])
  const first = play.next({ inputs: { sun: 0 } })
  const [duplicate] = first.steps
  assert.equal(duplicate.kind, 'duplicate')
  assert.equal(seen(first, 'use').copy, step(first, 'make')!.writes[0].copy)
  const second = play.next({ inputs: { sun: 1 } })
  assert.notEqual(seen(second, 'use').copy, step(second, 'make')!.writes[0].copy)
  assert.deepEqual(
    second.steps.map((item) => item.kind),
    ['duplicate', 'pass', 'pass', 'pass'],
  )
  assert.equal(step(play.next({ inputs: { sun: 1 } }), 'make')!.writes[0].load, 'load')
})

test('A pass that replaces what it reads alternates between two copies', () => {
  const play = player([
    color('waves', { lifetime: lifetime.persistent() }),
    image('simulate', {
      reads: [read('waves', { as: 'before' })],
      writes: [write('waves', { mode: 'modify' })],
    }),
    show('waves'),
  ])
  const copies = [1, 2, 3].map(() => {
    const made = play.next()
    assert.equal(seen(made, 'show').copy, step(made, 'simulate')!.writes[0].copy)
    return [seen(made, 'simulate').copy, step(made, 'simulate')!.writes[0].copy]
  })
  assert.deepEqual(copies, [
    [0, 1],
    [1, 0],
    [0, 1],
  ])
})

test('Compute passes get their target cleared by a step of its own', () => {
  const parts = [
    color('scene', { stages: ['a', 'b'] }),
    color('mask'),
    image('mask.make', { writes: [write('mask')] }),
    draw('paint', { when: input('on'), writes: [write('scene', { stage: 'a' })] }),
    pass.compute('scatter', {
      program: '',
      reads: [read('mask')],
      writes: [write('scene', { stage: 'b', mode: 'modify', clear: [0, 0, 0, 1] })],
      workgroups: [1, 1, 1],
    }),
    show('scene'),
  ]
  const play = player(parts)
  const made = play.next({ inputs: { on: 0 } })
  const at = made.steps.findIndex((item) => item.kind === 'pass' && item.pass === 'scatter')
  const before = made.steps[at - 1]
  assert(before.kind === 'clear')
  assert.deepEqual([before.resource, before.value], ['scene', [0, 0, 0, 1]])
  assert.equal(step(made, 'scatter')!.writes[0].load, 'load')
})

test('Buffers may change their length and keep what they hold', () => {
  const play = player([
    words('list', { count: input('list.length'), lifetime: lifetime.persistent('world') }),
    pass.host('fill', { operation: 'fill', writes: [write('list')], when: input('dirty') }),
  ])
  const first = play.next({ inputs: { 'list.length': 4, dirty: 1 } })
  assert.deepEqual(first.sizes.list, { kind: 'buffer', count: 4 })
  const second = play.next({ inputs: { 'list.length': 9, dirty: 0 } })
  assert.deepEqual(second.sizes.list, { kind: 'buffer', count: 9 })
  assert.equal(second.current.list, first.current.list)
  assert.equal(play.state.resources.list.results.length, 1)
  fault(() => play.next({ inputs: { 'list.length': -1, dirty: 0 } }), 'input')
})

test('Uniforms of modules bring their inputs to every pass that can call them', () => {
  const play = player([
    color('out'),
    slot('wind', { description: '', signature: 'fn wind() -> f32', fallback: 'return 0.0;' }),
    module('wind.gusts', {
      description: '',
      code: '',
      fills: 'wind',
      uniforms: { gust: { type: 'f32', value: input('weather.gust') } },
    }),
    image('p', { uses: ['wind'], writes: [write('out')] }),
    show('out'),
  ])
  const made = play.next({ inputs: { 'weather.gust': 0.3 } })
  assert.deepEqual(step(made, 'p')!.inputs, { 'weather.gust': 0.3 })
})

test('A new plan keeps what both plans declare in the same way', () => {
  const memory = color('memory', { lifetime: lifetime.history(1) })
  const remember = image('p', {
    reads: [read('memory', { as: 'before', previous: 1 })],
    writes: [write('memory')],
  })
  const parts = [...sky({ update: update.once() }), memory, remember]
  const play = player([...parts, pass.readback('back', { from: 'memory', to: 'x' })])
  play.next()
  play.next()
  const longer = documentOf(
    ...parts,
    color('extra'),
    image('extra.make', { writes: [write('extra')] }),
    pass.readback('more', { from: 'extra', to: 'y' }),
    pass.readback('back', { from: 'memory', to: 'x' }),
  )
  const request = {
    time: 1,
    delta: 0.1,
    frame: 3,
    sizes: { render: [320, 200], output: [640, 400] },
  } as const
  const kept = scheduleFrame(createSchedule(compilePlan(longer, webgpu), play.state), request)
  assert.equal(state(kept, 'sky.make'), 'fresh')
  assert.equal(seen(kept, 'p').valid, true)
  const fresh = scheduleFrame(createSchedule(compilePlan(longer, webgpu)), request)
  assert.equal(state(fresh, 'sky.make'), 'ran')
  assert.equal(seen(fresh, 'p').valid, false)
  // A resource with another description has other storage.
  const other = documentOf(
    ...parts.filter((item) => item !== memory),
    color('memory', { lifetime: lifetime.history(1) }, 'rgba8unorm'),
    pass.readback('back', { from: 'memory', to: 'x' }),
  )
  const changed = scheduleFrame(createSchedule(compilePlan(other, webgpu), play.state), request)
  assert.equal(seen(changed, 'p').valid, false)
})

test('Scheduling changes nothing it was given, and requests are checked', () => {
  const plan = compilePlan(documentOf(...sky({ update: update.frequency(8), parts: 3 })), webgl)
  const start = createSchedule(plan)
  const text = JSON.stringify(start)
  const sun = [1, 2, 3]
  const request = {
    time: 0,
    delta: 0,
    frame: 5,
    inputs: { sun },
    sizes: { render: [8, 8], output: [8, 8] },
  } as const
  const made = scheduleFrame(start, request)
  assert.deepEqual(scheduleFrame(start, request), made)
  assert.equal(JSON.stringify(start), text)
  assert(!Object.isFrozen(sun))
  assert(Object.isFrozen(made.state.resources))
  assert.deepEqual(fault(() => scheduleFrame(made.state, request), 'frame').path, ['frame'])
  fault(() => scheduleFrame(start, { ...request, time: NaN }), 'frame')
  fault(() => scheduleFrame(start, { ...request, delta: -1 }), 'frame')
  fault(() => scheduleFrame(start, { ...request, budget: 0.5 }), 'frame')
  fault(() => scheduleFrame(start, { ...request, sizes: { render: [0, 8], output: [8, 8] } }), 'frame')
})

test('Parts divide slices or rows without a gap or an overlap', () => {
  for (const depth of [1, 5, 32])
    for (const height of [1, 7, 64])
      for (const count of [1, 3, 8, 16]) {
        const area = { x: 0, y: 0, z: 2, width: 4, height, depth }
        const rows = Array.from({ length: count }, (_, from) => {
          const box = partOf(area, { from, to: from + 1, count })
          if (!box) return []
          return Array.from({ length: box.depth * box.height }, (_, i) => {
            const z = box.z + Math.floor(i / box.height)
            return `${z}/${box.y + (i % box.height)}`
          })
        }).flat()
        assert.equal(rows.length, depth * height)
        assert.equal(new Set(rows).size, rows.length)
      }
})

test('the cycle report agrees with the scheduled writes for all five policies without a second run', () => {
  const scenarios = [
    [update.everyFrame(), ['everyFrame', 'everyFrame', 'everyFrame', 'everyFrame', 'everyFrame']],
    [update.frequency(8), ['first', 'fresh', 'fresh', 'frequency', 'first']],
    [update.onChange('sun'), ['first', 'fresh', 'onChange', 'fresh', 'first']],
    [update.onDemand(), ['first', 'fresh', 'fresh', 'fresh', 'first']],
    [update.once(), ['first', 'fresh', 'fresh', 'fresh', 'first']],
  ] as const
  for (const [trigger, reasons] of scenarios) {
    const play = player(sky({ update: trigger }))
    for (const [i, time] of [0, 0.02, 0.07, 0.125, 0.15].entries()) {
      const made = play.next({ time, inputs: { sun: i < 2 ? 1 : 2 }, lost: i === 4 ? ['sky'] : [] })
      const [decision] = made.decisions
      assert.equal(decision.update, trigger.kind)
      assert.equal(decision.reason, reasons[i])
      assert.equal(decision.parts > 0, Boolean(step(made, 'sky.make')))
      assert.equal(state(made, 'sky.make'), reasons[i] === 'fresh' ? 'fresh' : 'ran')
      assert.equal(decision.charged, ['frequency', 'onChange'].includes(reasons[i]) ? 1 : 0)
    }
  }
})

/** Neither the names nor the order of declarations are the sunset graph. */
function splitChain() {
  const rows: [string, number, number, string[]][] = [
    ['env', 2, 1, ['air', 'dome']],
    ['air', 8, 4, ['light']],
    ['dome', 8, 7, ['light', 'air']],
    ['light', 8, 6, []],
  ]
  return player([
    ...rows.flatMap(([id, hz, parts, reads]) => [
      color(id, { size: extent.fixed(64, 64) }),
      cycle(id + '.update', { update: update.frequency(hz), parts, interpolate: true }),
      image(id + '.make', {
        cycle: id + '.update',
        reads: reads.map((source) => read(source, { blend: true })),
        writes: [write(id)],
      }),
    ]),
    color('out'),
    image('use', {
      reads: rows.map(([id]) => read(id, { blend: true })),
      writes: [write('out')],
    }),
    show('out'),
  ])
}

test('Dependency order finishes the previous reader before its producer and pins both blended copies', () => {
  for (const [fps, budget] of [
    [24, 6],
    [30, 5],
    [60, 3],
  ]) {
    const play = splitChain()
    const done = new Map<string, number>()
    const counts = new Map<string, number>()
    const sources = new Map<string, readonly (StepRead | null)[]>()
    for (let seq = 0; seq < 2 * fps; seq++) {
      const result = play.next({
        frame: seq,
        time: seq / fps,
        delta: 1 / fps,
        budget,
        cycleOrder: 'dependency',
      })
      assert.ok(result.decisions.reduce((n, d) => n + d.charged, 0) <= budget)
      assert.ok(step(result, 'use'))
      for (const d of result.decisions) {
        const name = d.id.split('.')[0]
        const pass = step(result, name + '.make')
        if (pass) {
          if (pass.captured === seq) sources.set(name, pass.reads)
          else assert.deepEqual(pass.reads, sources.get(name))
        }
        if (d.completed !== seq) continue
        if (seq >= fps) {
          assert.ok(seq - done.get(name)! <= Math.ceil(fps / (name === 'env' ? 2 : 8)))
          counts.set(name, (counts.get(name) ?? 0) + 1)
        }
        done.set(name, seq)
      }
    }
    assert.deepEqual(
      ['light', 'air', 'dome', 'env'].map((id) => counts.get(id)),
      [8, 8, 8, 2],
    )
  }
})

test('A zero budget and a clock jump keep the complete results and do not replay elapsed periods', () => {
  const play = splitChain()
  const next = (time: number, budget: number) => play.next({ time, budget, cycleOrder: 'dependency' })
  const first = next(0, 0)
  const paused = next(0.5, 0)
  assert.ok(paused.decisions.every((d) => d.reason === 'budget' && d.parts === 0))
  assert.deepEqual(seen(paused, 'use'), seen(first, 'use'))
  const jump = next(50, 1000)
  assert.equal(
    jump.decisions.reduce((n, d) => n + d.charged, 0),
    18,
  )
  assert.ok(jump.decisions.every((d) => d.completed === jump.state.frame))
  assert.ok(next(50, 1000).decisions.every((d) => d.reason === 'fresh'))

  const solo = () => player(sky({ update: update.frequency(8), parts: 6 }))
  const a = solo(),
    b = solo()
  for (let i = 0; i < 24; i++) {
    const regular = a.next({ budget: 6 })
    const opted = b.next({ budget: 6, cycleOrder: 'dependency' })
    assert.deepEqual(opted.decisions, regular.decisions)
    assert.deepEqual(opted.steps, regular.steps)
  }
})
