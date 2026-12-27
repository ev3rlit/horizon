/** Produce portable surfaces and ray selections before launching either graphics backend. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compileAnimationSource,
  type AnimationSource,
  type AnimationProvider,
} from 'everlight-engine/animation'
import { declarationSource, declarationWriter } from 'everlight-engine/authoring'
import { modeling, type SurfaceSource } from 'everlight-engine/modeling'
import { geometry, type Geometry } from 'everlight-engine/geometry'
import { curve } from 'everlight-engine/curves'
import { field } from 'everlight-engine/field'
import type { Result } from 'everlight-engine/result'
import { garden } from './reed.js'

function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const document: AnimationSource = JSON.parse(
  readFileSync('docs/features/character-animation/reed.source.json', 'utf8'),
)
const model = modeling.sculpt(
  modeling.source(
    'stem',
    [
      {
        key: 'shoot',
        origin: 'A',
        edge: 'D',
        width: 0.5,
        sections: [
          { key: 'low', length: 1, end: 'B', edge: 'E' },
          { key: 'high', length: 1, end: 'C', edge: 'F' },
        ],
      },
    ],
    6,
  ),
  { vertex: 'B', radius: 0.25, offset: [0, 0, 0.125] },
  7,
)
const grown = modeling.branch(
  model,
  {
    key: 'leaf',
    origin: 'E',
    edge: 'J',
    width: 0.125,
    sections: [{ key: 'tip', length: 0.5, end: 'K', edge: 'L' }],
  },
  8,
  2,
)
function open(source: SurfaceSource, format: 'json' | 'yaml') {
  const revision = source.revision
  assert.equal(typeof revision, 'number')
  if (typeof revision !== 'number') throw Error('Expected numeric asset revision')
  const asset = { asset: 'reedModel', revision, output: 'stem' }
  const saved = unwrap(
    declarationWriter(format)({
      model: source,
      animation: { ...document, inputs: { ...document.inputs, plant: asset } },
    }),
  )
  const restored = unwrap(declarationSource(saved, format).read()) as {
    animation: AnimationSource
    model: SurfaceSource
  }
  const provider: AnimationProvider = {
    ...garden,
    inputs: {
      ...garden.inputs,
      plant: {
        declaration: asset,
        port: { kind: 'geometry', geometry: 'reedModel/' + revision + '/stem' },
        validate: (v) => (v as Geometry)?.key === 'stem' && (v as Geometry)?.revision === revision,
      },
    },
  }
  const plan = unwrap(compileAnimationSource(restored.animation, provider))
  return unwrap(plan.bind({ plant: { revision, value: modeling.evaluate(restored.model).geometry } }))
}
const wind = field.scalar({
  space: 'grove',
  unit: 'm/s',
  origin: [0, 0, 0],
  step: [2, 1, 1],
  size: [2, 2, 2],
  values: [0, 10, 0, 10, 0, 10, 0, 10],
})
const response = curve.keyframes(
  [
    { x: 0, y: 0 },
    { x: 10, y: 90 },
  ],
  'm/s',
  'deg',
)
function placement(bound: ReturnType<typeof open>, x: number, location: number) {
  const speed = field.sample(wind, [location, 0, 0])
  const angle = curve.sample(response, speed)
  const sample = geometry.directions(unwrap(bound.evaluate({ angle }, ['stem'])).values.stem as Geometry)
  // Shoot rays through pixel centres at the deformed triangles. Prefer interior hits.
  const hits = new Map<string, { face: string; i: number; j: number; depth: number; margin: number }>()
  for (let j = 0; j < 90; j++)
    for (let i = x < 0 ? 0 : 80; i < (x < 0 ? 80 : 160); i++) {
      const ray = [(i + 0.5 - 80) / 25, (45 - j - 0.5) / 25, -5]
      const hit = geometry.raycast([-x, 0.8, 5], ray, sample)
      if (!hit) continue
      const margin = Math.min(...hit.anchor.bary)
      if (margin > (hits.get(hit.face)?.margin ?? 0.1))
        hits.set(hit.face, { face: hit.face, i, j, depth: 0.04 / (5 - hit.position[2]), margin })
    }
  assert(hits.size > 0)
  return { x, speed, angle, sample, hits: [...hits.values()] }
}
const base = open(model, 'json'),
  edit = open(grown, 'yaml')
const fixed = placement(base, -2.55, 0)
const steps = (
  [
    [base, 0],
    [base, 1],
    [base, 2],
    [edit, 2],
    [base, 2],
    [edit, 2],
  ] as const
).map(([bound, location]) => [fixed, placement(bound, 0.55, location)])
assert.deepEqual(steps[2], steps[4])
assert.deepEqual(steps[3], steps[5])
assert(steps[3][1].hits.some((h) => !steps[2][1].sample.faceKeys.includes(h.face)))
process.stdout.write(JSON.stringify(steps))
