import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import { EngineFault } from '../src/engine'
import { cloudHost } from '../src/features/cloud/host'
import { createRaster, fieldHost, hostRaster } from '../src/features/field'
import { sceneHost } from '../src/host/scene'
import {
  render,
  feature,
  texture,
  pass,
  write,
  cycle,
  update,
  extent,
  lifetime,
  input,
  read,
} from '../src/index'
import { createDisplayGroup } from '../src/integration/group'
import { fault } from '../src/ir/fault'
import { camera, codeOf, output, setup, uniformsOf, world } from './host-kit'

const weather = (speed: number, revision: number, valid = true, drift?: number) =>
  world('valley', {
    revision,
    environment: {
      'weather.wind': [speed, 0, 0],
      ...(valid && { required: 1 }),
      ...(drift !== undefined && { 'weather.drift': [drift, 0] }),
    },
  })
function withDrift() {
  const scene = sceneHost()
  return setup({
    modules: [
      cloudHost(),
      {
        ...scene,
        inputs: {
          ...scene.inputs,
          'camera.exposure': (c) =>
            (c.input('cloud.drift') as readonly number[])[0] * Number(c.input('required')),
        },
      },
    ],
  })
}
test('probing a rejected world or view cannot advance the live wind', async () => {
  const { view, work, renderer } = withDrift()
  const a = await view({ world: weather(10, 1) })
  a.render({ time: 3, delta: 3 })
  await assert.rejects(a.update({ world: weather(20, 2, false) }), codeOf('render.missingInput'))
  await assert.rejects(view({ id: 'bad', world: weather(20, 2, false) }), codeOf('render.missingInput'))
  a.render({ time: 4, delta: 1 })
  assert.deepEqual(
    work('output.encode').map((x) => uniformsOf(x).exposure[0]),
    [30, 40],
  )
  renderer.dispose()
})
test('scene probes reuse only geometry facts, never live state, lights or custom inputs', async () => {
  const scene = sceneHost()
  const answers: unknown[] = []
  const blue: unknown[] = []
  const { view, renderer, device } = setup({
    modules: [
      {
        ...scene,
        inputs: {
          ...scene.inputs,
          'camera.exposure': (c) => {
            const changes = c.input('scene.casters.changes') as number[]
            const records = c.input('opaque.blue.count')
            answers.push([
              c.input('scene.instances.count'),
              c.input('scene.lights.count'),
              c.input('sun.illuminance'),
              c.input('required'),
              changes[3],
            ])
            blue.push(records)
            // A later probe must get a fresh array.
            changes[3] = 42
            return 1
          },
        },
      },
    ],
  })
  const light = {
    kind: 'directional',
    id: 'sun',
    color: [1, 1, 1],
    direction: [0, -1, 0],
    illuminance: 10,
  } as const
  const first = world('a', { lights: [light], environment: { required: 1 } })
  const main = await view({ world: first })
  const second = {
    ...first,
    revision: 2,
    lights: [{ ...light, illuminance: 20 }],
    environment: { required: 2 },
  }
  await main.update({ world: second })
  await assert.rejects(
    main.update({ world: { ...second, revision: 3, environment: {} } }),
    codeOf('render.missingInput'),
  )
  const third = {
    ...second,
    revision: 3,
    lights: [light, { ...light, id: 'lamp' }],
    environment: { required: 3 },
  }
  await main.update({ world: third })
  const instances = [...first.instances]
  instances.pop()
  await main.update({ world: { ...third, revision: 4, instances } })
  instances.push({ ...first.instances[1], id: 'another' })
  await main.update({ world: { ...third, revision: 5, instances } })
  // The array, length, and instance IDs are unchanged. Only the material assignment changes.
  instances[1] = { ...instances[1], surface: 'left' }
  await main.update({ world: { ...third, revision: 6, instances } })
  assert.deepEqual(answers, [
    [2, 0, [10, 10, 10], 1, Infinity],
    [2, 0, [20, 20, 20], 2, Infinity],
    [2, 1, [10, 10, 10], 3, Infinity],
    [1, 1, [10, 10, 10], 3, Infinity],
    [2, 1, [10, 10, 10], 3, Infinity],
    [2, 1, [10, 10, 10], 3, Infinity],
  ])
  main.render({ time: 0, delta: 0 })
  assert.deepEqual(answers.at(-1), [2, 1, [10, 10, 10], 3, Infinity])
  assert.deepEqual(blue, [1, 1, 1, 0, 1, 0, 0])
  renderer.dispose()
  assert.deepEqual(device.live, [])
})

test('group capture preserves field provenance but still snapshots ordinary inputs aliasing its data', async () => {
  const bed = createRaster({ columns: 2, rows: 2, spacing: 1, origin: [0, 0] })
  const scene = sceneHost()
  let ordinary: unknown
  const { view, renderer, device } = setup({
    modules: [
      fieldHost({ rasters: { height: bed } }),
      {
        ...scene,
        inputs: {
          ...scene.inputs,
          'ordinary.samples': () => bed.data,
          'camera.exposure': (context) => {
            assert.equal(hostRaster(context, 'height'), bed)
            ordinary = context.input('ordinary.samples')
            return 1
          },
        },
      },
    ],
  })
  const group = createDisplayGroup()
  try {
    const v = await view()
    group.render({ views: [v], seq: 1, time: 0, delta: 0 })
    assert.notEqual(ordinary, bed.data)
    assert.deepEqual(ordinary, bed.data)
  } finally {
    group.dispose()
    renderer.dispose()
    device.dispose()
  }
})

test('wind integrates monotonically or takes its committed world displacement', async () => {
  for (const order of [
    [0, 1],
    [1, 0],
  ]) {
    const { view, work, renderer } = withDrift()
    const views = await Promise.all(['a', 'b'].map((id) => view({ id, world: weather(2, 1) })))
    for (const i of order) views[i].render({ time: i + 1, delta: 1 })
    await views[0].update({ world: weather(4, 2) })
    views[0].render({ time: 3, delta: 2 })
    await views[0].update({ world: weather(4, 3, true, 17) })
    for (const i of order) views[i].render({ time: 100, delta: 1 })
    assert.deepEqual(
      work('output.encode')
        .slice(-3)
        .map((x) => uniformsOf(x).exposure[0]),
      [8, 17, 17],
    )
    renderer.dispose()
  }
})
test('only adopted frames notify observers, even after a replan and a failed submit', async () => {
  const sent: number[] = []
  const scene = sceneHost()
  const { device, view, renderer } = setup({
    modules: [
      {
        ...scene,
        operations: {
          ...scene.operations,
          'scene.upload': (c) => {
            scene.operations!['scene.upload'](c)
            c.afterSubmit(() => sent.push(c.frame))
          },
        },
      },
    ],
  })
  const a = await view()
  a.render({ time: 0, delta: 0 })
  await a.update({ size: [128, 32] })
  a.render({ time: 1, delta: 1 })
  const begin = device.begin.bind(device)
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      throw Error('injected')
    },
  })
  assert.throws(() => a.render({ time: 2, delta: 1 }), /injected/)
  assert.deepEqual(sent, [0, 1])
  device.begin = begin
  a.render({ time: 2, delta: 1 })
  const { plans, submitted, adopted } = a.inspect().execution
  assert.deepEqual([plans, submitted, adopted], [5, 3, 3])
  assert.deepEqual(sent, [0, 1, 2])
  renderer.dispose()
})

const sky = render.define(
  'clouds',
  feature(
    'sky',
    { category: 'test', description: 'Test.' },
    cycle('sky.make', { update: update.frequency(8), parts: 4 }),
    texture('sky.color', {
      format: 'rgba16float',
      size: extent.fixed(16, 16),
      lifetime: lifetime.persistent('world'),
    }),
    pass.image('sky.draw', {
      cycle: 'sky.make',
      writes: [write('sky.color', { as: 'color' })],
      program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }',
    }),
  ),
  output('sky.color'),
)

test('a display group spends a single shared budget and holds one visible copy per frame', async () => {
  for (const n of [1, 2]) {
    const { view, work, renderer, device } = setup()
    const views = await Promise.all(['a', 'b'].slice(0, n).map((id) => view({ id, document: sky })))
    const group = createDisplayGroup()
    const copies: string[] = []
    const completion: number[] = []
    const counts: number[] = []
    for (const [seq, time] of [0, 0.125, 0.14, 0.16, 0.175, 0.5].entries()) {
      const request = {
        seq: seq + 1,
        time,
        delta: 1 / 60,
        views: seq % 2 ? [...views].reverse() : views,
        cycleBudget: seq === 0 ? 0 : 1,
      }
      const first = group.render(request)
      assert.deepEqual(group.render(request), first)
      const seen = work('output.encode')
        .slice(-n)
        .map((w) => {
          const value = (w.kind === 'compute' ? w.bindings : w.batches[0].bindings).find(
            (b) => b.name === 'source',
          )!
          assert.ok('texture' in value)
          return value.texture
        })
      assert.equal(new Set(seen).size, 1)
      copies.push(seen[0])
      counts.push(work('sky.draw').length)
      completion.push(first.cycles.find((c) => c.id === 'sky.make')!.completed!)
    }
    assert.deepEqual(counts, [1, 2, 3, 4, 5, 6])
    assert.deepEqual(copies, [copies[0], copies[0], copies[0], copies[0], copies[4], copies[4]])
    assert.notEqual(copies[4], copies[0])
    assert.deepEqual(completion, [1, 1, 1, 1, 5, 5])
    assert.notEqual(completion[0], completion[4])
    assert.equal(work('output.encode').length, 6 * n)
    group.dispose()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
})

test('retrying a rejected view cannot submit shared work or an accepted sibling again', async () => {
  const { view, work, renderer, device } = setup()
  const views = await Promise.all(['a', 'b'].map((id) => view({ id, document: sky })))
  const group = createDisplayGroup()
  const req = { seq: 0, time: 0, delta: 0, views }
  const begin = device.begin.bind(device)
  let submissions = 0
  device.begin = (n) => {
    const e = begin(n)
    return {
      ...e,
      submit() {
        if (++submissions === 3) throw fault('frameDropped', [], 'injected')
        e.submit()
      },
    }
  }
  assert.throws(() => group.render(req), /injected/)
  assert.equal(views[0].inspect().frame, 0)
  assert.equal(views[1].inspect().frame, -1)
  assert.throws(() => group.render({ ...req, time: 1 }), codeOf('render.frameIdentity'))
  const retried = group.render(req)
  assert.equal(work('sky.draw').length, 1)
  assert.equal(submissions, 4)
  assert.equal(retried.shared, 1)
  assert.deepEqual(retried.views, ['a', 'b'])
  assert.equal(views[0].inspect().frame, 0)
  assert.equal(views[1].inspect().frame, 0)
  group.dispose()
  renderer.dispose()
})

const conditionalSky = (trigger: Parameters<typeof cycle>[1]['update']) =>
  render.define(
    'light',
    feature(
      'lighting',
      { category: 'sky', description: 'Precompute the sky requested by either camera.' },
      cycle('sky.make', { update: trigger }),
      texture('sky.color', {
        format: 'rgba16float',
        size: extent.fixed(16, 16),
        lifetime: lifetime.persistent('world'),
      }),
      pass.image('sky.draw', {
        cycle: 'sky.make',
        writes: [write('sky.color', { as: 'color' })],
        program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }',
      }),
      texture('display.color', { format: 'rgba8unorm' }),
      pass.image('encode', {
        when: input('visible'),
        reads: [read('sky.color', { as: 'sky' })],
        writes: [write('display.color', { as: 'color' })],
        program: 'fn kernel(id: vec3u) -> Out { return Out(textureLoad(sky, vec2i(0), 0)); }',
      }),
      pass.present('show', { from: 'display.color' }),
    ),
  )
test('a second camera may be the only active reader of a shared on-demand sky', async () => {
  const { view, work, renderer } = setup({
    modules: [{ id: 'camera', inputs: { visible: (c) => Number(c.camera.position[0] > 0) } }],
  })
  const document = conditionalSky(update.onDemand())
  const views = await Promise.all(['a', 'b'].map((id) => view({ id, document })))
  const group = createDisplayGroup()
  const draw = (seq: number) => group.render({ seq, time: 1, delta: 0, views })
  assert.equal(draw(1).shared, 0)
  await views[1].update({ camera: { ...camera, position: [1, 0, 0] } })
  assert.equal(draw(2).shared, 1)
  assert.equal(draw(3).shared, 0)
  assert.equal(work('sky.draw').length, 1)
  assert.equal(work('encode').length, 2)
  renderer.dispose()
})

test('a named shared every-frame cycle runs once per sequence even at equal times', async () => {
  const { view, work, renderer } = setup({ modules: [{ id: 'camera', inputs: { visible: () => 1 } }] })
  const document = conditionalSky(update.everyFrame())
  const views = await Promise.all(['a', 'b'].map((id) => view({ id, document })))
  const group = createDisplayGroup()
  for (const seq of [10, 11]) {
    const report = group.render({ seq, time: 1, delta: 0, views, cycleBudget: 0 })
    assert.equal(report.shared, 1)
    assert.equal(report.cycles[0].completed, seq)
  }
  assert.equal(work('sky.draw').length, 2)
  assert.equal(work('encode').length, 4)
  renderer.dispose()
})

test('an uncertain shared submission cannot be replayed or feed private draws', async () => {
  const { view, device, work, renderer } = setup()
  const views = [await view({ document: sky })]
  const request = { seq: 1, time: 0, delta: 0, views }
  const group = createDisplayGroup()
  let submissions = 0
  const begin = device.begin.bind(device)
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      submissions++
      throw Error('unknown outcome')
    },
  })
  for (let i = 0; i < 2; i++)
    assert.throws(
      () => group.render(request),
      (e) =>
        e instanceof EngineFault &&
        e.data.code === 'render.displayFrame' &&
        e.data.context.retry === false,
    )
  assert.equal(submissions, 1)
  assert.equal(work('output.encode').length, 0)
  assert.equal(views[0].inspect().execution.adopted, 0)
  renderer.dispose()
})

test('observer failures after submission are reported without repeating the frame', async () => {
  const scene = sceneHost()
  const { view, renderer } = setup({
    modules: [
      {
        ...scene,
        operations: {
          ...scene.operations,
          'scene.upload': (c) => {
            scene.operations!['scene.upload'](c)
            c.afterSubmit(() => {
              throw Error('observer')
            })
          },
        },
      },
    ],
  })
  const a = await view()
  a.render({ time: 0, delta: 0 })
  const { warnings, adopted } = a.inspect().execution
  assert.equal(adopted, 1)
  assert.match(warnings[0], /observer/)
  renderer.dispose()
})

test('a completed sequence cannot be reused after changing a participant', async () => {
  const { view, work, renderer } = setup()
  const views = [await view({ document: sky })]
  const group = createDisplayGroup()
  const request = { seq: 1, time: 0, delta: 0, views }
  const receipt = group.render(request)
  assert.equal(group.render(request), receipt)
  await views[0].update({ camera: { ...camera, position: [1, 0, 0] } })
  assert.throws(() => group.render(request), codeOf('render.frameIdentity'))
  assert.equal(work('output.encode').length, 1)
  group.render({ ...request, seq: 2 })
  assert.equal(work('output.encode').length, 2)
  group.dispose()
  renderer.dispose()
})

test('a pending retry cannot change the inputs of an already accepted view', async () => {
  const { view, device, renderer } = setup()
  const views = await Promise.all(['a', 'b'].map((id) => view({ id, document: sky })))
  const group = createDisplayGroup()
  const request = { seq: 1, time: 1, delta: 1, views }
  const begin = device.begin.bind(device)
  let calls = 0
  device.begin = (n) => {
    const encoder = begin(n)
    return {
      ...encoder,
      submit() {
        if (++calls === 3) throw fault('frameDropped', [], 'Rejected B')
        encoder.submit()
      },
    }
  }
  assert.throws(() => group.render(request), codeOf('render.displayFrame'))
  await views[0].update({ camera: { ...camera, position: [1, 0, 0] } })
  assert.throws(() => group.render(request), codeOf('render.frameIdentity'))
  assert.equal(calls, 3)
  renderer.dispose()
})

test('a confirmed pre-submit rejection of a GPU-only shared part preserves the last completed copy', async () => {
  const { view, work, device, renderer } = setup()
  const views = [await view({ document: sky })]
  const group = createDisplayGroup()
  const frame = { seq: 1, time: 0, delta: 1 / 60, views, cycleBudget: 1 }
  group.render(frame)
  const begin = device.begin.bind(device)
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      throw fault('frameDropped', [], 'before submission')
    },
  })
  const next = { ...frame, seq: 2, time: 0.125 }
  assert.throws(() => group.render(next), codeOf('render.displayFrame'))
  assert.equal(work('output.encode').length, 1)
  device.begin = begin
  const [decision] = group.render(next).cycles
  assert.deepEqual([decision.part, decision.completed, decision.charged], [1, 1, 1])
  renderer.dispose()
})

test('device replacement reuses the newest shared world even when the older view revives last', async (t) => {
  const replacement = createRecordingDevice()
  const scene = sceneHost()
  const { view, device, renderer } = setup({
    recover: async () => replacement,
    modules: [
      {
        ...scene,
        inputs: {
          ...scene.inputs,
          'camera.exposure': (c) => c.world.revision,
        },
      },
    ],
  })
  const a = await view({ id: 'a' })
  const b = await view({ id: 'b' })
  await a.update({ world: world('world', { revision: 2 }) })
  const group = createDisplayGroup()
  group.render({ seq: 1, time: 0, delta: 0, views: [a, b] })
  device.lose('test loss')
  // Linking can yield more than once after the replacement device is installed.
  await t.waitFor(
    () => {
      assert.equal(renderer.device, replacement)
      assert.ok(a.plan)
      assert.ok(b.plan)
    },
    { timeout: 10_000 },
  )
  group.render({ seq: 2, time: 1, delta: 1, views: [a, b] })
  const values = replacement.commands.flatMap((item) =>
    (item.kind === 'compute' || item.kind === 'raster') && item.label === 'output.encode'
      ? [uniformsOf(item).exposure[0]]
      : [],
  )
  assert.deepEqual(values, [2, 2])
  assert.ok(
    replacement.commands.some(
      (item) => item.kind === 'writeBuffer' && item.buffer.includes('scene.vertices'),
    ),
  )
  renderer.dispose()
})

test('a zero shared budget keeps a completed sky without an empty submission', async () => {
  const { view, all, renderer } = setup()
  const views = [await view({ document: sky })]
  const group = createDisplayGroup()
  group.render({ seq: 0, time: 0, delta: 0, views, cycleBudget: 0 })
  const blocked = group.render({ seq: 1, time: 0.125, delta: 0.125, views, cycleBudget: 0 })
  assert.equal(blocked.cycles[0].reason, 'budget')
  assert.equal(blocked.shared, 0)
  assert.equal(all('submit').length, 3)
  renderer.dispose()
})
