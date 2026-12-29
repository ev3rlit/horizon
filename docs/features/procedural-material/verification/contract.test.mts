// Contract witnesses only. No product loader, GPU rasterization or quality measurement.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { z } from 'zod'
import { compileSource, expandSource } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import {
  color,
  field,
  surface,
  layer,
  point,
  defineMaterial,
  type Node,
  type Surface,
} from '@everlight/rendering/material'
import { defineFeature, library } from '../../../../packages/engine/src/composition/index.ts'
import { concrete } from '../../../../examples/rendering/materials/concrete.ts'
import { studio } from '../../../../examples/rendering/materials/studio.ts'

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8').trim()
const fixture = () => JSON.parse(read('wall.source.json'))
const name = z.string().regex(/^[a-z][a-zA-Z0-9]*$/)
const ref = z.strictObject({ ref: name })
const program = z.strictObject({ version: z.literal(1), compose: z.array(z.json()).min(1).max(1024) })
const outer = z.strictObject({ id: name, body: program, out: ref })
const calls = library({
  'cast@1': defineFeature(z.strictObject({ as: name, seed: z.int().min(0).max(999986) }), (o) => ({
    op: 'cast' as const,
    ...o,
  })),
  'tone@1': defineFeature(
    z.strictObject({ as: name, from: ref, gain: z.number().min(0).max(1) }),
    (o) => ({ op: 'tone' as const, ...o }),
  ),
  'cover@1': defineFeature(z.strictObject({ as: name, below: ref, top: ref }), (o) => ({
    op: 'cover' as const,
    ...o,
  })),
  'wet@1': defineFeature(
    z.strictObject({ as: name, from: ref, input: z.literal('weather.rain') }),
    (o) => ({ op: 'wet' as const, ...o }),
  ),
})

// Each library returns only shallow data. The surface objects stay local to the builder.
function finish({ id, body, out }: z.output<typeof outer>) {
  const values = new Map<string, Surface>()
  function get({ ref }: { ref: string }) {
    const item = values.get(ref)
    assert.ok(item, 'missing earlier surface ' + ref)
    return item
  }
  for (const call of calls.expand(body)) {
    assert.ok(!values.has(call.as), 'duplicate ' + call.as)
    switch (call.op) {
      case 'cast':
        values.set(call.as, concrete({ seed: call.seed }))
        break
      case 'tone': {
        const source = get(call.from)
        values.set(
          call.as,
          surface.with(source, {
            color: color.scale(surface.color(source), call.gain),
            roughness: field.curve(surface.roughness(source), [
              [0, 0],
              [0.88, 0.78431],
              [1, 1],
            ]),
          }),
        )
        break
      }
      case 'cover':
        values.set(
          call.as,
          surface.layers(
            get(call.below),
            layer(get(call.top), field.smooth(surface.relief(surface.below()), 0.45, 0.15)),
          ),
        )
        break
      case 'wet':
        values.set(call.as, surface.wet(get(call.from), field.input(call.input)))
        break
    }
  }
  return defineMaterial(id, get(out))
}

const rendererCalls = library({
  'room@1': defineFeature(z.strictObject({}), () => studio('room')),
  'finish@1': defineFeature(outer, finish),
})

function built(data: unknown) {
  const result = expandSource(data, rendererCalls)
  assert.ok(result.ok)
  return result.value.document.materials[0]
}

test('named calls: both profiles compile the same wet cover and preserve the outer origin', () => {
  const unrolled = concrete({ seed: 7 })
  const toned = surface.with(unrolled, {
    color: color.scale(surface.color(unrolled), 0.9),
    roughness: field.curve(surface.roughness(unrolled), [
      [0, 0],
      [0.88, 0.78431],
      [1, 1],
    ]),
  })
  const skin = surface.layers(
    toned,
    layer(concrete({ seed: 27 }), field.smooth(surface.relief(surface.below()), 0.45, 0.15)),
  )
  const expected = defineMaterial('concrete', surface.wet(skin, field.input('weather.rain')))
  for (const compute of [true, false]) {
    const result = compileSource(
      read('wall.source.json'),
      rendererCalls,
      createRecordingDevice({ compute }).capabilities,
    )
    assert.ok(result.ok)
    assert.deepEqual(result.value.document.materials, [expected])
    assert.deepEqual(
      result.value.origins.find((o) => o.id === 'concrete'),
      { id: 'concrete', use: 'finish@1', path: ['program', 'compose', 1, 'options'] },
    )
    const code = expected.modules[0].code
    assert.equal(code.match(/matter_cover\(/g)?.length, 1)
    assert.equal(code.match(/noise_fractal\(/g)?.length, 12)
  }
})

test('ordered arguments, independent names, one local edit and a new root', () => {
  const data = fixture()
  const options = data.program.compose[1].options
  const parts = options.body.compose
  const initial = built(data)
  ;[parts[0], parts[1]] = [parts[1], parts[0]]
  assert.deepEqual(built(data), initial)
  parts[2].options.gain = 0.7
  assert.notEqual(built(data).surface, initial.surface)
  options.out = { ref: 'base' }
  assert.deepEqual(built(data), defineMaterial('concrete', concrete({ seed: 7 })))
  options.out = { ref: 'rain' }
  const changed = built(data)
  parts[3].options.below = { ref: 'top' }
  parts[3].options.top = { ref: 'paint' }
  assert.notEqual(built(data).surface, changed.surface)
})

test('bad gain gives the inner options path; duplicate, forward and missing refs are rejected', () => {
  const data = fixture()
  const { body } = data.program.compose[1].options
  body.compose[2].options.gain = 1.2
  const result = calls.expandResult(body)
  assert.ok(!result.ok)
  assert.deepEqual(result.error.path, ['compose', 2, 'options', 'gain'])
  assert.equal(expandSource(data, rendererCalls).ok, false)
  for (const [index, field, value] of [
    [1, 'as', 'base'],
    [2, 'from', { ref: 'rain' }],
    [3, 'top', { ref: 'other' }],
  ] as const) {
    const edited = fixture()
    edited.program.compose[1].options.body.compose[index].options[field] = value
    assert.equal(expandSource(edited, rendererCalls).ok, false)
  }
  assert.deepEqual(
    calls.search('gain').map((x) => x.use),
    ['tone@1'],
  )
})

test('C0 dry fragment: one spall field supplies four channels and also fits a coating', () => {
  // This checks composition and graph reachability, not physical fit to a scan.
  const at = point.object({ shared: true })
  const noise = (size: number, seed: number) =>
    field.fbm({ at, size, seed, octaves: 4, lacunarity: 2, gain: 0.5 })
  const shift = (seed: number) => field.multiply(0.004, field.clamp(noise(0.04, seed), -1, 1))
  const warped = point.warp(at, [shift(31), shift(32), 0])
  const coarse = field.fbm({ at: warped, size: 0.08, seed: 33, octaves: 4, lacunarity: 2, gain: 0.5 })
  const peel = field.smooth(field.add(coarse, field.multiply(0.25, noise(0.006, 34))), 0.08, 0.22)
  const grains = field.cells({ at, size: 0.008, seed: 35 })
  const pits = field.cells({ at, size: 0.002, seed: 36 })
  const radius = (x: ReturnType<typeof field.constant>, lo: number, hi: number) =>
    field.remap(x, [0, 1], [lo, hi])
  const grain = field.smooth(
    field.subtract(grains.distance, radius(grains.random(), 0.15, 0.46)),
    0.02,
    -0.02,
  )
  const pit = field.smooth(field.subtract(pits.distance, radius(pits.random(), 0.05, 0.3)), 0.02, -0.02)
  const exposed = field.multiply(peel, grain)
  const open = field.multiply(peel, pit)
  const dry = (b: Surface) => {
    const h = field.clamp(
      field.add(
        field.multiply(0.006, surface.relief(b)),
        field.multiply(-0.0015, peel),
        field.multiply(0.0007, exposed),
        field.multiply(-0.0003, open),
      ),
      0,
      0.006,
    )
    const stone = color.mix(color.hex('#837f76'), color.hex('#c6bfa9'), grains.random(1))
    return {
      color: color.mix(surface.color(b), stone, exposed),
      roughness: field.clamp(
        field.add(
          surface.roughness(b),
          field.multiply(0.08, peel),
          field.multiply(-0.12, exposed),
          field.multiply(0.05, open),
        ),
      ),
      occlusion: field.clamp(
        field.multiply(surface.occlusion(b), field.invert(field.multiply(0.35, open))),
      ),
      relief: field.divide(h, 0.006),
    }
  }
  const base = concrete({ at, seed: 7 })
  const outputs = dry(surface.with(base, { color: color.scale(surface.color(base), 0.9) }))
  const sees = (n: Node): boolean => n === peel || n.args.some(sees)
  assert.equal(Object.values(outputs).filter(sees).length, 4)
  const finish = surface.of({ ...outputs, depth: 0.006, metallic: 0 })
  const metal = surface.layers(surface.of({ metallic: 1 }), layer(surface.of(), field.invert(peel)))
  assert.ok(sees(metal))
  assert.notEqual(defineMaterial('test', finish).surface, defineMaterial('test', metal).surface)
})

test('MapSynth: four calibration-excluded seeds improve RGB but preserve slope; Y reversal defeats both', () => {
  const rows = new Map(
    read('result.csv')
      .split(/\r?\n/)
      .slice(1)
      .map((line) => {
        const [id, ...data] = line.split(',')
        return [id, data.map(Number)]
      }),
  )
  const mean = (mode: string, k: number) =>
    [8, 9, 10, 11].reduce((total, s) => total + rows.get(mode + '-' + s)![k], 0) / 4
  assert.deepEqual(
    [mean('raw', 2), mean('tone', 2), mean('raw', 1), mean('tone', 1)],
    [82.43465, 5.99175, 6.4884, 6.4884],
  )
  assert.deepEqual(rows.get('reference'), rows.get('reference-flipped-y'))
  assert.equal([...rows.keys()].length, 14)
})

// Independent numeric examples for the proposed equations. These do not call device code.
test('height datum, normal axes, signed slope and filtered second moment', () => {
  const height = (relief: number) => 0.006 * (relief - 0.5)
  assert.equal(height(0.25), -0.0015)
  assert.equal(height(0.75), 0.0015)
  const p = 1,
    q = -2,
    norm = Math.hypot(p, q, 1)
  assert.deepEqual(
    [-p / norm, -q / norm, 1 / norm].map((x) => Number(x.toFixed(6))),
    [-0.408248, 0.816497, 0.408248],
  )
  const children = [-0.25, 0.25].map((g) => ({ g, second: g * g + 0.015625, alpha2: 0.5 ** 4 }))
  const avg = (a: number, b: number) => (a + b) / 2
  const [a, b] = children
  const mean = avg(a.g, b.g)
  const lost = avg(a.second, b.second) - mean ** 2
  assert.equal(lost, 0.078125)
  assert.equal((avg(a.alpha2, b.alpha2) + lost) ** 0.25, Math.sqrt(0.375))
})

test('P3 and P4: page budget and explicit diffusion on a periodic row with no loss', () => {
  const bytes = (128 + 2 * 4) ** 2 * 4 * 8
  assert.equal(bytes, 591872)
  assert.equal(Math.floor((64 * 1024 ** 2) / bytes), 113)
  const next = [1, 0, 0, 0].map((v, i, x) => v + 0.125 * (x[(i + 1) % 4] + x[(i + 3) % 4] - 2 * v))
  assert.deepEqual(next, [0.75, 0.125, 0, 0.125])
  assert.equal(
    next.reduce((a, b) => a + b),
    1,
  )
})

test('all factor pairs in the 60 selected lighting, distance, geometry, angle and resolution conditions', () => {
  const sizes = [5, 3, 4, 4, 3]
  const selected: number[][] = []
  for (let r = 0; r < 5; r++)
    for (let l = 0; l < 3; l++)
      for (let g = 0; g < 4; g++) selected.push([r, l, g, (r + l + g) % 4, (r + l + 2 * g) % 3])
  assert.equal(new Set(selected.map((x) => x.join(','))).size, 60)
  for (let a = 0; a < sizes.length; a++)
    for (let b = a + 1; b < sizes.length; b++)
      assert.equal(new Set(selected.map((x) => [x[a], x[b]].join(','))).size, sizes[a] * sizes[b])
  assert.equal(selected.length * 5 * 3 * 2, 1800)
  assert.equal(sizes.reduce((a, b) => a * b) * 5 * 3, 10800)
})

test('a good aggregate cannot overrule an incomplete report, failed invariants or a weak channel', () => {
  const weights = [25, 15, 10, 15, 15, 10, 10]
  const totalOf = (scores: (number | null)[]) => weights.reduce((s, w, i) => s + w * scores[i]!, 0)
  assert.equal(totalOf([94, 91, 96, 87, 88, 92, 90]) / 100, 91.2)
  const judge = (scores: (number | null)[], valid = true) => {
    if (!valid) return 'invalid'
    if (scores.length !== 7 || scores.some((x) => x === null || !Number.isFinite(x) || x < 0 || x > 100))
      return 'incomplete'
    const total = totalOf(scores)
    return total >= 9000 && scores.every((x) => x! >= 80) ? 'pass' : 'fail'
  }
  assert.equal(judge([90, 90, 90, 90, 90, 90, 90]), 'pass')
  assert.equal(judge([100, 100, 100, 100, 79, 100, 100]), 'fail')
  assert.equal(judge([100, 100, 100, 100, null, 100, 100]), 'incomplete')
  assert.equal(judge([100, 100, 100, 100, 100, 100, 100], false), 'invalid')
  assert.equal(judge([89.999, 90, 90, 90, 90, 90, 90]), 'fail')
})
