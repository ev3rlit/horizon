import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as operation from 'everlight-engine/operation'
import * as animation from 'everlight-engine/animation'
import { geometry } from 'everlight-engine/geometry'
import { rows } from 'everlight-engine/composition'
import type { Field, SurfaceRef } from '@everlight/deformation'
import { morph, deform } from '@everlight/deformation'
import { span } from '../examples/procedural-morphing/span.ts'

const hose = JSON.parse(readFileSync('docs/features/procedural-morphing/span.source.json', 'utf8'))
const section = {
  id: 'span',
  sites: { input: 'section' },
  params: { travel: { input: 'travel' }, width: { input: 'width' } },
  directions: { kind: 'surface' },
} as const
const tube = { input: 'surface' }
test('PM03 | the public fragment is the saved recipe, independent of application style', () => {
  const direct = morph.offset(section, span, tube)
  const pipe = operation.pipe(tube, operation.partial(morph.offset, section, span))
  const curry = operation.curry(morph.offset)(section)(span)(tube)
  for (const result of [direct, pipe, curry]) {
    assert.deepEqual(animation.animationRecipe({ result }), {
      program: hose.program,
      outputs: hose.outputs,
    })
  }
  const again = morph.offset({ ...section, id: 'next' }, span, direct)
  const recipe = animation.animationRecipe({ result: again, previous: direct })
  assert.equal(recipe.program.compose.length, 2)
  assert.deepEqual(recipe.program.compose[1].options.surface, direct.ref)
  assert.throws(() => animation.animationRecipe({ direct, pipe }))
})
test('PM04/05 | explicit capture preserves representable bind channels only', () => {
  const g = geometry.create({
    key: 'plane',
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ],
    corners: [0, 1, 2],
  })
  const taller = deform.stretch(1, 2, g)
  const captured = morph.capture('tall', g, taller)
  assert.ok(captured.ok)
  assert.deepEqual(deform.morph([captured.value], [1], g).positions, taller.positions)
  assert.equal(morph.capture('bad', g, { ...g, winding: [-1] }).ok, false)
  assert.equal(morph.capture('world', g, { ...g, stage: 'world' }).ok, false)
})
test('PM04 | ambiguous stations and zero axes refuse to bind', () => {
  const g = geometry.create({
    key: 'axis',
    positions: [
      [0, 0, 0],
      [0, 1, 0],
    ],
  })
  const fields = [
    { carry: 0, wall: 0 },
    { carry: 1, wall: 0 },
  ]
  const stations = {
    kind: 'stations',
    centers: [
      [0, 0, 0],
      [0, 1, 0],
    ],
  } as const
  const layout = {
    address: {
      kind: stations.kind,
      centers: stations.centers.map((p) => [...p] as [number, number, number]),
      radius: 0.1,
    },
    fields,
  }
  const bound = morph.sites(g, layout)
  assert.ok(bound.ok)
  assert.deepEqual(
    bound.value.rows.map((r) => r.station),
    [0, 1],
  )
  assert.equal(morph.sites(g, { ...layout, address: { ...layout.address, radius: 1.1 } }).ok, false)
  assert.equal(morph.sites(g, { address: { kind: 'axis', start: [0, 0, 0], end: [0, 0, 0] } }).ok, false)
})

import { hose as fixture, hosePreset, hoseSource, unwrap } from '../examples/procedural-morphing/hose.ts'
import { sleeve } from '../examples/procedural-morphing/sleeve.ts'
import type { Geometry } from 'everlight-engine/geometry'

test('PM12 | the catalog hose preset replays the recorded pose from the original tube', () => {
  const model = fixture()
  try {
    const held = model.frame(0.4, 0.9)
    assert.deepEqual(hosePreset(0).positions, model.surface.positions)
    assert.deepEqual(hosePreset(1).positions, held.positions)
    const half = hosePreset(0.5)
    const outlet = model.surface.positions.length - 1
    assert.ok(Math.abs(half.positions[outlet][0] - model.surface.positions[outlet][0] - 0.2) < 1e-9)
  } finally {
    model.session.dispose()
  }
})

test('PM12 | declared and packed sleeves share topology and bend only between the two rims', () => {
  const { joint, straight, bent, indices, contributors } = sleeve(0.15)
  assert.equal(joint.positions.length, 40)
  assert.equal(joint.faceKeys.length, 64)
  assert.deepEqual(joint.corners, [...indices])
  assert.deepEqual(joint.positions.flat(), [...straight.positions])
  for (const [i, [x, y, z]] of joint.positions.entries()) {
    const dx = [0, 0.084375, 0.15, 0.084375, 0][Math.floor(i / 8)]
    assert.ok(Math.abs(bent.positions[3 * i] - x - dx) < 1e-6)
    assert.equal(bent.positions[3 * i + 1], y)
    assert.equal(bent.positions[3 * i + 2], z)
  }
  assert.deepEqual(
    contributors(16).map((c) => c.weight),
    [0.5, 0.5],
  )
})

test('PM06 | verify every station in two orientations, 432 keyed points', () => {
  assert.deepEqual(hoseSource(), hose)
  const translation = [0, 0, 2 / 27, 7 / 27, 0.5, 20 / 27, 25 / 27, 1, 1]
  const squeeze = [0, 0, 7 / 27, 20 / 27, 1, 20 / 27, 7 / 27, 0, 0]
  let checked = 0
  for (const axis of [0, 2] as const)
    for (const n of [8, 16]) {
      const demo = fixture(axis, n)
      const result = demo.frame()
      for (const [i, p] of demo.surface.positions.entries()) {
        const k = demo.centers.findIndex((c) => Math.hypot(...c.map((x, j) => x - p[j])) < 0.06)
        assert.notEqual(k, -1)
        for (const [j, x] of p.entries()) {
          const center = demo.centers[k][j]
          const want =
            center + (axis === j ? 0.4 : 0) * translation[k] + (x - center) * (1 - 0.1 * squeeze[k])
          assert.ok(Math.abs(result.positions[i][j] - want) < 1e-9)
        }
        checked++
      }
      demo.session.dispose()
    }
  assert.equal(checked, 432)
})
const plane = geometry.create({
  key: 'plane',
  positions: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  corners: [0, 1, 2],
  normals: [
    [0, 0, 1],
    [0, 0, 1],
    [0, 0, 1],
  ],
  tangents: [
    [1, 0, 0, 1],
    [1, 0, 0, 1],
    [1, 0, 0, 1],
  ],
  uv: [
    [0, 0],
    [1, 0],
    [0, 1],
  ],
})
const axisSites = unwrap(
  morph.sites(plane, { address: { kind: 'axis', start: [0, 0, 0], end: [0, 1, 0] } }),
)
const sample = { surface: plane, section: axisSites, travel: [0, 0.2, 0], width: 0.76 }
test('PM10 | identical evaluations, failed edits, independent sessions and lifetime', () => {
  const plan = unwrap(morph.compile(JSON.parse(JSON.stringify(hose))))
  const a = unwrap(plan.open()),
    b = unwrap(plan.open())
  const first = unwrap(a.evaluate(sample))
  const other = unwrap(b.evaluate({ ...sample, width: 0.5 }))
  assert.notDeepEqual(first.values, other.values)
  let changes = 0
  a.subscribe(() => changes++)
  assert.equal(a.evaluate({ ...sample, width: 0 }).ok, false)
  assert.equal(a.read(), first)
  assert.equal(unwrap(a.evaluate(sample)), first)
  unwrap(a.evaluate({ ...sample, width: 1 }))
  assert.deepEqual(unwrap(a.evaluate(sample)), first)
  assert.equal(changes, 2)
  assert.equal(b.read(), other)
  const x = a.sample(sample),
    y = a.sample(sample)
  assert.equal(a.evaluate({ ...y, surface: x.surface }).ok, false)
  assert.equal(b.evaluate(y).ok, false)
  assert.ok(a.evaluate(y).ok)
  assert.equal(a.evaluate({ ...sample, surface: other.values.result }).ok, false)
  a.dispose()
  a.dispose()
  assert.throws(() => a.read())
  assert.equal(a.evaluate(sample).ok, false)
  assert.equal(unwrap(b.evaluate(sample, ['result', 'result'])).executed.length, 1)
  b.dispose()
})
test('PM03/04 | invalid unrequested sockets, duplicate ID, version, missing column and wrong clock', () => {
  for (const mutate of [
    (d: typeof hose) => (d.inputs.width.clock = 'other'),
    (d: typeof hose) => (d.inputs.width.unit = 'normalized'),
    (d: typeof hose) => (d.program.compose[0].use = 'morph.offset@9'),
    (d: typeof hose) => d.program.compose.push(d.program.compose[0]),
    (d: typeof hose) =>
      (d.program.compose[0].options.field.value.by.args[0].args[1].args[1] = 'missing'),
  ]) {
    const doc = structuredClone(hose)
    mutate(doc)
    const result = morph.compile(doc)
    assert.ok(!result.ok)
    assert.ok(result.error.path.length > 0)
  }
  const session = unwrap(unwrap(morph.compile(hose)).open())
  assert.equal(
    session.evaluate({ ...sample, section: { ...axisSites, rows: [...axisSites.rows].reverse() } }).ok,
    false,
  )
  assert.equal(session.evaluate({ ...sample, surface: { ...plane, corners: [1, 2, 0] } }).ok, false)
})
test('PM05 | directional derivative preserves mirrored tangent and winding, singular update retained', () => {
  const expr = morph.offset(
    { ...section, directions: { kind: 'difference', step: 1e-5 } },
    (p, u) =>
      operation.vector.vec3(
        operation.math.multiply(operation.vector.x(p.position), operation.math.subtract(u.width, 2)),
        operation.math.multiply(operation.vector.y(p.position), 2),
        0,
      ),
    tube,
  )
  const graph = { ...hose, ...animation.animationRecipe({ result: expr }) }
  const a = unwrap(unwrap(morph.compile(graph)).open())
  const before = unwrap(a.evaluate({ ...sample, width: 0.5 }))
  const mirrored = before.values.result as Geometry
  assert.deepEqual(mirrored.winding, [-1])
  assert.equal(mirrored.tangents?.[1][3], -1)
  assert.deepEqual(mirrored.bounds, { min: [-0.5, 0, 0], max: [0, 3, 0] })
  assert.equal(a.evaluate({ ...sample, width: 1 }).ok, false)
  assert.equal(a.read(), before)
  assert.equal(morph.capture('flip', plane, mirrored).ok, false)
})
test('PM08 | nested bridge reads both rims and publishes a distinct topology', () => {
  const input = { source: 'low', contract: 'surface.bind@1', clock: 'pose' }
  const declaration = (id: string, y: number) => {
    const positions = Array.from({ length: 8 }, (_, j) => [
      Math.cos((j * Math.PI) / 4),
      y,
      Math.sin((j * Math.PI) / 4),
    ])
    const corners = Array.from({ length: 6 }, (_, j) => [0, j + 1, j + 2]).flat()
    return geometry.create({
      key: id,
      positions,
      corners,
      normals: corners.map((i) => [positions[i][0], 0, positions[i][2]]),
    })
  }
  const a = declaration('bottom', 0),
    b = declaration('top', 1)
  const loop = { points: [...a.pointKeys], cutFaces: [...a.faceKeys] }
  const args = {
    id: 'join',
    lowerLoop: loop,
    upperLoop: loop,
    inset: [],
    steps: 3,
    handles: [0.33, 0.33] as [number, number],
    flip: false,
  }
  const join = morph.bridge(args, { input: 'low' }, { input: 'high' })
  const plan = unwrap(
    morph.compile({
      ...hose,
      inputs: { low: input, high: { ...input, source: 'high' } },
      ...animation.animationRecipe({ joint: join }),
    }),
  )
  const view = unwrap(plan.open())
  const frame = unwrap(view.evaluate({ low: a, high: b }))
  const g = frame.values.joint as Geometry
  assert.equal(g.positions.length, 32)
  assert.equal(g.faceKeys.length, 48)
  assert.equal(g.bounds.max[1], 1)
  assert.equal(plan.nodes[0].children?.length, 1)
  assert.equal(view.evaluate({ low: a, high: a }).ok, false)
  assert.equal(view.read(), frame)
})

test('packed point mappings keep the source and refuse singular or reflected fixed winding', async () => {
  const { deform } = await import('@everlight/deformation')
  const source = {
    positions: Float32Array.of(1, 2, 3),
    normals: Float32Array.of(0, 1, 0),
    tangents: Float32Array.of(1, 0, 0, -1),
  }
  const before = structuredClone(source)
  const result = deform.mapVertices(source, (x, y, z) => [x, y + 2 * x, z])
  assert.deepEqual([...result.positions], [1, 4, 3])
  assert.ok(Math.abs(result.normals[0] + 2 / Math.sqrt(5)) < 1e-6)
  assert.equal(result.tangents[3], -1)
  for (const ratio of [-1, 0, Infinity])
    assert.throws(() => deform.mapVertices(source, (x, y, z) => [x * ratio, y, z]))
  assert.deepEqual(source, before)
})

const triangle = geometry.create({
  key: 'sail',
  positions: [
    [0, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
  ],
  corners: [0, 1, 2],
})
const anchors = unwrap(
  morph.sites(triangle, { address: { kind: 'axis', start: [0, 0, 0], end: [0, 1, 0] } }),
)
const stage = (id: string, field: Field) => (source: SurfaceRef) =>
  morph.offset({ ...section, id, directions: { kind: 'difference', step: 1e-5 } }, field, source)
function runStages(...steps: ReturnType<typeof stage>[]) {
  const result = steps.reduce<SurfaceRef>((s, f) => f(s), tube)
  assert.ok('ref' in result)
  const recipe = animation.animationRecipe({ result })
  const session = unwrap(unwrap(morph.compile({ ...hose, ...recipe })).open())
  try {
    const shot = unwrap(
      session.evaluate({ ...sample, surface: triangle, section: anchors }, ['result', 'result']),
    )
    assert.equal(shot.executed.length, recipe.program.compose.length)
    return (shot.values.result as Geometry).positions[1]
  } finally {
    session.dispose()
  }
}
test('PM01 | grouped pipelines preserve order, summing two offsets differs from applying both', () => {
  const { vector: v, math: m } = operation
  const lift = stage('lift', (p) => v.vec3(0, m.multiply(0.5, v.y(p.position)), 0))
  const lean = stage('lean', (p) => v.vec3(m.multiply(-0.1, v.y(p.position)), 0, 0))
  const group = (s: SurfaceRef) => operation.pipe(s, lift, lean)
  assert.deepEqual(runStages(group), runStages(lift, lean))
  assert.deepEqual(runStages(lift, lean), [0.85, 1.5, 0])
  assert.deepEqual(runStages(lean, lift), [0.9, 1.5, 0])
  const x =
    (k: number): Field =>
    (p) =>
      v.vec3(m.multiply(k, v.x(p.position)), 0, 0)
  const combine =
    (a: Field, b: Field): Field =>
    (p, u) =>
      v.add(a(p, u), b(p, u))
  assert.equal(runStages(stage('total', combine(x(1), x(2))))[0], 4)
  assert.equal(runStages(stage('double', x(1)), stage('triple', x(2)))[0], 6)
})
test('PM02 | local mask and strength apply to displacement, a half angle preserves the radius', () => {
  const { vector: v, math: m } = operation
  const mask = stage('mask', () => v.scale(v.vec3(-0.15, 0.5, 0), m.multiply(0.5, 0.5)))
  assert.deepEqual(runStages(mask), [0.9625, 1.125, 0])
  const turn = (radians: number) =>
    stage('twist', (p) =>
      v.subtract(
        v.vec3(
          m.subtract(
            m.multiply(v.x(p.position), m.cos(radians)),
            m.multiply(v.z(p.position), m.sin(radians)),
          ),
          v.y(p.position),
          m.add(
            m.multiply(v.x(p.position), m.sin(radians)),
            m.multiply(v.z(p.position), m.cos(radians)),
          ),
        ),
        p.position,
      ),
    )
  const mid = runStages(turn(Math.PI / 2)),
    end = runStages(turn(Math.PI))
  assert.ok(Math.abs(Math.hypot(mid[0], mid[2]) - 1) < 1e-12)
  assert.ok(Math.hypot((1 + end[0]) / 2, end[2] / 2) < 1e-12)
})
test('PM03 | a custom point query round-trips by name and requires an explicit provider', () => {
  const ports = { soften: rows.port('query', {}, 1, () => (x: unknown) => Number(x) * 0.5) }
  const offset = morph.offset(
    { ...section, ports },
    (p) => operation.vector.vec3(rows.op<number>('soften', operation.vector.x(p.position)), 0, 0),
    tube,
  )
  const source = JSON.parse(
    JSON.stringify({ ...hoseSource(), ...animation.animationRecipe({ result: offset }) }),
  )
  assert.equal(morph.compile(source).ok, false)
  const inputs = {
    surface: {
      declaration: source.inputs.surface,
      port: { kind: 'geometry', contract: 'surface.bind@1', clock: 'pose' },
    },
    section: {
      declaration: source.inputs.section,
      port: { kind: 'sites', contract: 'section@1', clock: 'pose' },
    },
    travel: {
      declaration: source.inputs.travel,
      port: { kind: 'vector', contract: 'displacement@1', clock: 'pose' },
    },
    width: { declaration: source.inputs.width, port: { kind: 'scalar', unit: 'ratio', clock: 'pose' } },
  }
  const provider = { library: source.library, operations: {}, inputs, ports }
  const session = unwrap(unwrap(morph.compile(source, provider)).open())
  const frame = unwrap(session.evaluate(sample))
  assert.equal((frame.values.result as Geometry).positions[1][0], 1.5)
  session.dispose()
})

test('PM12 | bridge provenance separates endpoint and signed tangent contributions from rim copies', () => {
  const { contributors } = deform.bindBridge(4, 3, 2, [0.4, 0.2])
  assert.deepEqual(contributors(1), [{ side: 'lower', index: 1, weight: 1, handle: 0 }])
  const middle = contributors(5)
  assert.deepEqual(
    middle.map((c) => [c.side, c.index, c.weight]),
    [
      ['lower', 1, 0.5],
      ['upper', 1, 0.5],
    ],
  )
  assert.ok(Math.abs(middle[0].handle - 0.15) < 1e-12)
  assert.ok(Math.abs(middle[1].handle + 0.075) < 1e-12)
  assert.equal(contributors(10)[0].side, 'upper')
  assert.deepEqual(contributors(13), [{ side: 'rim', index: 1, weight: 1, handle: 0 }])
  for (const i of [-1, 1.3, 15]) assert.throws(() => contributors(i))
})

test('PM04 | a role and mask follow original point keys while the current axis moves', () => {
  const [a, b, c] = plane.pointKeys
  const groups = [
    {
      part: 'hull',
      site: 'port',
      role: 'rim',
      points: [a, b],
      faces: [plane.faceKeys[0]],
      corners: [plane.cornerKeys[0]],
    },
    { part: 'hull', site: 'port', role: 'paint', points: [b, c] },
  ]
  const model = { surface: plane, groups }
  const address = {
    kind: 'axis' as const,
    start: [0, 0, 0] as [number, number, number],
    end: [0, 1, 0] as [number, number, number],
  }
  const select = { part: 'hull', role: 'rim', site: 'port', mask: { [b]: 0.5, [c]: 1 } }
  const section = unwrap(morph.sites(model, { address, select }))
  assert.deepEqual(
    section.rows.map((r) => r.weight),
    [0, 0.5, 0],
  )
  assert.deepEqual(section.rows[1].memberships, [0, 1])
  const session = unwrap(unwrap(morph.compile(hose)).open())
  const pose = (s: unknown) => session.evaluate({ ...sample, section: s, width: 0.5 })
  const bind = unwrap(pose(section)).values.result as Geometry
  assert.deepEqual(bind.positions[1], [0.75, 0, 0])
  const current = [
    [0.5, 0, 0],
    [0.5, 1, 0],
  ]
  const moved = unwrap(pose({ ...section, current }))
  assert.deepEqual((moved.values.result as Geometry).positions, [
    [0, 0, 0],
    [0.875, 0, 0],
    [0, 1, 0],
  ])
  const stale = structuredClone(section)
  stale.rows[1].weight = 1
  assert.equal(pose(stale).ok, false)
  assert.equal(pose({ ...section, current: [] }).ok, false)
  assert.equal(session.read(), moved)
  assert.equal(morph.sites(model, { address, select: { role: 'missing' } }).ok, false)
  assert.equal(
    morph.sites({ surface: plane, groups: [{ ...groups[0], corners: ['orphan'] }] }, { address }).ok,
    false,
  )
  session.dispose()
})
