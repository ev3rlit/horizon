import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import {
  parseWorld,
  decodeElevation,
  generateParts,
  surfaceAt,
} from '../../../packages/engine/src/index'
import {
  buildTerrainPlan,
  terrainInput,
  terrainPageFaces,
  type Region,
} from '../../../src/three/virtual/terrain-plan'
import { terrainPool } from '../../../src/three/virtual/terrain'

const cells = Number(process.env.TERRAIN_TEST_CELLS ?? 128)
async function survey(name: string) {
  const world = parseWorld(readFileSync('examples/studio/worlds/' + name + '.json', 'utf8'))
  const id = world.terrain.elevation!.id
  const grid = await decodeElevation(id, readFileSync('examples/studio/worlds/relief/' + id + '.r16.gz'))
  const ring = await decodeElevation(
    id + '-surround',
    readFileSync('examples/studio/worlds/relief/surround/' + id + '.r16.gz'),
  )
  const { terrain } = generateParts(
    { world, changes: { terrain: true, noise: false, sections: false, plants: false, rocks: false } },
    cells,
    grid,
    ring,
  )
  return { world, terrain: terrain! }
}

// Reconstruct an oriented outline independently of the builder. The fine
// triangles must form the same boundary as each coarse cut. A source face
// spanning the water line must be present verbatim, with the same winding.
function outline(p: Float32Array, page: Region, cut: Uint16Array, level?: number) {
  const border = new Set<number>()
  const shore: number[] = []
  const n = page.ids.length
  for (let k = 0; k < cut.length; k += 3) {
    const a = cut[k],
      b = cut[k + 1],
      c = cut[k + 2]
    const i = page.ids[a] * 3,
      j = page.ids[b] * 3,
      l = page.ids[c] * 3
    const y = (p[j + 2] - p[i + 2]) * (p[l] - p[i]) - (p[j] - p[i]) * (p[l + 2] - p[i + 2])
    if (!(y > 0)) assert.fail('Terrain orientation or zero area')
    for (let d = 0; d < 3; d++) {
      const from = cut[k + d],
        to = cut[k + ((d + 1) % 3)]
      if (!border.delete(to * n + from)) {
        if (border.has(from * n + to)) assert.fail('Duplicate oriented edge')
        border.add(from * n + to)
      }
    }
    if (
      level !== undefined &&
      Math.min(p[i + 1], p[j + 1], p[l + 1]) <= level + 0.45 &&
      Math.max(p[i + 1], p[j + 1], p[l + 1]) >= level - 0.45
    )
      shore.push(Math.min((a * n + b) * n + c, (b * n + c) * n + a, (c * n + a) * n + b))
  }
  return { border, shore: shore.sort((a, b) => a - b) }
}
function allFaces(indices: Uint32Array, vertexCount: number) {
  // Three distinct 21-bit IDs cannot be represented as one safe Number.
  // Link each face by its first vertex to verify exact multiset membership.
  const head = new Int32Array(vertexCount).fill(-1),
    next = new Int32Array(indices.length / 3),
    seen = new Uint8Array(indices.length / 3)
  for (let j = 0; j < indices.length; j += 3) {
    next[j / 3] = head[indices[j]]
    head[indices[j]] = j / 3
  }
  return {
    use(a: number, b: number, c: number) {
      for (let k = head[a]; k >= 0; k = next[k]) {
        if (!seen[k] && indices[k * 3 + 1] === b && indices[k * 3 + 2] === c) {
          seen[k] = 1
          return
        }
      }
      assert.fail('Missing, duplicate or reversed source triangle')
    },
    complete() {
      assert.ok(!seen.includes(0))
    },
  }
}
function topCamera() {
  const camera = new T.PerspectiveCamera(93, 1, 0.1, 140000)
  camera.position.set(0, 65000, 0.1)
  camera.lookAt(0, 0, 0)
  return camera
}
for (const name of ['08-romsdalen', '07-jungfrau']) {
  test(name + ' · every terrain triangle, seam, page budget and camera projection', async () => {
    const { world, terrain } = await survey(name)
    const heights = () => world.bookmarks!.map((b) => surfaceAt(terrain, b.eye[0], b.eye[2]))
    const before = heights()
    const input = terrainInput(terrain, world.water?.level)
    const pages = await buildTerrainPlan(input)
    const outer = pages.filter((p) => p.outer)
    assert.ok(outer.length > 1 && outer.some((p) => p.cuts[0].length < p.cuts[2].length))
    const { positions, indices } = input
    const faces = allFaces(indices, positions.length / 3)
    let wet = 0
    for (const page of pages) {
      const [low, mid, high] = page.cuts
      assert.ok(
        high.length <= terrainPageFaces * 3 && low.length <= mid.length && mid.length <= high.length,
      )
      assert.ok(page.errors[0] >= page.errors[1] && page.errors[1] >= 0)
      const ref = outline(positions, page, high, input.water)
      wet += ref.shore.length
      assert.deepEqual(outline(positions, page, low, input.water), ref)
      assert.deepEqual(outline(positions, page, mid, input.water), ref)
      for (let i = 0; i < high.length; i += 3)
        faces.use(page.ids[high[i]], page.ids[high[i + 1]], page.ids[high[i + 2]])
    }
    faces.complete()
    if (world.water) assert.ok(wet > 0)
    const source = new T.BufferGeometry()
    source.setAttribute('position', new T.BufferAttribute(positions, 3))
    source.setAttribute(
      'sourceId',
      new T.BufferAttribute(
        Float32Array.from({ length: positions.length / 3 }, (_, i) => i),
        1,
      ),
    )
    source.setIndex(new T.BufferAttribute(indices, 1))
    source.computeVertexNormals()
    const origin = new T.Vector3()
    const top = topCamera()
    const pool = terrainPool(source, pages, { pages: pages.length, pixelError: 0, uploads: 4 })
    pool.update(top, 520, origin, true)
    assert.equal(pool.stats.visible, pages.length)
    assert.equal(pool.stats.triangles, indices.length / 3)
    const marker = pool.geometry.getAttribute('sourceId')
    const draw = pool.geometry.index!.array
    const rendered = allFaces(indices, positions.length / 3)
    for (let i = 0; i < indices.length; i += 3)
      rendered.use(marker.getX(draw[i]), marker.getX(draw[i + 1]), marker.getX(draw[i + 2]))
    rendered.complete()
    pool.geometry.dispose()

    const zero = terrainPool(source, pages, { pages: 0, pixelError: 0, uploads: 1 })
    zero.update(top, 520, origin)
    assert.equal(zero.stats.triangles, zero.stats.rootFaces)
    assert.equal(zero.stats.resident, 0)
    assert.equal(zero.stats.visible, pages.length)
    assert.equal(zero.stats.pending, 0)
    zero.geometry.dispose()

    const small = terrainPool(source, pages, { pages: 9, pixelError: 0, uploads: 2 }, world.water?.level)
    const fixed = small.stats.bytes
    small.update(top, 520, origin)
    assert.equal(small.stats.resident, 2)
    assert.equal(small.stats.pending, 7)
    assert.equal(small.stats.visible, small.stats.coarse + small.stats.middle + small.stats.fine)
    for (let i = 0; i < 4; i++) small.update(top, 520, origin)
    assert.equal(small.stats.resident, 9)
    assert.equal(small.stats.pending, 0)
    const buffers = [small.geometry.index!, ...Object.values(small.geometry.attributes)]
    const versions = buffers.map((b) => {
      if (!(b instanceof T.BufferAttribute)) assert.fail('Unexpected interleaved page')
      assert.notEqual(b.usage, T.DynamicDrawUsage, 'Unconditional upload on every pass')
      return b.version
    })
    const writes = small.stats.uploaded
    small.update(top, 520, origin)
    assert.equal(small.stats.uploaded, writes)
    assert.deepEqual(
      buffers.map((b) => (b as T.BufferAttribute).version),
      versions,
    )
    const eye = new T.Vector3(...world.bookmarks![0].eye)
    const target = new T.Vector3(...world.bookmarks![0].target)
    const view = new T.PerspectiveCamera(47, 2.4, 0.1, 90000)
    view.position.copy(eye)
    view.lookAt(target)
    small.update(view, 800, origin, true)
    assert.equal(small.stats.bytes, fixed)
    assert.equal(small.stats.resident, 9)
    assert.ok(small.stats.evictions > 0)
    assert.ok(small.stats.uploaded > writes)
    assert.ok(buffers.every((b, i) => (b as T.BufferAttribute).version > versions[i]))
    const count = small.geometry.drawRange.count
    const prior = small.geometry.index!.array.slice(0, count)
    origin.set(4096, 1024, -8192)
    view.position.copy(eye).sub(origin)
    view.lookAt(target.clone().sub(origin))
    small.update(view, 800, origin, true)
    assert.equal(small.geometry.drawRange.count, count)
    assert.deepEqual(small.geometry.index!.array.slice(0, count), prior)
    small.geometry.dispose()
    const levels = terrainPool(
      source,
      pages,
      { pages: pages.length, pixelError: 1, uploads: 1 },
      world.water?.level,
    )
    const measurements = []
    for (const fov of [38, 67]) {
      view.fov = fov
      view.updateProjectionMatrix()
      let previous = 0
      for (const height of [360, 720, 1440]) {
        levels.update(view, height, origin, true)
        const { triangles, maxError, pressure } = levels.stats
        assert.ok(triangles >= previous && maxError <= 1.000001 && pressure === 0)
        previous = triangles
        measurements.push({ fov, height, triangles, maxError: +maxError.toFixed(4) })
      }
    }
    if (world.water) {
      // A view looking down at the mirror plane must retain mountains
      // above the unreflected frustum as well.
      view.fov = 20
      view.updateProjectionMatrix()
      view.lookAt(view.position.clone().add(new T.Vector3(0, -0.45, -1)))
      levels.update(view, 520, origin, true)
      assert.ok(levels.stats.reflected > 0)
    }
    console.log({
      name,
      wet,
      regions: pages.length,
      outer: outer.length,
      sourceFaces: indices.length / 3,
      measurements,
    })
    levels.geometry.dispose()
    source.dispose()
    assert.deepEqual(heights(), before)
  })
}
