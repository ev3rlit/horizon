import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileScatter } from '../src/features/scatter'
import {
  alignedStart,
  blendMaterial,
  createClipmap,
  mapRing,
  morph,
  ownedSites,
  sparseTable,
  stampNeighbors,
  texturePage,
  tileSample,
  updateStrips,
} from '../src/far/space'
test('T4 toroidal writes match the set difference, with and without wrap, and never write twice', () => {
  for (const [dx, dz, expected] of [
    [0, 0, 0],
    [1, 0, 257],
    [1, 1, 513],
    [2, 2, 1024],
    [257, 0, 66049],
  ]) {
    const strips = updateStrips(257, [-192, -100], [-192 + dx, -100 + dz])
    const written = new Set<number>()
    let count = 0
    for (const s of strips)
      for (let z = s.z; z < s.z + s.height; z++)
        for (let x = s.x; x < s.x + s.width; x++) {
          written.add(mapRing(x, z, 257))
          count++
        }
    assert.equal(count, expected)
    assert.equal(written.size, count)
  }
  assert.equal(alignedStart(0.6, 0, 0.1, 256), -122)
  const grid = createClipmap({ quads: 256, stepM: 1, levels: 1 }, (x, z) => x + z)
  assert.equal(grid.update(0, 0), 66049)
  assert.equal(grid.update(0, 0), 0)
  assert.equal(grid.update(-1, -1), 1024)
  assert.equal(
    grid.update(-1, -1, [
      { x: -1, z: -1, width: 2, height: 2 },
      { x: 0, z: 0, width: 2, height: 2 },
    ]),
    7,
  )
})
test('T4 signed shifts and teleports preserve multi-level heights and welded boundaries, without overlapping triangles', () => {
  const q = 16,
    levels = 4,
    n = q + 1
  for (const field of [
    (x: number, z: number) => x * Math.sin(z),
    (x: number, z: number) => x * x - z * z,
  ]) {
    const create = () => createClipmap({ quads: q, stepM: 0.125, levels }, field)
    const clip = create()
    for (const [x, z] of [
      [0, 0],
      [-1, -1],
      [-37.8, 10],
      [2.5, -2.25],
    ]) {
      clip.update(x, z)
      const reference = create()
      reference.update(x, z)
      for (const r of clip.rings) {
        assert.deepEqual(r.data, reference.rings[r.level].data)
        if (!r.level) continue
        const child = clip.rings[r.level - 1]
        for (let i = 0; i <= q; i += 2) {
          assert.equal(
            clip.vertex(r.level - 1, child.x + i, child.z),
            clip.vertex(r.level, (child.x + i) / 2, child.z / 2),
          )
          if (i)
            assert.equal(
              clip.vertex(r.level - 1, child.x + i - 1, child.z),
              0.5 *
                (clip.vertex(r.level - 1, child.x + i, child.z) +
                  clip.vertex(r.level - 1, child.x + i - 2, child.z)),
            )
        }
      }
      const mesh = clip.mesh('bed')
      assert.ok(mesh.normals.every(Number.isFinite))
      assert.equal(mesh.positions.length, n * n * levels * 3)
      let area = 0
      const pos = mesh.positions
      for (let k = 0; k < mesh.indices.length; k += 3) {
        const [a, b, c] = mesh.indices.subarray(k, k + 3).map((i) => i * 3)
        const width =
          (pos[b + 2] - pos[a + 2]) * (pos[c] - pos[a]) - (pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2])
        assert.ok(width > 0)
        area += width * 0.5
        const cx = (pos[a] + pos[b] + pos[c]) / 3,
          cz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3
        assert.ok(Math.abs(clip.height(cx, cz) - (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3) < 0.0005)
      }
      assert.equal(area, (q * 0.125 * 2 ** (levels - 1)) ** 2)
    }
  }
  assert.deepEqual(morph([0, 0, 0], [2, 0, 0], 0.5, 0.25), {
    position: [1, 0, 0],
    previous: [0.5, 0, 0],
  })
})
test('failed edits never publish partial windows', () => {
  let invalid = false
  const c = createClipmap({ quads: 16, stepM: 1, levels: 3 }, (x, z) =>
    invalid && x === 1 && z === 1 ? NaN : x + z,
  )
  c.update(0, 0)
  const copy = structuredClone(c.rings)
  invalid = true
  assert.throws(() => c.update(2, 2, [{ x: 0, z: 0, width: 2, height: 2 }]))
  assert.deepEqual(c.rings, copy)
})
test('sparse texture generation checks, certified empty tile and cross-tile halo', () => {
  const field = (x: number, z: number) => 2 * x + z
  const table = sparseTable(4, 1, [
    texturePage([0, -1, 0], { index: 1, generation: 3 }, 4, 1, field),
    texturePage([1, -1, 0], { index: 2, generation: 2 }, 4, 1, field),
    { address: [0, 1, 0], empty: true },
  ])
  assert.equal(table.lookup(-0.25, 0.75, 0, 1, () => 3)?.value, 0.25)
  assert.equal(table.lookup(-0.25, 0.75, 0, 1, () => 2)?.level, 1)
  assert.equal(
    table.lookup(-0.25, 0.75, 0, 1, () => 1),
    null,
  )
  assert.equal(table.lookup(4, 0.5, 0, 1, () => 1)?.empty, true)
})
test('all channels use one absolute transform and smooth weights', () => {
  const taps = tileSample(-0.01, 0.6, 45)
  assert.ok(Math.abs(taps.reduce((s, t) => s + t.weight, 0) - 1) < 1e-9)
  for (const tap of taps) assert.equal(Math.hypot(...tap.normal(1, 0)), 1)
  const a = stampNeighbors(-1e-9, 0.25, 17),
    b = stampNeighbors(1e-9, 0.25, 17)
  assert.ok(a.length > 0)
  assert.deepEqual(a, b)
  assert.deepEqual(blendMaterial(1.5, [1, 2, 3]), [0.5, 0.5, 0])
})
test('a dense vegetation core splits before the operation limit and retains owned birth ids', () => {
  const plan = compileScatter({
    id: 'pine',
    mesh: 'pine',
    surface: 'bark',
    seed: 28,
    revision: 1,
    spacing: 0.25,
    density: 0.001,
  })
  assert.ok(plan.ok)
  const sources = { ground: { height: () => 0, normal: () => [0, 1, 0] as const } }
  const a = ownedSites(plan.value, { minX: 0, minZ: 0, maxX: 128, maxZ: 128 }, sources)
  assert.equal(a.splits, 1)
  const ids: string[] = []
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const b = ownedSites(
        plan.value,
        { minX: i * 32, minZ: j * 32, maxX: i * 32 + 32, maxZ: j * 32 + 32 },
        sources,
      )
      ids.push(...b.sites.map((s) => s.id))
    }
  assert.ok(ids.length > 0)
  assert.deepEqual(
    ids.sort(),
    a.sites.map((s) => s.id),
  )
})
