// Design fixture only. The feature names and edit records below are proposals.
// No geometry edit kernel, model source loader or renderer is installed here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Vector3 } from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { z } from 'zod'
import { declarationSource, declarationWriter } from '../../../packages/engine/src/authoring.ts'
import {
  checkConnection,
  frequency,
  library,
  rows,
} from '../../../packages/engine/src/composition/index.ts'
import { id } from '../../../packages/engine/src/identifier.ts'
import { EngineFault } from '../../../packages/engine/src/result.ts'
import {
  box,
  compileModel,
  defineFeature,
  instancesFrom,
  model,
} from '../../../packages/engine/src/modeling/index.ts'
import {
  collection,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
} from '../../../packages/engine/src/operation/index.ts'
import { cadence } from '../../../packages/engine/src/signals/index.ts'
import { convert, measureResult, quantity, range } from '../../../packages/engine/src/units/index.ts'
import { problem, value } from '../../../tests/support/operation.ts'

// The installed library handles the calls. The fixture supplies their input schemas.
// Each factory emits plain data only. The assertions below check this one assembly.
const positive = z.number().positive()
const xyz = z.tuple([z.number(), z.number(), z.number()])
const source = z.strictObject({
  kind: z.literal('modeling.source'),
  version: z.literal(1),
  id,
  library: z.literal('workshop@1'),
  unit: z.literal('m'),
  angle: z.literal('rad'),
  seed: z.int(),
  program: z.strictObject({
    version: z.literal(1),
    compose: z.array(z.strictObject({ use: z.string(), options: z.record(z.string(), z.json()) })),
  }),
  outputs: z.array(id),
})
const record = <const K extends string, S extends z.ZodRawShape>(kind: K, shape: S) =>
  defineFeature(z.strictObject(shape), (options) => ({ kind, ...options }))
const ref = z.strictObject({ from: id, output: id })
const registry = library({
  'shape.box@1': record('box', { id, width: positive, height: positive, depth: positive }),
  'part.place@1': record('place', { id, input: id, position: xyz }),
  'edge.bevel@1': record('bevel', {
    id,
    input: id,
    edges: z.literal('all'),
    distance: positive,
    segments: z.literal(1),
    junction: z.literal('triangle'),
  }),
  'faces.facing@1': record('facing', {
    id,
    input: id,
    space: z.literal('local'),
    axis: xyz,
    minDot: z.number().min(-1).max(1),
    expect: z.literal('one'),
    pin: z.tuple([id, z.literal('face'), z.string()]),
  }),
  'face.inset@1': record('inset', { id, input: id, faces: ref, distance: positive }),
  'face.extrude@1': record('extrude', { id, input: id, faces: ref, distance: positive }),
  'part.attribute@1': record('attribute', { id, input: id, name: id, value: z.string() }),
})
const text = readFileSync(new URL('armor.source.json', import.meta.url), 'utf8')
const example = source.parse(value(declarationSource(text, 'json').read()))
function inspect(raw: unknown) {
  const { program, outputs } = source.parse(raw)
  const calls = new Map<string, number>()
  const origins: number[] = []
  const items = registry.expand(program, (call, part) => {
    origins[part] = call
  })
  items.forEach((item, part) => {
    assert.ok(!calls.has(item.id), 'duplicate id')
    calls.set(item.id, origins[part])
  })
  function step<K extends (typeof items)[number]['kind']>(name: string, kind: K) {
    const part = items.find((p) => p.id === name)
    assert.ok(part && part.kind === kind, 'missing or mistyped step ' + name)
    return part as Extract<(typeof items)[number], { kind: K }>
  }
  const plate = step('plate', 'box')
  const port = step('port', 'place')
  const starboard = step('starboard', 'place')
  const trim = step('trim', 'bevel')
  const roof = step('roof', 'facing')
  const border = step('border', 'inset')
  const lift = step('lift', 'extrude')
  const finish = step('finish', 'attribute')
  assert.equal(items.length, 8)
  assert.deepEqual(outputs, [finish.id, starboard.id])
  assert.deepEqual([port.input, starboard.input, trim.input], [plate.id, plate.id, port.id])
  assert.deepEqual([roof.input, border.input], [trim.id, trim.id], 'selection owner')
  assert.deepEqual(border.faces, { from: roof.id, output: 'faces' })
  assert.equal(lift.input, border.id)
  assert.deepEqual(lift.faces, { from: border.id, output: 'inner' }, 'extrude only the inset face')
  assert.deepEqual([finish.input, finish.name, finish.value], [lift.id, 'role', 'mechanical-part'])
  assert.deepEqual(roof.axis, [0, 1, 0])
  assert.equal(roof.minDot, 0.999999)
  assert.deepEqual(roof.pin, [plate.id, 'face', '+Y'])
  assert.ok(
    2 * trim.distance < plate.height &&
      2 * (trim.distance + border.distance) < Math.min(plate.width, plate.depth),
    'collapsed face',
  )
  const base = compileModel(model(box([plate.width, plate.height, plate.depth])))
  const pair = instancesFrom(base, [port, starboard])
  assert.equal(pair.shapes, base.shapes)
  assert.deepEqual(
    pair.instances.map((p) => [p.site, p.shape, p.matrix[9]]),
    [
      ['port', 0, -6],
      ['starboard', 0, 6],
    ],
  )
  const widthPath = ['program', 'compose', calls.get(plate.id)!, 'options', 'width']
  return { plate, trim, roof, border, lift, pair, widthPath, widthCall: calls.get(plate.id)! }
}

test('a complete program round-trips and a shared edit follows the call ID after reordering', () => {
  const original = inspect(example)
  assert.deepEqual(original.widthPath, ['program', 'compose', 0, 'options', 'width'])
  for (const format of ['json', 'yaml'] as const) {
    const reordered = structuredClone(example)
    reordered.program.compose.reverse()
    const before = inspect(reordered)
    assert.deepEqual(before.pair, original.pair)
    assert.deepEqual(before.widthPath, ['program', 'compose', 7, 'options', 'width'])
    const narrow = structuredClone(reordered)
    narrow.program.compose[before.widthCall].options.width = 8
    const saved = value(declarationWriter(format)(narrow))
    const doc = declarationSource(saved, format)
    const opened = source.parse(value(doc.read()))
    assert.deepEqual(opened, narrow)
    const checked = inspect(opened)
    const span = value(doc.span(checked.widthPath))
    assert.equal(saved.slice(span.start.offset, span.end.offset), '8')
    assert.deepEqual(checked.pair.shapes, [box([8, 4, 6])])
    opened.program.compose[checked.widthCall].options.width = 10
    assert.deepEqual(inspect(opened), before)
    assert.deepEqual(checked.pair.shapes, [box([8, 4, 6])])
  }
})

test('the library rejects unknown versions and fields outside options, but duplicates need a domain check', () => {
  const unknown = structuredClone(example.program)
  unknown.compose[0].use = 'shape.box@2'
  assert.equal(registry.expandResult(unknown).ok, false)
  const extra = structuredClone(example.program)
  Object.assign(extra.compose[0], { id: 'plate' })
  assert.equal(registry.expandResult(extra).ok, false)
  const dup = structuredClone(example)
  dup.program.compose[1].options.id = 'starboard'
  assert.equal(registry.expandResult(dup.program).ok, true)
  assert.throws(() => inspect(dup), /duplicate id/)
  assert.throws(
    () =>
      registry.expand(dup.program, (call) => {
        if (call === 2) throw new Error('duplicate id')
      }),
    (fault) => {
      assert.ok(fault instanceof EngineFault)
      assert.equal(fault.data.code, 'feature.expand')
      assert.deepEqual(fault.data.path, ['compose', 2, 'options'])
      return true
    },
  )
})

test('valid individual calls can have a stale selection, wrong output or impossible inset', () => {
  for (const [i, patch, reason] of [
    [5, { input: 'starboard' }, /selection owner/],
    [6, { faces: { from: 'border', output: 'rim' } }, /extrude only/],
    [5, { distance: 2.8 }, /collapsed face/],
  ] as const) {
    const changed = structuredClone(example)
    Object.assign(changed.program.compose[i].options, patch)
    assert.equal(registry.expandResult(changed.program).ok, true)
    assert.throws(() => inspect(changed), reason)
  }
})

test('selection checks identity as well as cardinality using an existing operation on supplied rows', () => {
  const { roof } = inspect(example)
  const schema = { faces: z.array(z.strictObject({ name: z.string(), ny: z.number() })) }
  const candidates = collection.filter(inputs(schema).faces, compare.atLeast(field('ny'), roof.minDot))
  const plan = value(compile(candidates, { inputs: schema }))
  const classify = (...faces: z.infer<typeof schema.faces>) => {
    const rows = value(execute(plan, { inputs: { faces } }))
    if (rows.length !== 1) return rows.length ? 'ambiguous' : 'missing'
    return rows[0].name === roof.pin[2] ? 'selected' : 'retargeted'
  }
  const top = { name: '+Y', ny: 1 },
    slope = { name: 'slope', ny: Math.SQRT1_2 },
    other = { name: 'other', ny: 1 }
  assert.equal(classify(slope, top), 'selected')
  assert.equal(classify(slope), 'missing')
  assert.equal(classify(top, other), 'ambiguous')
  assert.equal(classify(other), 'retargeted')
})

// Independent reference solid for this particular box. Its lower hull comes from
// Three.js. The two rectangular rings and cap are explicit, not engine edit calls.
test('the chamfered reference and the control are closed and match independent volumes', () => {
  const {
    plate: { width: w, height: h, depth: d },
    trim,
    border,
    lift,
  } = inspect(example)
  for (const [b, expected, triangles] of [
    [0, 266.88, 28],
    [trim.distance, 262.3626666666667, 60],
  ] as const) {
    const corners: Vector3[] = []
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1])
          for (const axis of b ? [0, 1, 2] : [0])
            corners.push(
              new Vector3(
                sx * (w / 2 - (axis === 0 ? 0 : b)),
                sy * (h / 2 - (axis === 1 ? 0 : b)),
                sz * (d / 2 - (axis === 2 ? 0 : b)),
              ),
            )
    const hull = new ConvexGeometry(corners)
    const points = hull.getAttribute('position')
    const point = (i: number) => new Vector3().fromBufferAttribute(points, i)
    const faceList: [Vector3, Vector3, Vector3][] = []
    let removed = 0
    for (let i = 0; i < points.count; i += 3) {
      const face: [Vector3, Vector3, Vector3] = [point(i), point(i + 1), point(i + 2)]
      if (face.every((p) => p.y === h / 2)) removed++
      else faceList.push(face)
    }
    hull.dispose()
    assert.equal(removed, 2)
    const ring = (margin: number, y: number) => {
      const x = Math.fround(w / 2 - margin),
        z = Math.fround(d / 2 - margin)
      return [new Vector3(-x, y, -z), new Vector3(-x, y, z), new Vector3(x, y, z), new Vector3(x, y, -z)]
    }
    const rim = ring(b, h / 2)
    const inner = ring(b + border.distance, h / 2)
    const cap = ring(b + border.distance, h / 2 + lift.distance)
    for (const [outer, inside] of [
      [rim, inner],
      [inner, cap],
    ]) {
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4
        faceList.push([outer[i], outer[j], inside[j]], [outer[i], inside[j], inside[i]])
      }
    }
    faceList.push([cap[0], cap[1], cap[2]], [cap[2], cap[3], cap[0]])
    assert.equal(faceList.length, triangles)
    assert.equal(Math.max(...faceList.flat().map((p) => p.y)), 2.5)

    // Exact coordinates identify the known corners of this fixture only.
    const edges = new Set<string>()
    let volume = 0
    for (const face of faceList) {
      const [a, b, c] = face
      volume += a.dot(new Vector3().crossVectors(b, c)) / 6
      for (let i = 0; i < 3; i++) {
        const key = [face[i], face[(i + 1) % 3]].map((p) => p.toArray().join(',')).join('|')
        assert.ok(!edges.has(key))
        edges.add(key)
      }
    }
    for (const key of edges) assert.ok(edges.has(key.split('|').reverse().join('|')))
    const x = w - 2 * b,
      y = h - 2 * b,
      z = d - 2 * b
    const body = x * y * z + 2 * b * (x * y + y * z + z * x) + 2 * b * b * (x + y + z) + (4 * b ** 3) / 3
    const raised = (x - 2 * border.distance) * (z - 2 * border.distance) * lift.distance
    assert.ok(Math.abs(body + raised - expected) < 1e-10)
    assert.ok(Math.abs(volume - expected) < 1e-4, 'measured volume ' + volume)
  }
})

test('a live size input uses existing scalar connection rules and an explicit unit conversion', () => {
  const clock = cadence('model', frequency(4))
  const send = { direction: 'output', range: range('m', 8, 10), space: 'local', clock }
  const target = { direction: 'input', range: range('m', 1, 12), space: 'local', clock }
  assert.ok(checkConnection({ source: send, target }).ok)
  for (const [patch, code] of [
    [{ range: range('cm', 800, 1000) }, 'unit.mismatch'],
    [{ range: range('m', 8, 15) }, 'signal.range'],
    [{ space: 'world' }, 'signal.space'],
    [{ clock: cadence('model', frequency(8)) }, 'signal.clock'],
  ] as const) {
    assert.equal(problem(checkConnection({ source: { ...send, ...patch }, target })).code, code)
  }
  const metres = value(measureResult(convert(quantity('cm', 1000), 'm')))
  assert.equal(metres.value, inspect(example).plate.width)
})

test('scalar set operations compose selections but cannot establish unique face IDs', () => {
  const schema = {
    faces: z.array(z.strictObject({ key: z.string(), area: z.number() })),
    allowed: z.array(z.string()),
    excluded: z.array(z.string()),
  }
  const { faces, allowed, excluded } = inputs(schema)
  const key = field<string>('key')
  const names = collection.map(faces, key)
  const plan = value(
    compile(
      fields({
        unique: compare.equals(collection.count(names), collection.count(collection.distinct(names))),
        allPositive: collection.every(faces, compare.above(field('area'), 0)),
        byKey: collection.keyBy(faces, key),
        included: collection.intersection(names, allowed),
        rawDifference: collection.difference(names, excluded),
        selected: collection.difference(collection.intersection(names, allowed), excluded),
      }),
      { inputs: schema },
    ),
  )
  const run = (faces: z.infer<typeof schema.faces>) =>
    value(execute(plan, { inputs: { faces, allowed: ['side', 'top'], excluded: ['side'] } }))
  const top = { key: 'top', area: 60 }
  const side = { key: 'side', area: 24 }
  assert.deepEqual(run([top, side]).selected, ['top'])
  const duplicate = run([top, side, { key: 'top', area: 12 }])
  assert.equal(duplicate.unique, false)
  assert.equal(duplicate.byKey.top?.area, 12)
  assert.deepEqual(duplicate.included, ['top', 'side'])
  assert.deepEqual(duplicate.rawDifference, ['top', 'top'])
  assert.equal(run([]).allPositive, true)
})

test('a single face table can update count and area together, even when count stays the same', () => {
  const schema = { faces: z.array(z.strictObject({ id: z.number(), ny: z.number(), area: z.number() })) }
  const up = collection.filter(inputs(schema).faces, compare.atLeast(field('ny'), 0.999999))
  const plan = value(
    compile(fields({ count: collection.count(up), area: collection.sum(up, field<number>('area')) }), {
      inputs: schema,
    }),
  )
  const before = [
    { id: 1, ny: 1, area: 60 },
    { id: 2, ny: 0, area: 24 },
  ]
  const table = rows.track(before)
  const live = value(plan.open({ inputs: { faces: table } }))
  try {
    assert.equal(live.mode.kind, 'incremental')
    assert.deepEqual(live.read(), { count: 1, area: 60 })
    assert.equal(live.statistics().scanned, 2)
    table.commit([
      { id: 1, patch: { ny: 0 } },
      { id: 2, patch: { ny: 1 } },
    ])
    const after = [
      { id: 1, ny: 0, area: 60 },
      { id: 2, ny: 1, area: 24 },
    ]
    assert.deepEqual(live.read(), value(execute(plan, { inputs: { faces: after } })))
    assert.deepEqual(live.read(), { count: 1, area: 24 })
    assert.equal(live.statistics().scanned, 4)
  } finally {
    live.dispose()
    table.dispose()
  }
})
