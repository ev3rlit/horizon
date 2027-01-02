import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as observation from 'everlight-engine/observation'
import * as field from 'everlight-engine/field'
import { version } from '@everlight/rendering/representation'
import { bindReceiverSource } from '../../src/lighting/receivers'
import type { RenderWorld } from '../../src/scene/types'
import {
  compileTransport,
  fieldTransmission,
  indirectReceiver,
  opticalPath,
} from '../../src/radiance/transport'
import { compileFieldScene, fieldTransport, type BandLayout } from '@everlight/rendering/radiance'
const band = '500-600nm'
const source = {
  id: 'window',
  group: 'office',
  position: [0.5, 0.5, 2],
  direction: [0, 0, -1],
  right: [1, 0, 0],
  width: 2,
  height: 2,
} as const
const layout = { band, panels: [source] }
const power = { band, unit: 'W/(m^2*sr)' as const, values: { window: 10 } }
const wall = { kind: 'wall', position: [0.5, 0.5, 0], normal: [0, 0, 1] } as const
const mirror = { ...wall, kind: 'mirror', eye: source.position } as const
const pixel = {
  kind: 'pixel' as const,
  position: wall.position,
  samples: [{ direction: wall.normal, weight: 1 }],
}
const medium = { source: 'mist', owner: 'weather', distance: 4, steps: 2 }
const near = (a: number, b: number) => assert(Math.abs(a - b) < 1e-9, `${a} != ${b}`)
const world: RenderWorld = {
  id: 'room',
  revision: 7,
  environment: {},
  textures: [],
  lights: [],
  meshes: [
    {
      id: 'wall',
      positions: new Float32Array([0, 0, 0, 5, 0, 0, 0, 5, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    },
  ],
  instances: [{ id: 'front', mesh: 'wall', surface: 'lime', position: [0, 0, 0] }],
  surfaces: [{ id: 'lime', program: 'stone' }],
}
function pin(at = 1, mist: unknown = Math.LN2 / 2) {
  const values = {
    lamp: 10,
    window: 0,
    geometry: { world: world.id, revision: world.revision },
    samples: { count: 1 },
    mist,
  }
  const grant = observation.authorize({
    id: 'pin',
    scope: world.id,
    generation: 2,
    span: [0, 240],
    fields: Object.keys(values),
  })
  const read = observation.pin(
    {
      scope: world.id,
      generation: 2,
      revision: world.revision,
      source: 'live',
      at,
      committedThrough: at,
      values,
    },
    grant,
  )
  assert(read.ok)
  assert(bindReceiverSource(read.value, world))
  return { read: read.value, grant }
}
test('F04 field transmittance, isotropic source, segment composition, pin lifetime and units', () => {
  const { read, grant } = pin()
  const state = compileTransport(layout).emit(power, read)
  const half = state.evaluate(pixel, { medium })
  near(half.direct, 5)
  near(half.value, 5)
  near(state.evaluate(mirror, { medium }).value, 5)
  near(state.evaluate(pixel, { medium: { ...medium, distance: 1 } }).value, 10 / Math.SQRT2)
  const scatter = state.evaluate(pixel, { medium: { ...medium, albedo: 0.5, incident: 4 } })
  near(scatter.scattered, 1)
  near(scatter.value, 6)
  near(state.outgoing(wall, 0.4).value, (state.evaluate(wall).value * 0.4) / Math.PI)
  const a = fieldTransmission(read, band, medium, wall.position, [0, 0, 1])
  const b = fieldTransmission(read, band, medium, [0.5, 0.5, 1], [0, 0, 1])
  near(a * b, 0.5)
  assert.throws(() => state.evaluate(pixel, { medium: { ...medium, source: 'missing' } }))
  assert.throws(() => state.evaluate(wall, { medium: { ...medium, albedo: 2 } }))
  grant.revoke()
  assert.throws(() => state.evaluate(wall))
  assert.throws(() => fieldTransmission(read, band, medium, wall.position, [0, 0, 1]))
})
test('F04 heterogeneous extinction samples the actual pinned Field volume along the visible path', () => {
  const grid = field.field.scalar({
    space: 'room',
    origin: [0, 0, 0],
    step: [1, 1, 2],
    size: [2, 2, 2],
    unit: '1/m',
    values: [0, 0, 0, 0, Math.LN2, Math.LN2, Math.LN2, Math.LN2],
  })
  const state = compileTransport(layout).emit(power, pin(1, grid).read)
  near(state.evaluate(pixel, { medium }).value, 5)
  near(state.evaluate(pixel, { medium: { ...medium, distance: 1 } }).value, 10 * Math.exp(-Math.LN2 / 4))
  assert.throws(() =>
    compileTransport(layout)
      .emit(power, pin(1, { ...grid, unit: 'K' }).read)
      .evaluate(pixel, { medium }),
  )
})
test('F04 a clear sheet partitions an optical path without double attenuation, including shadowed single scatter', () => {
  const sheet = { ...source, id: 'glass', position: [0.5, 0.5, 1] as const }
  const state = compileTransport({ band, panels: [source, sheet] }).emit(
    { ...power, values: { ...power.values, glass: 0 } },
    pin().read,
  )
  const fog = { ...medium, albedo: 0.5, incident: 4 }
  near(state.evaluate(pixel, { medium: fog }).value, 2 * (1 - Math.SQRT1_2))
  near(state.evaluate(pixel, { medium: fog, transmission: { glass: 1 } }).value, 6)
  near(state.evaluate(pixel, { medium, transmission: { glass: 0.25 } }).value, 1.25)
  assert.throws(() => state.evaluate(pixel, { transmission: { glass: 1.1 } }))
})
test('T08 explicit ordered transfer rejects overlap and preserves the near-to-far ordering', () => {
  const a = { transmission: 0.5, incident: 4, albedo: 1 },
    b = { transmission: 0.25, incident: 4 / 0.75, albedo: 1 }
  function layers(x: typeof a, y: typeof a) {
    return opticalPath([
      { ...x, from: 0, to: 1 },
      { ...y, from: 1, to: 2 },
    ])
  }
  assert.deepEqual(layers(a, b), { light: 4, transmission: 0.125 })
  assert.deepEqual(layers(b, a), { light: 4.5, transmission: 0.125 })
  assert.throws(() =>
    opticalPath([
      { ...a, from: 0, to: 1 },
      { ...b, from: 0.1, to: 2 },
    ]),
  )
})
test('T07 12 seconds of power, a moving screen and a moving eye leave no stale reflection', () => {
  const covered: number[] = [],
    rough: number[] = []
  for (let tick = 0; tick < 120; tick++) {
    const x = (tick - 60) * 0.1
    const blockers: BandLayout['blockers'] = [
      { minimum: [x - 0.49, -1, 0.99], maximum: [x + 0.49, 2, 1.01] },
    ]
    const state = compileTransport({ ...layout, blockers }).emit(
      { ...power, values: { window: tick < 30 ? 0 : 10 } },
      pin(tick).read,
    )
    const query = { ...mirror, eye: [tick < 80 ? 0.5 : 0.5 + (tick - 80) / 200, 0.5, 2] as const }
    const result = state.evaluate(query)
    const foggy = state.evaluate(query, { roughness: 1, samples: 64 })
    assert.equal(result.version.at, tick)
    if (tick >= 30 && result.value === 0) covered.push(tick)
    if (tick === 40 || tick === 65) rough.push(foggy.value)
    if (tick < 30) near(foggy.value, 0)
    if (tick > 80) near(result.value, 10)
  }
  assert.deepEqual(covered, [61, 62, 63, 64, 65, 66, 67, 68, 69])
  assert(rough[0] > 0 && rough[0] < 10)
  assert(rough[1] < rough[0])
})
test('G03 a finite bounce panel redirects only the reflected share', () => {
  const lamp = { ...source, id: 'lamp', position: [2, 0.5, 0] as const, direction: [0, 0, 1] as const }
  const emission = { ...power, values: { window: 0, lamp: 10 } }
  const frame = compileTransport({ band, panels: [source, lamp] }).emit(emission, pin().read)
  const unlit = frame.evaluate(pixel)
  const bounce = frame.evaluate(pixel, { bounce: { window: 0.5 } })
  assert.equal(unlit.value, 0)
  assert.equal(bounce.direct, 0)
  assert(bounce.indirect > 0)
  near(
    bounce.value,
    frame.outgoing({ ...wall, position: source.position, normal: source.direction }, 0.5).value,
  )
  assert.throws(() => frame.evaluate(pixel, { bounce: { window: 0.5 }, transmission: { window: 0.5 } }))
})
test('F04 G01 G03 versioned GI v1 shares isolate direct, missing, black, mixed, expired and stale sources', () => {
  const { read, grant } = pin()
  const state = compileTransport(layout).emit(power, read)
  const hit = {
    position: wall.position,
    normal: wall.normal,
    instance: 0,
    face: 0,
    area: 42,
    tile: 1,
    group: 0,
  }
  const table = indirectReceiver(read, world, hit, 1, 1)
  assert.equal(table.addresses.length, 4)
  const metadata = {
    version: version(read),
    band,
    path: 'indirect.diffuse' as const,
    unit: 'W/m^2' as const,
  }
  const values = (a: number[]) => Object.fromEntries(a.map((n, i) => [table.addresses[i].key, n]))
  const capture = (a: number[]) => table.publish({ ...metadata, cells: values(a), sky: 2 })
  const base = state.evaluate(wall)
  for (const [a, support, value] of [
    [[], 0, 2],
    [[4, 8], 0.5, 4],
    [[4, 8, 12], 0.75, 6.5],
    [[0, 0, 0, 0], 1, 0],
  ] as const) {
    const result = state.evaluate(wall, { gi: capture([...a]) })
    assert.equal(result.support, support)
    near(result.direct, base.direct)
    near(result.indirect, value)
  }
  const gi = table.publish({
    ...metadata,
    cells: values([4, 8, 12]),
    sky: 2,
    screen: { weight: 0.25, value: 20 },
  })
  near(state.evaluate(wall, { gi }).indirect, 9.875)
  near(state.evaluate(wall).value, base.value)
  assert.equal(capture([]).local, null)
  assert.equal(capture([0, 0, 0, 0]).local, 0)
  assert.throws(() => state.evaluate(mirror, { gi }))
  assert.throws(() => state.evaluate(wall, { gi, bounce: { window: 0.1 } }))
  assert.throws(() => state.evaluate({ ...wall, normal: [0, 0, -1] }, { gi }))
  assert.throws(() =>
    state.evaluate(wall, { gi: table.publish({ ...metadata, band: 'foreign', cells: {} }) }),
  )
  assert.throws(() => indirectReceiver(read, world, { ...hit, face: 5 }, 1))
  assert.throws(() => table.publish({ ...metadata, cells: { foreign: 2 } }))
  assert.throws(() => table.publish({ ...metadata, unit: 'lx' as 'W/m^2', cells: {} }))
  assert.throws(() => table.publish({ ...metadata, path: 'direct' as 'indirect.diffuse', cells: {} }))
  assert.throws(() => table.publish({ ...metadata, version: { ...metadata.version, at: 5 }, cells: {} }))
  assert.throws(() => compileTransport(layout).emit(power, pin(2).read).evaluate(wall, { gi }))
  grant.revoke()
  assert.throws(() => capture([4, 8]))
})
test('G03 capture from a Field frame publishes reflected energy at real GI addresses only', () => {
  const { read, grant } = pin()
  const lamp = { ...source, id: 'lamp', position: [2, 0.5, 0] as const, direction: [0, 0, 1] as const }
  const domain = { space: 'room', clock: 'game', axes: 'xyz', boundary: 'reject', unit: 'm' } as const
  const basis = 'rect.v1'
  const value = {
    quantity: 'radiance',
    shape: 'scalar',
    support: 'point',
    unit: power.unit,
    basis,
    band,
  } as const
  const owner = 'lighting'
  const program = compileFieldScene({
    layout: { band, panels: [source, lamp] },
    basis,
    fields: ['window', 'lamp'].map((id) => field.define(id, { owner, domain, value })),
    emission: { window: 'window', lamp: 'lamp' },
  })
  const frame = program.open({ observation: read, providers: { window: { owner }, lamp: { owner } } })
  const solver = fieldTransport(frame)
  const hit = {
    position: wall.position,
    normal: wall.normal,
    instance: 0,
    face: 0,
    area: 42,
    tile: 1,
    group: 0,
  }
  const gi = solver.capture(world, hit, 1, { window: 0.5 }, 1)
  assert.equal(gi.support, 1)
  assert(gi.value > 0)
  near(solver.capture(world, hit, 1, { window: 0.25 }, 1).value, gi.value / 2)
  near(solver.capture(world, hit, 1, { window: 0 }, 1).value, 0)
  const result = solver.evaluate(wall, { gi })
  near(result.direct, solver.evaluate(wall).value)
  near(result.indirect, gi.value)
  near(result.value, result.direct + gi.value)
  assert.throws(() => solver.evaluate(wall, { gi, bounce: { window: 0.5 } }))
  const replacement = program.open({
    observation: read,
    providers: { window: { owner }, lamp: { owner } },
  })
  frame.release()
  assert.throws(() => fieldTransport(replacement).evaluate(wall, { gi }))
  grant.revoke()
  assert.throws(() => solver.capture(world, hit, 1, { window: 0.5 }, 1))
  assert.throws(() => solver.evaluate(wall, { gi }))
})
