import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sceneHost } from '../src/host'
import { render } from '../src/index'
import {
  color,
  defineMaterial,
  defineMaterialOperation,
  field,
  layer,
  mapping,
  mask,
  point,
  shading,
  slope,
  standardMaterial,
  surface,
  texture,
  type Surface,
} from '../src/features/material'
import { monotone } from '../src/features/material/field'
import { partitionSurface, print, steps } from '../src/features/material/node'
import { run, setup } from './host-kit'
import scene from './gpu/material-surfaces.scene'

const wavy = (seed: number, more: Parameters<typeof surface.of>[0] = {}): Surface =>
  surface.of({ relief: field.remap(field.noise({ size: 0.1, seed }), [-1, 1]), depth: 0.01, ...more })
const count = (text: string, part: string) => text.split(part).length - 1
const code = (of: Surface) => print(of).body
const parameter = (f: () => unknown, message: RegExp) =>
  assert.throws(f, (error: Error) => {
    assert.match(error.message, message)
    return true
  })

test('a surface is frozen plain data that survives JSON', () => {
  const made = surface.layers(wavy(1), layer(wavy(2), mask.noise({ size: 1 })))
  assert.ok(Object.isFrozen(made) && Object.isFrozen(made.args))
  const again = JSON.parse(JSON.stringify(made)) as Surface
  assert.equal(code(again), code(made))
  assert.deepEqual(
    JSON.parse(JSON.stringify(defineMaterial('a', again))),
    JSON.parse(JSON.stringify(defineMaterial('a', made))),
  )
})

test('equal steps are evaluated once, also when they were written twice', () => {
  const twice = surface.of({
    roughness: field.remap(field.noise({ size: 0.1, seed: 3 }), [-1, 1]),
    metallic: field.remap(field.noise({ size: 0.1, seed: 3 }), [-1, 1]),
  })
  assert.equal(count(code(twice), 'noise_fractal('), 1)
  const cells = field.cells({ size: 1 })
  const both = surface.of({ roughness: cells.distance, metallic: cells.edge })
  assert.equal(count(code(both), 'cells_find('), 1)
})

test('a layer costs nothing where it does not lie, and derivatives stay outside of the branch', () => {
  const top = wavy(8, { roughness: texture.channel('metallicRoughness', 'g', mapping.uv()) })
  const body = code(surface.layers(wavy(7), layer(top, mask.vertex('r'))))
  const branch = body.indexOf('if (')
  const seedOf = (seed: number) => body.search(new RegExp(`noise_fractal\\([^\\n]*, ${seed}u\\)`))
  assert.ok(seedOf(7) >= 0 && seedOf(7) < branch && branch < seedOf(8), body)
  assert.ok(body.indexOf('taps_uv(') < branch, body)
})

test('surface.below() is the surface under the layer and nothing else', () => {
  const low = field.smooth(surface.relief(surface.below()), 0.4, 0.2)
  const first = layer(wavy(2), low)
  const stack = surface.layers(wavy(1), first, first)
  assert.ok(steps(stack).every((item) => item.role !== 'below'))
  // The second layer asks about the result of the first.
  assert.match(code(stack), /var (v\d+) = [^]*matter_relief\(\1\)/)
  parameter(() => defineMaterial('x', surface.with(surface.below(), { roughness: 1 })), /below\(\)/)
})

test('the output of a material is an input of the next', () => {
  const a = surface.wet(surface.layers(wavy(1), layer(wavy(2), 0.5)), 0.4)
  const b = surface.settle(a, surface.detail(a, slope.of(field.noise({ size: 0.01 }), 0.001)), 0.7)
  const c = surface.layers(b, layer(surface.with(b, { roughness: 1 }), surface.facing(a)))
  const all = render.define('all', ...[a, b, c].map((item, i) => defineMaterial(`m${i}`, item)))
  assert.equal(all.materials.length, 3)
  assert.equal(count(code(c), 'matter_wet('), 1)
})

test('a material joins the sets that its surface needs', () => {
  const sets = (from: Surface, options = {}) => defineMaterial('m', from, options).sets
  assert.deepEqual(sets(wavy(1)), ['opaque', 'solid'])
  assert.deepEqual(sets(surface.with(wavy(1), { alpha: 0.5 })), ['opaque', 'masked'])
  const lit = surface.with(wavy(1), { emissive: [1, 1, 1] })
  assert.deepEqual(sets(lit), ['opaque', 'solid', 'emissive'])
  // It is found wherever it is in the graph.
  assert.deepEqual(sets(surface.layers(wavy(2), layer(lit, 0.5))), ['opaque', 'solid', 'emissive'])
  assert.deepEqual(sets(lit, { transparent: true }), ['transparent'])
  assert.deepEqual(standardMaterial().sets, ['opaque', 'solid'])
  assert.deepEqual(standardMaterial('m', { masked: true, emissive: true }).sets, [
    'opaque',
    'masked',
    'emissive',
  ])
})

test('inputs of the host and slots of other features are declared by whoever reads them', () => {
  const made = defineMaterial(
    'm',
    surface.wet(wavy(1), field.maximum(field.input('weather.rain'), mask.slot('environment.wetness'))),
  )
  const [module] = made.modules!
  assert.ok(module.uses!.includes('environment.wetness'))
  const uniforms = Object.values(module.uniforms!)
  assert.equal(uniforms.length, 1)
  assert.match(JSON.stringify(uniforms[0]), /weather\.rain/)
  assert.match(module.code, /environment_wetness\(input\.position\)/)
})

test('a curve goes through its points and never overshoots', () => {
  const points = [
    [0, 0],
    [0.1, 0.8],
    [0.5, 0.9],
    [0.6, 0.2],
    [1, 0.2],
  ] as const
  const pieces = monotone(points)
  const at = (x: number) => {
    if (x < points[0][0]) return points[0][1]
    const { from, c } = pieces.filter((piece) => piece.from <= x).at(-1)!
    const t = x - from
    return c[0] + t * (c[1] + t * (c[2] + t * c[3]))
  }
  for (const [x, y] of points) assert.ok(Math.abs(at(x) - y) < 1e-12)
  for (let i = 1; i < points.length; i++) {
    const [[a, from], [b, to]] = [points[i - 1], points[i]]
    let before = from as number
    for (let k = 1; k <= 50; k++) {
      const value = at(a + ((b - a) * k) / 50 - 1e-9)
      assert.ok((value - before) * Math.sign(to - from || 1) >= -1e-7, `${a} ${k}`)
      assert.ok(value <= Math.max(from, to) + 1e-7 && value >= Math.min(from, to) - 1e-7)
      before = value
    }
  }
})

test('numbers that mean nothing are refused where they are written', () => {
  parameter(() => field.noise({ size: 0 }), /size/)
  parameter(() => field.fbm({ size: 1, octaves: 2.5 }), /octaves/)
  parameter(() => field.fbm({ size: 1, gain: 2 }), /gain/)
  parameter(() => field.constant(Number.NaN), /finite/)
  parameter(() => field.smooth(field.constant(1), 0.5, 0.5), /range/)
  parameter(() => field.stripes({ direction: [0, 0, 0], spacing: 1 }), /direction/)
  parameter(() => field.line(field.constant(0), 1, -1), /softness/)
  parameter(() => monotone([[0, 1]]), /two points/)
  parameter(() => color.hex('#12345'), /color/)
  parameter(() => layer(wavy(1), 1, { softness: 0 }), /softness/)
  parameter(() => surface.of({ depth: -1 }), /depth/)
  parameter(() => point.stretch(point.world(), [0, 1, 1]), /factor/)
  parameter(() => mapping.stochastic(mapping.triplanar({ size: 1 })), /one plane/)
  parameter(() => surface.settle(wavy(1), wavy(2), 1, { steepest: 95 }), /steepest/)
})

test('a neutral colour stays neutral, and hexadecimal colours are decoded from sRGB', () => {
  assert.equal(color.hex('#ffffff').code, 'vec3f(1.0, 1.0, 1.0)')
  assert.match(color.hex('#808080').code, /^vec3f\(0\.2158/)
  assert.equal(shading.standard().model, 'standard')
})

test('every operator becomes a valid shader, in both languages', async () => {
  for (const recording of [{}, { compute: false }]) {
    const { renderer, view } = setup({ modules: [sceneHost()], recording })
    const shown = await view({ document: scene.document, world: scene.world, camera: scene.camera })
    run(shown)
    const drawn = shown.inspect().passes.filter((pass) => pass.state === 'ran')
    assert.ok(drawn.length > 3)
    renderer.dispose()
  }
})

test('integer lattice preparation preserves corner values including wrapped coordinates', () => {
  for (const base of [-2147483648, -1025, 0, 2147483647])
    for (const offset of [-1, 0, 1])
      for (const seed of [0, 1, 0xffffffff]) {
        const affine = (x: number) =>
          (Math.imul(x + Math.imul(seed, 0x9e3779b9), 1664525) + 1013904223) >>> 0
        assert.equal((affine(base) + Math.imul(offset, 1664525)) >>> 0, affine(base + offset))
      }
  const n = () => field.fbm({ size: 2, octaves: 6, seed: 72 })
  const graph = surface.of({ relief: n(), depth: 0.1, roughness: n() })
  const plan = partitionSurface(graph)
  assert.equal(plan.order.length, plan.perSample.length + plan.lattice.length)
  assert.ok(plan.lattice.length > 0)
  assert.ok(plan.common.length > 0)
  assert.equal(count(code(graph), 'noise_fractal('), 1)
})

test('versioned operations expand into reusable nodes and survive document exchange without closures', async () => {
  const { parseMaterial } = await import('../src')
  const { z } = await import('zod')
  const damp = defineMaterialOperation({
    id: 'shore.damp@1',
    inputs: ['field'],
    output: 'field',
    parameters: z.strictObject({ amount: z.number().min(0).max(1) }),
    expand: ([mask], options) => field.multiply(mask, options.amount),
  })
  const grain = field.fbm({ at: point.world(), seed: 47, size: 1.5 })
  const wet = damp([grain], { amount: 0.35 })
  assert.throws(() => damp([grain], { amount: 4 }))
  const m = defineMaterial('beach', surface.of({ roughness: field.add(wet, 0.14) }))
  const from = parseMaterial(JSON.parse(JSON.stringify(m)))
  assert.deepEqual(from.graph, m.graph)
  assert.ok(from.graph!.steps.some((step) => step.op === 'shore.damp@1' && step.params.amount === 0.35))
  assert.ok(from.graph!.steps.some((step) => step.op === 'field.fractal@1' && step.params.seed === 47))
  const forged = JSON.parse(JSON.stringify(m))
  forged.graph.steps[0].args = [1]
  assert.throws(() => parseMaterial(forged), /precede/)
})
