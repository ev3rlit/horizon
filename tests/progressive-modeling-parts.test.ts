import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as authoring from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('modeling | a paired part round-trips as editable workshop data with a custom module alias', () => {
  const earSpan = modeling.millimetres('귀 너비', 90, 148, 210)
  const ears = modeling.group(
    'ears',
    '두 귀',
    modeling.mirrors((side) =>
      modeling.ellipsoid('coat', [modeling.multiply(side, '$earSpan'), 0, 0], [60, 24, 16], side * 0.3),
    ),
    [modeling.site('head', [0, 1760, -520])],
    { earSpan: earSpan.type },
    'skin',
  )
  const source = modeling.modelAssemblySource(
    {
      entry: 'animal.json',
      module: 'skin.json',
      alias: 'skin',
      root: {
        id: 'animal',
        kind: 'modeling.project',
        version: 1,
        library: 'workshop@4',
        seed: 27,
        inputs: { earSpan },
        values: { earSpan: earSpan.default },
        finishes: { coat: { binding: 'coat', version: 1 } },
      },
    },
    [ears],
  )
  const saved = JSON.parse(JSON.stringify(source))
  const doc = read(authoring.readModelProjectSync(saved))
  assert.deepEqual(doc.root.groups[0].prototype, {
    call: 'skin.ears',
    with: { earSpan: { input: 'earSpan' } },
  })
  const plan = read(modeling.compileModelProject(doc))
  const widths = [true, false].map((preview) => {
    const extent = (earSpan: number) => {
      const evaluated = read(plan.evaluate({ earSpan }, preview))
      const { positions } = evaluated.artifact.instances[0].mesh
      const xs = positions.filter((_, i) => i % 3 === 0)
      return Math.max(...xs) - Math.min(...xs)
    }
    return extent(166) - extent(148)
  })
  for (const increase of widths) assert.ok(Math.abs(increase - 0.036) < 1e-6)
  assert.equal(plan.evaluate({ earSpan: 211 }, false).ok, false)
  assert.deepEqual(saved, source)
})

test('modeling | repeats preserve side and angular order, including nested parts', () => {
  assert.deepEqual(
    modeling.mirrors((side) => modeling.parts(side)),
    ['parts', ['parts', -1], ['parts', 1]],
  )
  assert.deepEqual(
    modeling.repeatRadial(4, (angle, i) => modeling.list(i, angle)),
    [
      'parts',
      ['list', 0, 0],
      ['list', 1, Math.PI / 2],
      ['list', 2, Math.PI],
      ['list', 3, 1.5 * Math.PI],
    ],
  )
  assert.deepEqual(modeling.radial(2, 5, 0), [2, 5, 0])
  assert.equal(modeling.add(4, 6), 10)
  assert.deepEqual(modeling.multiply('$width', 2), ['*', '$width', 2])
  assert.deepEqual(modeling.linearRGB('#ff0000'), [1, 0, 0])
  assert.throws(() => modeling.linearRGB('bad'), RangeError)
  assert.throws(() => modeling.repeatRadial(1.5, () => 0), RangeError)
  assert.throws(() => modeling.millimetres('size', 0, 11, 10), RangeError)
  assert.throws(() => modeling.millimetres('size', 0, 9, 10, 2), RangeError)
  assert.throws(() => modeling.ring('metal', [0, 0, 0], 10, 12, 3), RangeError)
  assert.throws(() => modeling.sweep('coat', 'x', [[0, 0, 0, 4, 5]]), RangeError)
})

test('modeling | an open tube path passes through its knots and tolerates repeated stations', () => {
  const stations = [
    [0, 0, 0],
    [3, 0, 0],
    [3, 4, 0],
    [3, 4, 0],
    [3, 4, 6],
  ] as const
  const path = modeling.curvePath(stations, 16)
  assert.equal(path.length, 17)
  assert.deepEqual(
    path.filter((_, i) => !(i % 4)),
    stations,
  )
  assert.ok(path.flat().every(Number.isFinite))
  assert.throws(() => modeling.curvePath([stations[0]], 2), RangeError)
  assert.throws(() => modeling.tube('wire', [], 1), RangeError)
})

test('modeling | a bridge keeps each boundary edge once, and each interior edge twice', () => {
  const a = [0, 1, 2],
    b = [3, 4, 5, 6, 7]
  const indices = modeling.bridgeLoops(a, b),
    flipped = modeling.bridgeLoops(a, b, true)
  assert.equal(indices.length, 3 * (a.length + b.length))
  const edges = new Map<string, number>()
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3)
    assert.equal(new Set([a, b, c]).size, 3)
    assert.deepEqual(flipped.slice(i, i + 3), [a, c, b])
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = [Math.min(u, v), Math.max(u, v)].join('-')
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  assert.deepEqual(
    [...edges]
      .filter(([, n]) => n === 1)
      .map(([key]) => key)
      .sort(),
    ['0-1', '0-2', '1-2', '3-4', '3-7', '4-5', '5-6', '6-7'],
  )
  assert.equal([...edges.values()].filter((n) => n === 2).length, 8)
  assert.throws(() => modeling.bridgeLoops(a, [1, 3, 4]), RangeError)
})

test('modeling | explicit samples follow area and density, skip collapsed faces and interpolate normals', () => {
  const mesh = {
    positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 3, 0, 0),
    normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
    indices: Uint32Array.of(0, 0, 0, 0, 1, 2, 0, 3, 2),
  }
  const sample = modeling.surfaceSampler(mesh)
  assert.deepEqual(sample(0, 0.25, 0.5), { face: 1, point: [0.25, 0.25, 0], normal: [0, 0, 1] })
  assert.equal(sample(0.24999, 0, 0).face, 1)
  assert.equal(sample(0.25, 0, 0).face, 2)
  const masked = modeling.surfaceSampler(mesh, (_a, _b, _c, i) => (i === 2 ? 1 : 0))
  assert.equal(masked(0, 0, 0).face, 2)
  assert.throws(() => sample(1, 0, 0), RangeError)
  assert.throws(() => modeling.surfaceSampler(mesh, () => 0), RangeError)
  assert.throws(() => modeling.surfaceSampler(mesh, () => -1), RangeError)
  assert.throws(
    () => modeling.surfaceSampler({ ...mesh, indices: Uint32Array.of(0, 1, 99) }),
    RangeError,
  )
})

test('modeling | the giraffe declaration is self-contained and neither design imports a sibling example', () => {
  const code = (file: string) =>
    readFileSync(new URL('../examples/procedural-modeling/' + file + '.ts', import.meta.url), 'utf8')
  const imports = (file: string) =>
    Array.from(code(file).matchAll(/\bfrom\s+['"]([^'"]+)['"]/g), (match) => match[1])
  assert.deepEqual(imports('castella/design').sort(), [
    'everlight-engine/animation',
    'everlight-engine/modeling',
    'everlight-engine/operation',
    'everlight-engine/progressive',
    'zod',
  ])
  for (const part of ['design', 'wheels', 'frame', 'power', 'body', 'fixtures', 'upholstery']) {
    for (const dependency of imports('motorcycle/' + part))
      assert.match(dependency, /^(?:everlight-engine\/|\.\/)/)
  }
})
