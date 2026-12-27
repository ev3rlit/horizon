// 01 analysis only. The rows and acceptance rules are fixtures, not installed skin APIs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  compileSkeleton,
  drive,
  joint,
  offset,
  skeleton,
  turn,
} from '../../../packages/engine/src/animation/index.ts'
import { declarationSource, declarationWriter } from '../../../packages/engine/src/authoring.ts'
import {
  axis,
  lattice,
  sampleField,
  scalarField,
  space,
} from '../../../packages/engine/src/field/index.ts'
import { bakeModel, compileModel, model, plane } from '../../../packages/engine/src/modeling/index.ts'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  logic,
  lookup,
  math,
} from '../../../packages/engine/src/operation/index.ts'
import { quantity } from '../../../packages/engine/src/units/index.ts'
import { problem, value } from '../../../tests/support/operation.ts'

const row = z.strictObject({ vertex: z.string(), joint: z.string(), w: z.number().nonnegative() })
type Link = z.infer<typeof row>
const link = (vertex: string, joint: string, w: number): Link => ({ vertex, joint, w })
const base = { links: z.array(row) }
const scope = { ...base, vertices: z.array(z.string()).min(1), joints: z.array(z.string()).min(1) }
const { links, vertices, joints } = inputs(scope)
const vertex = field<string>('vertex'),
  bone = field<string>('joint'),
  w = field<number>('w')
const totals = c.groupBy(links, { vertex }, { total: (group) => c.sum(group, w) })
const pairs = c.groupBy(c.filter(links, compare.above(w, 0)), { vertex, joint: bone }, { n: c.count })
const checks = fields({
  missing: c.difference(vertices, c.distinct(links, vertex)),
  extra: c.difference(c.distinct(links, vertex), vertices),
  unknown: c.difference(c.distinct(links, bone), joints),
  repeated: c.filter(pairs, compare.above(field('n'), 1)),
  badSum: c.filter(totals, compare.above(math.absolute(math.subtract(field('total'), 1)), 1e-6)),
})
const audit = value(compile(checks, { inputs: scope }))
const inspect = (links: Link[], vertices = ['A']) =>
  value(execute(audit, { inputs: { links, vertices, joints: ['Root', 'Stem'] } }))
const clean = { missing: [], extra: [], unknown: [], repeated: [], badSum: [] }

test('D1 | A correct sum cannot establish vertex coverage, joint identity or uniqueness', () => {
  const fixed = link('A', 'Root', 1)
  assert.deepEqual(inspect([fixed]), clean)
  assert.deepEqual(inspect([fixed], ['A', 'B']).missing, ['B'])
  assert.deepEqual(inspect([link('B', 'Stem', 1)]).extra, ['B'])
  assert.deepEqual(inspect([fixed, link('A', 'Gone', 0)]).unknown, ['Gone'])
  assert.deepEqual(inspect([link('A', 'Root', 0.3), link('A', 'Root', 0.7)]).repeated, [
    { vertex: 'A', joint: 'Root', n: 2 },
  ])
  assert.deepEqual(inspect([link('A', 'Root', 0)]).badSum, [{ vertex: 'A', total: 0 }])
  assert.deepEqual(inspect([link('A', 'Root', 1 + 5e-7)]), clean)
  assert.equal(inspect([link('A', 'Root', 1 + 2e-6)]).badSum.length, 1)
  for (const bad of [-1, NaN, Infinity])
    problem(
      execute(audit, { inputs: { links: [link('A', 'Root', bad)], vertices: ['A'], joints: ['Root'] } }),
    )
})

test('D2 | Normalize generated scores by vertex only. Never auto-repair a bound asset', () => {
  const { links } = inputs(base)
  const normalized = c.map(links, (item) => {
    const key = lookup(item, 'vertex')
    const same = c.filter(links, (other) => compare.equals(lookup(other, 'vertex'), key))
    return fields({
      vertex: key,
      joint: lookup(item, 'joint'),
      w: math.divide(lookup(item, 'w'), c.sum(same, w)),
    })
  })
  const plan = value(compile(normalized, { inputs: base }))
  const run = (links: Link[]) => execute(plan, { inputs: { links } })
  const scores = [link('A', 'Root', 1), link('B', 'Root', 4), link('A', 'Stem', 3)]
  const result = value(run(scores))
  assert.deepEqual(result, [link('A', 'Root', 0.25), link('B', 'Root', 1), link('A', 'Stem', 0.75)])
  assert.deepEqual(inspect(result, ['A', 'B']), clean)
  assert.deepEqual(inspect([link('A', 'Root', 0.2), link('A', 'Stem', 0.2)]).badSum, [
    { vertex: 'A', total: 0.4 },
  ])
  assert.deepEqual(inspect(value(run([]))).missing, ['A'])
  problem(run([link('A', 'Root', 0)]))
})

test('D3 | Interpolate an edge only when the producer identifies its parents and their factors', () => {
  const schema = { sources: z.array(row.extend({ factor: z.number().min(0).max(1) })) }
  const { sources } = inputs(schema)
  const transferred = c.groupBy(
    sources,
    { joint: bone },
    {
      w: (group) => c.sum(group, math.multiply(field('factor'), w)),
    },
  )
  const plan = value(compile(transferred, { inputs: schema }))
  const source = [link('A', 'Root', 1), link('B', 'Root', 0.5), link('B', 'Stem', 0.5)]
  const run = (from: Link[]) =>
    value(
      execute(plan, {
        inputs: {
          sources: from.map((item) => ({ ...item, factor: item.vertex === 'A' ? 0.75 : 0.25 })),
        },
      }),
    ).map(({ joint, w }) => link('C', joint, w))
  const child = run(source)
  assert.deepEqual(child, [link('C', 'Root', 0.875), link('C', 'Stem', 0.125)])
  assert.deepEqual(inspect(child, ['C']), clean)
  assert.deepEqual(inspect(run(source.slice(0, 1)), ['C']).badSum, [{ vertex: 'C', total: 0.75 }])
})

test('D4 | A UV split and a disconnected part can have identical baked data and different motion', () => {
  const plan = compileModel(model(plane(1, 1)))
  // Six draw corners, with A at corners 0 and 3. Both cases deliberately share the same UV seam.
  const seam = bakeModel(plan, () => ({
    position: [1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 0, 0, 1, 1, 0],
    normal: Array(5).fill([0, 0, 1]).flat(),
    uv: [0, 0, 1, 0, 1, 1, 0.5, 0, 0, 1],
    index: [0, 1, 2, 3, 2, 4],
  }))
  const detached = bakeModel(plan, () => ({
    position: [1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 0, 0, 2, 1, 0, 1, 1, 0],
    normal: Array(6).fill([0, 0, 1]).flat(),
    uv: [0, 0, 1, 0, 1, 1, 0.5, 0, 1, 1, 0, 1],
  }))
  assert.deepEqual(seam, detached)
  assert.equal(seam.ranges.length, 1)
  assert.notEqual(seam.uv[0], seam.uv[6])
  // For a 90° rotation of Stem and bind point (1,0,0), the two coefficients are the final X,Y.
  const influence = { A: 0, Other: 1 }
  const motion = (keys: (keyof typeof influence)[]) =>
    keys.map((key, i) => {
      const [x, y] = seam.position.slice(i * 9, i * 9 + 2)
      const t = influence[key]
      return [(1 - t) * x - t * y, (1 - t) * y + t * x]
    })
  assert.deepEqual(motion(['A', 'A']), [
    [1, 0],
    [1, 0],
  ])
  assert.deepEqual(motion(['A', 'Other']), [
    [1, 0],
    [0, 1],
  ])
})

test('D5 | P4-D and the CPU part of P4-E, field → scalar drive → joint → weighted coordinates', async () => {
  const ground = space('Ground', 'm')
  const wind = scalarField(lattice(ground, axis(0, 2, 2), axis(0, 1, 2)), 'm/s', [0, 10, 0, 10])
  const schema = { x: z.number() }
  const speed = sampleField(wind, { space: ground, x: inputs(schema).x, z: 0 })
  const angle = value(compile(math.blend(0, 90, math.divide(speed, 10)), { inputs: schema }))
  // A field with another unit can feed exactly the same scalar operation. Validate before sampling.
  const height = scalarField(wind.lattice, 'm', [0, 10, 0, 10])
  const wrong = sampleField(height, { space: ground, x: inputs(schema).x, z: 0 })
  const unguarded = value(compile(math.blend(0, 90, math.divide(wrong, 10)), { inputs: schema }))
  assert.equal(value(execute(unguarded, { inputs: { x: 1 } })), 45)
  const root = skeleton(space('Plant', 'm'), joint('Root', null))
  const stem = skeleton(
    root,
    joint('Stem', 'Root', turn('z', drive('bend', 'deg'))),
    joint('Tip', 'Stem', offset('m', 1, 0, 0)),
  )
  // The fixed P4-D point (1,0,0) and identity inverse binds let Tip stand for the transformed point.
  const coords = { ...base, x: z.number(), y: z.number() }
  const data = inputs(coords)
  const fixed = compare.equals(bone, 'Root')
  const points = c.groupBy(
    data.links,
    { vertex },
    {
      x: (group) => c.sum(group, math.multiply(w, logic.choose(fixed, 1, data.x))),
      y: (group) => c.sum(group, math.multiply(w, logic.choose(fixed, 0, data.y))),
    },
  )
  const blend = value(
    compile(
      fields({
        points,
        xmin: c.min(points, field<number>('x')),
        xmax: c.max(points, field<number>('x')),
        ymin: c.min(points, field<number>('y')),
        ymax: c.max(points, field<number>('y')),
      }),
      { inputs: coords },
    ),
  )
  const keys = ['A', 'B', 'C']
  const rows = keys.flatMap((key, i) => [link(key, 'Root', 1 - i / 2), link(key, 'Stem', i / 2)])
  assert.deepEqual(inspect(rows, keys), clean)
  // Cross-check the same point, weights and angles using a GLB in both palette orders.
  const { fixture, reference } = await import('./triangle.mts')
  const references = await Promise.all(
    [false, true].map((reversed) =>
      Promise.all(
        [0, 0.5, 1].map((plantWeight) => reference(fixture({ turn: true, plantWeight, reversed }))),
      ),
    ),
  )
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)({ angle: angle.document, stem, rows }))
    const src = value(declarationSource(text, format).read()) as {
      angle: typeof angle.document
      stem: typeof stem
      rows: Link[]
    }
    const rig = compileSkeleton(src.stem)
    const plan = value(compile(src.angle, { inputs: schema }))
    for (const x of [0, 1, 2]) {
      const degrees = value(execute(plan, { inputs: { x } }))
      assert.equal(degrees, x * 45)
      const tip = value(rig.read({ bend: quantity('deg', degrees) })).joints.Tip.position
      const result = value(execute(blend, { inputs: { links: src.rows, x: tip[0], y: tip[1] } }))
      const rad = (x * Math.PI) / 4
      const { xmin, xmax, ymin, ymax } = result
      assert.ok(xmin !== null && xmax !== null && ymin !== null && ymax !== null)
      assert.ok(Math.hypot(xmin - Math.cos(rad), xmax - 1, ymin, ymax - Math.sin(rad)) < 1e-12)
      assert.deepEqual(
        result.points.map((p) => p.vertex),
        keys,
      )
      for (const [i, point] of result.points.entries()) {
        const u = i / 2
        assert.ok(Math.hypot(point.x - (1 - u + u * Math.cos(rad)), point.y - u * Math.sin(rad)) < 1e-12)
        for (const palette of references) {
          const p = palette[i](x / 2)[0]
          assert.ok(Math.hypot(p.x - point.x, p.y - point.y, p.z) < 1e-6)
        }
      }
    }
    assert.equal(problem(execute(plan, { inputs: { x: 3 } })).code, 'field.outside')
  }
})
