import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseWorld,
  serializeWorld,
  surfaceAt,
  terrainMesh,
  scatter,
  generate,
  evaluate,
  compile,
  quality,
  type Vec3,
} from '../packages/engine/src/index'

const read = (file: string) =>
  parseWorld(readFileSync('examples/studio/worlds/' + file + '.json', 'utf8'))
const nature = read('00-rime'),
  city = read('02-solace')

test('Surface sampling uses the same two actual triangles as the index buffer', () => {
  const mesh = {
    positions: new Float32Array([0, 10, -6, 4, 20, -6, 0, 40, 2, 4, 12, 2]),
    indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
  }
  assert.equal(surfaceAt(mesh, 0, -6), 10)
  assert.equal(surfaceAt(mesh, 4, 2), 12)
  assert.equal(surfaceAt(mesh, 1, -4), 20)
  assert.equal(surfaceAt(mesh, 2, -2), 30)
  assert.equal(surfaceAt(mesh, 3, 0), 21)
  assert.throws(() => surfaceAt(mesh, -1, 2))
  assert.throws(() => surfaceAt(mesh, 3, 3))
})

test('Rock scatter keeps stable placement identities, independent of source order', () => {
  const mesh = terrainMesh(nature, 64)
  const stones = scatter(nature, mesh)
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
  assert.equal(stones.length, 2320)
  assert.equal(new Set(stones.map((s) => s.id)).size, stones.length)
  assert.deepEqual(
    scatter({ ...nature, rocks: nature.rocks!.toReversed() }, mesh).sort(byId),
    stones.sort(byId),
  )
  for (const s of stones) {
    const [x, y, z] = s.center
    assert.ok(Math.abs(y - s.scale[1] * 0.08 - surfaceAt(mesh, x, z)) < 1e-7)
  }
  assert.notDeepEqual(stones, scatter({ ...nature, seed: nature.seed + 1 }, mesh).sort(byId))
})
test('Quality switches keep rock contacts and all generation inputs unchanged on custom grids', () => {
  const w = structuredClone(nature)
  w.render.terrainCells = 257
  const keys = geometryKeys(w)
  const original = scatter(w, terrainMesh(w, w.render.terrainCells))
  for (const mode of ['draft', 'full'] as const) {
    const next = quality(w, mode)
    assert.equal(next.render.terrainCells, w.render.terrainCells)
    assert.deepEqual(geometryKeys(next), keys)
    assert.deepEqual(scatter(next, terrainMesh(next, next.render.terrainCells)), original)
  }
})

test('Generator IDs survive v1 migration, serialization, row transforms and reordering', () => {
  const legacy = structuredClone(city)
  for (const feature of legacy.architecture.features) delete feature.id
  const doc = parseWorld(JSON.stringify(legacy))
  assert.ok(doc.architecture.features.every((f) => f.id))
  assert.deepEqual(parseWorld(serializeWorld(doc)), doc)
  const row = city.architecture.features.find((f) => f.id === 'row')!
  if (row.kind !== 'spire' || !row.repeat) throw Error('test needs a repeated spire')
  const sections = generate(city.architecture.features, city.seed)
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
  assert.equal(new Set(sections.map((s) => s.id)).size, sections.length)
  assert.deepEqual(
    generate(city.architecture.features.toReversed(), city.seed).sort(byId),
    sections.sort(byId),
  )
  const bases = Array.from({ length: row.repeat.count }, (_, i) =>
    sections.find((s) => s.id === 'row/' + i + '/0')!,
  )
  for (const [i, s] of bases.entries()) {
    assert.equal(s.generator, 'row')
    assert.ok(
      Math.abs(
        Math.hypot(s.center[0] - row.base[0], s.center[2] - row.base[2]) - i * row.repeat.spacing,
      ) < 1e-9,
    )
  }
  const low = quality(city, 'draft'),
    high = quality(city, 'full')
  assert.deepEqual(
    generate(low.architecture.features, low.seed),
    generate(high.architecture.features, high.seed),
  )
  const { render: unused, ...a } = evaluate(low, 10),
    { render: other, ...b } = evaluate(high, 10)
  assert.deepEqual(a, b)
})
test('Schema rejects colliding identities, invalid sizes and unbounded repetition with paths', () => {
  const doc = structuredClone(nature)
  doc.rocks![0].size = [2, 1]
  assert.throws(() => parseWorld(JSON.stringify(doc)), /rocks.0.size/)
  doc.architecture.features = [{ ...city.architecture.features[0], id: doc.rocks![1].id }]
  assert.throws(() => parseWorld(JSON.stringify(doc)), /rocks.1.id/)
  const bad = structuredClone(city)
  const row = bad.architecture.features.find((f) => f.id === 'row')!
  if (row.kind === 'spire') row.repeat!.count = 999
  assert.throws(() => parseWorld(JSON.stringify(bad)), /features.3.repeat.count/)
  assert.throws(() => parseWorld('{\n  "seed": ?\n}'), /JSON 2행/)
})

for (const w of [nature, read('01-boreal'), city]) {
  test(
    w.name + ' camera clears actual terrain, boulder bounds and oriented architecture at every frame',
    () => {
      const { terrain, rocks, sections } = compile(w)
      assert.ok(sections.length <= sectionBudget(w.architecture.features))
      // Precompute normalized axes once. Project camera relative to each
      // oriented section and find a separating axis outside the near plane.
      const axes = sections.map((s) =>
        [s.x, s.y, s.z].map((axis) => {
          const length = Math.hypot(...axis)
          return { dir: axis.map((x) => x / length) as Vec3, half: length / 2 }
        }),
      )
      for (let frame = 0; frame <= w.camera.at(-1)!.at * 24; frame++) {
        const [x, y, z] = evaluate(w, frame / 24).pose.eye
        assert.ok(y > surfaceAt(terrain, x, z) + 3, 'terrain at ' + frame)
        for (const {
          center: [a, b, c],
          scale,
        } of rocks) {
          const r = 0.72 * Math.max(...scale) + 2
          if ((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2 < r * r) assert.fail('boulder at ' + frame)
        }
        for (let i = 0; i < sections.length; i++) {
          const [a, b, c] = sections[i].center
          let clear = false
          for (const { dir, half } of axes[i]) {
            if (Math.abs((x - a) * dir[0] + (y - b) * dir[1] + (z - c) * dir[2]) > half + 2) {
              clear = true
              break
            }
          }
          if (!clear) assert.fail(sections[i].id + ' at ' + frame)
        }
      }
    },
  )
}

import { sectionBudget } from '../packages/engine/src/architecture'
import { geometryKeys, changedParts, generateParts } from '../packages/engine/src/compile'

test('Incremental jobs request only inputs required by changed generators', () => {
  const w = structuredClone(nature)
  w.architecture = city.architecture
  w.render.terrainCells = 96
  const before = compile(w)
  const keys = geometryKeys(w)
  function expect(expected: string[]) {
    const changes = changedParts(geometryKeys(w), keys)
    const parts = generateParts({ world: w, changes, positions: before.terrain.positions })
    assert.deepEqual(Object.keys(parts).sort(), expected)
    for (const k of ['terrain', 'rocks', 'sections', 'noise'] as const)
      assert.equal(changes[k], expected.includes(k))
    return { ...before, ...parts }
  }
  w.environment.azimuth++
  w.camera[0].fov++
  w.terrain.rock = '#AABBCC'
  assert.deepEqual(expect([]), before)
  w.rocks![0].count++
  assert.deepEqual(expect(['rocks']), compile(w))
  w.rocks![0].count--
  w.architecture = structuredClone(w.architecture)
  w.architecture.features.pop()
  assert.deepEqual(expect(['sections']), compile(w))
  w.terrain.valley++
  assert.deepEqual(expect(['rocks', 'sections', 'terrain']), compile(w))
  w.seed++
  assert.deepEqual(expect(['noise', 'rocks', 'sections', 'terrain']), compile(w))
})
