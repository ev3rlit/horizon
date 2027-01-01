import test from 'node:test'
import assert from 'node:assert/strict'
import * as vf from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as r from '@everlight/rendering/radiance'

const basis = 'rect.v1',
  band = '500-600nm',
  unit = 'W/(m^2*sr)' as const
const domain = { space: 'Room', clock: 'game', axes: 'xyz', boundary: 'reject', unit: 'm' } as const
const value = { quantity: 'radiance', shape: 'scalar', support: 'point', unit, basis, band } as const
const windows = vf.define('windows', { owner: 'building', domain, value })
const ambient = vf.define('other', { owner: 'building', domain, value })
const combined = vf.derive('combined', 'add@1', [windows, ambient])
const layout: r.BandLayout = {
  band,
  panels: [-1, 1].map((x, i) => ({
    id: 'p' + i,
    group: 'room',
    width: 2,
    height: 4,
    position: [x, 0, 4],
    direction: [0, 0, -1],
    right: [1, 0, 0],
  })),
}
const spec = {
  layout,
  basis,
  fields: [windows, ambient, combined],
  emission: { p0: 'combined', p1: 'combined' },
  occlusion: 'boxes',
}
const wall = { kind: 'wall', position: [0, 0, 0], normal: [0, 0, 1] } as const
const pixel = {
  kind: 'pixel' as const,
  position: wall.position,
  samples: layout.panels.map((p) => ({ direction: p.position, weight: 1 })),
}
const mirror = { ...wall, kind: 'mirror', eye: [1, 0, 4] } as const
const scope = { id: 'Room', generation: 1 }
function take<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const grid = take(
  vf.tiles(
    {
      scope,
      revision: 1,
      at: 1,
      originRevision: 0,
      origin: [-2, -1, 3],
      counts: [2, 1, 1],
      side: 1,
      cellM: 2,
      unit,
      missing: 'unknown',
    },
    [
      { index: [0, 0, 0], values: [10] },
      { index: [1, 0, 0], values: [0] },
    ],
  ),
)
function bind(t: vf.TiledField, boxes: r.Blocker[] = [], other = 0) {
  const { revision, at } = t.spec
  const values = { windows: t.reference, other, boxes }
  const grant = observation.authorize({
    scope: 'Room',
    generation: 1,
    fields: Object.keys(values),
    id: 'owner',
    span: [0, 12],
  })
  const read = take(
    observation.pin(
      { source: 'live', scope: 'Room', generation: 1, revision, at, committedThrough: at, values },
      grant,
    ),
  )
  return {
    grant,
    observation: read,
    providers: { windows: take(t.provider('building', read, 'windows')), other: { owner: 'building' } },
  }
}
test('F01–03 Field graph samples immutable pages, adds sources, preserves direction and moves occlusion', () => {
  const p = r.compileFieldScene(JSON.parse(JSON.stringify(spec)))
  assert.equal(p.document.kind, 'field')
  const first = bind(grid)
  const frame = p.open(first)
  const v = frame.evaluate(pixel, { unit, max: 0 })
  assert.equal(v.value, 5)
  assert.equal(v.method, 'group')
  assert.equal(frame.evaluate(mirror, { unit, max: 0 }).value, 10)
  assert.equal(frame.evaluate(mirror, { unit, max: 0 }).method, 'full')
  assert.equal(frame.evaluate(wall).unit, 'W/m^2')
  assert(observation.match({ requires: ['radiance'], max: { [r.bandMetric(unit)]: 0 } }, v.supply).ok)
  assert(!observation.match({ requires: ['luminance.cd-m2'] }, v.supply).ok)
  assert.throws(() => frame.evaluate(wall, { unit, max: 1 }))
  const moved = take(
    grid.edit({
      scope,
      baseRevision: 1,
      at: 2,
      unit,
      pages: { start: [0, 0, 0], size: [2, 1, 1], values: new Float64Array([0, 10]) },
    }),
  )
  const next = bind(moved)
  const f = p.open(next)
  assert.equal(f.evaluate(pixel).value, 5)
  assert.equal(f.evaluate(mirror).value, 0)
  assert.equal(f.evaluate(wall).value, frame.evaluate(wall).value)
  assert.equal(f.evaluate(pixel).version.revision, 2)
  assert(!grid.provider('building', next.observation, 'windows').ok)
  const occluded = p.open(bind(moved, [{ minimum: [0, -2, 1], maximum: [2, 2, 2] }]))
  for (const q of [pixel, wall, mirror]) assert.equal(occluded.evaluate(q).value, 0)
  assert.equal(p.open(bind(moved, [], 2)).evaluate(pixel).value, 7)
  first.grant.revoke()
  assert.throws(() => frame.evaluate(pixel))
  assert.throws(() => frame.snapshot())
  assert.equal(f.evaluate(pixel).value, 5)
  f.release()
  assert.throws(() => f.evaluate(pixel))
})
test('F01–03 reject stale inputs, incompatible support, loss, estimates and unit relabeling', () => {
  const program = r.compileFieldScene(spec)
  const a = bind(grid)
  assert.throws(() => r.compileFieldScene({ ...spec, basis: 'isotropic' }))
  assert.throws(() => r.compileFieldScene({ ...spec, layout: { ...layout, band: 'infrared' } }))
  assert.throws(() =>
    r.compileFieldScene({
      ...spec,
      fields: [{ ...windows, value: { ...value, quantity: 'irradiance', unit: 'W/m^2' } }],
      emission: { p0: 'windows', p1: 'windows' },
    }),
  )
  for (const supply of [
    { provides: ['radiance'], lost: ['direction'] },
    { provides: ['radiance'], bounds: { 'field.abs': { value: 1, proof: 'estimate' as const } } },
  ]) {
    assert.throws(() =>
      program.open({ ...a, providers: { ...a.providers, other: { owner: 'building', supply } } }),
    )
  }
  const parent = bind(grid)
  const child = program.open({ ...a, parents: [parent.observation] })
  parent.grant.revoke()
  assert.throws(() => child.evaluate(pixel))
  const updated = take(
    grid.edit({ scope, baseRevision: 1, at: 2, unit, pages: [{ index: [0, 0, 0], values: [0] }] }),
  )
  assert.throws(() => program.open({ ...a, parents: [bind(updated).observation] }))
})

test('F04 optical evaluation shares the Field page authority and unit boundary', () => {
  const a = bind(grid)
  const frame = r.compileFieldScene(spec).open(a)
  const transport = r.fieldTransport(frame)
  const incoming = transport.evaluate(wall)
  assert.equal(incoming.value, frame.evaluate(wall).value)
  const exit = transport.outgoing(wall, 0.5)
  assert.equal(exit.unit, unit)
  assert.equal(exit.value, incoming.value * (0.5 / Math.PI))
  assert.equal(transport.evaluate(mirror).value, 10)
  assert.throws(() =>
    transport.evaluate(mirror, { medium: { source: 'missing', owner: 'weather', distance: 5 } }),
  )
  frame.release()
  assert.throws(() => transport.outgoing(wall, 1))
  assert.throws(() => transport.evaluate(mirror))
})

test('P3 two views publish atomically through a blackout, relight, edited geometry, undo and expired work', () => {
  const stream = r.fieldStream(r.compileFieldScene(spec), 2)
  const first = bind(grid)
  stream.advance(first)
  const views: r.FieldView[] = [
    { id: 'eye', query: pixel, mode: 'direct' },
    { id: 'puddle', query: mirror, mode: 'transport', optics: {} },
  ]
  const view = () => stream.submit(views).publish().views
  assert.equal(view().eye.value, 5)
  const old = stream.submit(views)
  assert.equal(view().puddle.value, 10)
  assert.equal(stream.inspect().hits, 2)
  assert.throws(() => old.publish())
  const held = stream.submit(views)
  let moving = grid
  for (let i = 2; i <= 7; i++) {
    const x = i === 2 ? 0 : 10
    moving = take(
      moving.edit({
        scope,
        baseRevision: i - 1,
        at: i,
        unit,
        pages: [{ index: [0, 0, 0], values: [x] }],
      }),
    )
    stream.advance(bind(moving, i === 4 ? [{ minimum: [-2, -2, 1], maximum: [0, 2, 2] }] : []))
    const { eye, puddle } = view()
    assert.equal(eye.value, i === 4 ? 0 : x / 2)
    assert.equal(puddle.value, i === 4 ? 0 : x)
    assert.equal(puddle.version.at, eye.version.at)
    assert.equal(eye.version.at, i)
    assert.throws(() => held.publish())
  }
  const moved = { ...pixel, samples: [{ direction: [0, 0, -1] as const, weight: 1 }] }
  assert.equal(stream.submit([{ id: 'eye', query: moved, mode: 'direct' }]).publish().views.eye.value, 0)
  assert.equal(view().eye.value, 5)
  assert.throws(() => stream.advance(first))
  const listed = stream.submit(views)
  assert.throws(() => stream.submit([...views, views[0]]))
  assert.equal(listed.publish().views.eye.value, 5)
  assert.throws(() => listed.publish())
  const pending = stream.submit(views)
  stream.close()
  assert.throws(() => pending.publish())
  assert.equal(stream.inspect().entries, 0)
})

test('P4 planner respects signal support, bounded vs sampled answers, budgets, authority and cold restart', () => {
  const a = bind(grid)
  const f = r.compileFieldScene(spec).open(a)
  const p = r.bandExecution(f, pixel)
  const profile = 'cpu-office'
  const route = (method: r.BandMethod, cpuMs: number, setupMs = 0) => ({
    method,
    measurement: { profile, cpuMs, setupMs, gpuMs: 0 },
  })
  const budget = { deviceBytes: 0, automatic: true, bottleneck: 'cpuMs', profile } as const
  const request = {
    accuracy: { unit, max: 0 },
    budget,
    routes: [route('cache', 0.01), route('tree', 0.2), route('full', 0.4), route('reuse', 0.001)],
  }
  const first = p.run(request)
  assert.equal(first.status, 'ready')
  assert.equal(first.selected, 'tree')
  assert.equal(first.answer.value, 5)
  assert.equal(first.answer.terms, 1)
  assert.deepEqual(
    first.rejected.map((x) => x.reason),
    ['cold', 'estimate'],
  )
  const second = p.run(request)
  assert.equal(second.status, 'ready')
  assert.equal(second.selected, 'cache')
  assert.equal(second.answer.value, 5)
  assert.equal(second.answer.terms, 0)
  assert.equal(p.inspect().hits, 1)
  p.clear()
  const limited = p.run({ ...request, budget: { ...budget, hostBytes: 0 } })
  assert.equal(limited.status, 'ready')
  assert.equal(limited.selected, 'full')
  assert.equal(p.run({ ...request, budget: { ...budget, cpuMs: 0 } }).status, 'unresolved')
  assert.equal(
    p.run({
      ...request,
      routes: [{ method: 'tree', features: ['gpu'], measurement: route('tree', 1).measurement }],
    }).status,
    'unresolved',
  )
  assert.equal(p.run({ ...request, routes: [{ method: 'tree', workBytes: 1 }] }).status, 'unresolved')
  assert.equal(
    p.run({ ...request, routes: [{ method: 'group' }, { method: 'full' }] }).status,
    'unresolved',
  )
  assert.equal(
    p.run({ ...request, routes: [{ method: 'reuse' }], random: [0.1, 0.1] }).status,
    'unresolved',
  )
  const approximate = p.run({ ...request, accuracy: { unit, preview: true }, random: [0.1, 0.1] })
  assert.equal(approximate.status, 'ready')
  assert.equal(approximate.answer.bound, null)
  assert.equal(approximate.answer.history, 1)
  assert.equal(approximate.selected, 'reuse')
  assert.throws(() => p.run({ ...request, accuracy: { unit: 'W/m^2', max: 0 } }))
  const switching = {
    ...request,
    previous: 'full' as const,
    routes: [route('full', 1), route('tree', 0.1, 10)],
  }
  for (const [remaining, winner] of [
    [1, 'full'],
    [20, 'tree'],
  ] as const) {
    const choice = p.run({ ...switching, remaining })
    assert.equal(choice.status, 'ready')
    assert.equal(choice.selected, winner)
  }
  a.grant.revoke()
  assert.throws(() => p.run(request))
})

test('P4 group, binary cut and full agree at zero error, direction and occlusion are different plans', () => {
  for (const scene of [bind(grid), bind(grid, [{ minimum: [-1, -2, 1], maximum: [0, 2, 2] }])]) {
    const f = r.compileFieldScene(spec).open(scene)
    for (const query of [wall, pixel, mirror]) {
      const p = r.bandExecution(f, query)
      const baseline = f.evaluate(query)
      for (const method of ['tree', 'group', 'full', 'cache'] as const) {
        const result = p.run({
          budget: { deviceBytes: 0 },
          accuracy: { unit: baseline.unit, max: 0 },
          routes: method === 'group' ? [{ method }, { method: 'full' }] : [{ method }],
        })
        assert.equal(result.status, 'ready')
        assert.equal(result.answer.value, baseline.value)
      }
    }
  }
})

test('P4 planned multi-view submission rechecks precision, survives partial failure and expires on power change', () => {
  const stream = r.fieldStream(r.compileFieldScene(spec), 2)
  stream.advance(bind(grid))
  const view = (method: r.BandMethod, query: r.BandObservation = pixel): r.FieldView => ({
    id: 'camera',
    query,
    mode: 'planned',
    request: { budget: { deviceBytes: 0 }, accuracy: { unit, max: 0 }, routes: [{ method }] },
  })
  const puddle = { id: 'puddle', mode: 'transport', query: mirror, optics: {} } as const
  const pending = stream.submit([view('tree'), puddle])
  assert.throws(() => stream.submit([puddle, view('group', mirror)]), /Unresolved/)
  const answer = pending.publish().views
  assert.equal(answer.camera.value, 5)
  assert.equal(answer.puddle.value, 10)
  assert.throws(() => stream.submit([view('cache', mirror)]))
  const cached = stream.submit([view('cache')]).publish().views.camera
  assert('method' in cached && cached.method === 'cache')
  assert.equal(cached.value, 5)
  assert.equal(stream.inspect().hits, 1)
  const edited = take(
    grid.edit({ scope, baseRevision: 1, at: 2, unit, pages: [{ index: [0, 0, 0], values: [0] }] }),
  )
  stream.advance(bind(edited))
  assert.throws(() => stream.submit([view('cache')]))
  assert.equal(stream.submit([view('full')]).publish().views.camera.value, 0)
  stream.close()
})

test('S03 the same daylight rule in two galleries swaps a provider, refines a meter and keeps the other world lit', () => {
  const run = (space: string, offset: number) => {
    const owner = 'gallery'
    const panels = layout.panels.map((p) => ({
      ...p,
      position: [p.position[0] + offset, 0, 4] as const,
    }))
    const fixture = vf.define('luminaire', { owner, domain: { ...domain, space }, value })
    const daylight = vf.define('skylight', { owner, domain: { ...domain, space }, value })
    const total = vf.derive('total', 'add@1', [fixture, daylight])
    const program = r.compileFieldScene({
      layout: { band, panels },
      basis,
      fields: [fixture, daylight, total],
      emission: { p0: 'total', p1: 'total' },
    })
    const sensor = { ...wall, position: [offset - 1, 0, 0] as const }
    function open(at: number, input: number | number[]) {
      const grant = observation.authorize({
        scope: space,
        generation: 1,
        fields: ['luminaire', 'skylight'],
        id: 'energy',
        span: [0, 10],
      })
      const read = take(
        observation.pin(
          {
            scope: space,
            generation: 1,
            revision: at,
            source: 'live',
            at,
            committedThrough: at,
            values: { luminaire: input, skylight: 2 },
          },
          grant,
        ),
      )
      const external: vf.FieldBinding['providers'][string] = {
        owner,
        unit,
        sample: (data, [x], tick) => {
          assert.equal(tick, at)
          return (data as number[])[x < offset ? 0 : 1]
        },
      }
      const frame = program.open({
        observation: read,
        providers: { luminaire: Array.isArray(input) ? external : { owner }, skylight: { owner } },
      })
      return { frame, grant }
    }
    return { sensor, open }
  }
  const a = run('East', 0),
    b = run('West', 1250)
  const morning = a.open(1, 5),
    other = b.open(1, 5)
  const reference = morning.frame.evaluate(a.sensor).value
  assert(Math.abs(reference - other.frame.evaluate(b.sensor).value) < 1e-9)
  const changed = a.open(2, [0, 10])
  const observed = changed.frame.evaluate(a.sensor)
  const approx = changed.frame.evaluate(a.sensor, { unit: 'W/m^2', max: 10 })
  assert.equal(approx.method, 'group')
  assert(approx.value > observed.value)
  const threshold = (approx.value + observed.value) / 2
  const request = { unit: 'W/m^2', max: 10, threshold } as const
  assert.equal(
    observation.atLeast([approx.value - approx.bound, approx.value + approx.bound], threshold),
    null,
  )
  assert.deepEqual(changed.frame.atLeast(a.sensor, request), {
    value: false,
    refined: true,
    revision: 2,
  })
  assert.deepEqual(changed.frame.atLeast(a.sensor, { ...request, threshold: 0 }), {
    value: true,
    refined: false,
    revision: 2,
  })
  assert.throws(() => changed.frame.atLeast(a.sensor, { ...request, unit }))
  changed.grant.revoke()
  assert.throws(() => changed.frame.atLeast(a.sensor, request))
  assert.equal(a.open(3, 5).frame.evaluate(a.sensor).value, reference)
  assert(Math.abs(other.frame.evaluate(b.sensor).value - reference) < 1e-9)
})
