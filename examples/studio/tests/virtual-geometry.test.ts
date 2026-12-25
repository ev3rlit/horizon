import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import { readCrags } from '../../../src/three/crags'
import { parseWorld } from '../../../packages/engine/src/world'
import { materialKey, sceneKey } from '../../../src/three/scene-key'
import {
  checksum,
  decodePage,
  maxVertices,
  maxTriangles,
  validateArchive,
  type Archive,
  type Cluster,
} from '../../../src/three/virtual/archive'
import { PageCache, rangeSource, type ReadRange } from '../../../src/three/virtual/residency'
import { buildCut, selectCut, predictEye } from '../../../src/three/virtual/selection'

const data = Uint8Array.from(readFileSync('examples/studio/assets/alpine/crags.bin'))
const scans = readCrags(data.buffer)
const archive: Archive = JSON.parse(readFileSync('examples/studio/assets/alpine/crags.vg.json', 'utf8'))
const bytes = Uint8Array.from(readFileSync('examples/studio/assets/alpine/crags.vg.bin'))
const owners = validateArchive(archive, data)
const read: ReadRange = async (offset, size) => bytes.slice(offset, offset + size)
const decode = (id: number) => {
  const page = archive.pages[id]
  return decodePage(page, bytes.subarray(page.offset, page.offset + page.size), owners.get(id)!)
}
function oriented(triangles: ArrayLike<number>) {
  const result: number[] = []
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i],
      b = triangles[i + 1],
      c = triangles[i + 2]
    const pack = (a: number, b: number, c: number) => (a * 65536 + b) * 65536 + c
    result.push(Math.min(pack(a, b, c), pack(b, c, a), pack(c, a, b)))
  }
  return result.sort((a, b) => a - b)
}
// Every internal directed edge cancels with its opposite. Fold split UVs
// by position so the check catches both T-junctions and open seams.
function boundary(clusters: Cluster[], pos: T.BufferAttribute | T.InterleavedBufferAttribute) {
  const edges = new Map<string, number>()
  const key = (v: number) => [pos.getX(v), pos.getY(v), pos.getZ(v)].join(',')
  for (const { indices } of clusters)
    for (let t = 0; t < indices.length; t += 3)
      for (let i = 0; i < 3; i++) {
        const a = key(indices[t + i]),
          b = key(indices[t + ((i + 1) % 3)])
        if (a === b) continue
        const edge = a < b ? a + '|' + b : b + '|' + a
        edges.set(edge, (edges.get(edge) ?? 0) + (a < b ? 1 : -1))
      }
  return [...edges.entries()].filter(([, n]) => n).sort()
}
test('all 15 scan DAGs preserve winding, triangle multiplicity and each replacement boundary', () => {
  assert.equal(archive.bytes, bytes.byteLength)
  assert.equal(archive.variants.length, scans.variants)
  const rawIndexBytes = archive.pages.reduce(
    (sum, _, id) => sum + decode(id).reduce((n, c) => n + c.indices.byteLength, 0),
    0,
  )
  assert.ok(
    bytes.byteLength + readFileSync('examples/studio/assets/alpine/crags.vg.json').byteLength <
      rawIndexBytes,
  )
  let splitDependencies = 0
  for (const [vi, model] of archive.variants.entries()) {
    const scan = scans.shapes[scans.variants * 3 + vi],
      pos = scan.attributes.position
    assert.equal(pos.count, model.vertices)
    const active = new Map<number, Cluster>(),
      parents = new Map<number, number>()
    const insert = (id: number) => {
      const clusters = decode(id)
      for (const [j, c] of clusters.entries()) {
        assert.ok(c.indices.length <= maxTriangles * 3 && new Set(c.indices).size <= maxVertices)
        for (const v of c.indices)
          assert.ok(
            Math.hypot(
              pos.getX(v) - c.center[0],
              pos.getY(v) - c.center[1],
              pos.getZ(v) - c.center[2],
            ) <= c.radius,
          )
        const k = archive.pages[id].start + j
        assert.ok(!active.has(k))
        active.set(k, c)
        parents.set(k, id)
      }
      return clusters
    }
    insert(model.root)
    for (const group of model.groups) {
      const from = group.parents.map((id) => active.get(id)!)
      if (new Set(group.parents.map((id) => parents.get(id))).size > 1) splitDependencies++
      group.parents.forEach((id) => assert.ok(active.delete(id)))
      const to = insert(group.page)
      assert.deepEqual(boundary(from, pos), boundary(to, pos), 'changed boundary on ' + group.page)
    }
    assert.deepEqual(
      oriented([...active.values()].flatMap((c) => Array.from(c.indices))),
      oriented(scan.index!.array),
    )
    const rebuilt = buildCut(scan, active)
    assert.equal(rebuilt.index!.count, scan.index!.count)
    for (const key of ['position', 'normal', 'uv']) {
      const source = scan.attributes[key],
        built = rebuilt.attributes[key]
      let j = 0
      for (const c of active.values())
        for (const v of c.indices) {
          const i = rebuilt.index!.getX(j++)
          for (let k = 0; k < source.itemSize; k++)
            assert.equal(source.array[v * source.itemSize + k], built.array[i * built.itemSize + k])
        }
    }
    rebuilt.dispose()
  }
  assert.ok(splitDependencies > 0)
})
test('page and DAG validation rejects damaged geometry, stale dictionaries and double consumption', () => {
  const p = archive.pages[0],
    chunk = bytes.slice(p.offset, p.offset + p.size)
  chunk[0] ^= 32
  assert.throws(() => decodePage(p, chunk, 10000))
  chunk[0] = 255
  assert.throws(() => decodePage({ ...p, hash: checksum(chunk) }, chunk, 10000))
  const shifted = structuredClone(archive)
  shifted.variants.reverse()
  assert.throws(() => validateArchive(shifted, data), /root prefix/)
  const bad = structuredClone(archive)
  bad.variants[0].groups[0].parents.push(bad.variants[0].groups[0].parents[0])
  assert.throws(() => validateArchive(bad, data))
  assert.throws(() => validateArchive(archive, new Uint8Array(1)))
})
test('roots always cover the surface, partial cuts converge and high resolution requests finer triangles', async () => {
  const cache = new PageCache(archive, owners, read, 256, 2, () => {})
  await cache.ready
  const m = archive.variants[0],
    matrix = new T.Matrix4(),
    eye = new T.Vector3(0, 0, 4)
  const draw = (focal: number) => {
    cache.begin()
    const cut = selectCut(cache, m, matrix, eye, 1, focal)
    cache.end()
    return [...cut.active.values()].reduce((sum, c) => sum + c.indices.length, 0)
  }
  let prev = draw(1e5)
  assert.ok(prev > 0)
  const full = scans.shapes[3 * scans.variants].index!.count
  assert.ok(prev < full)
  for (let i = 0; i < 25 && cache.stats.pending; i++) {
    assert.ok(cache.stats.pending <= 2)
    await cache.idle()
    const next = draw(1e5)
    assert.ok(next >= prev && next <= full)
    prev = next
  }
  assert.equal(prev, full)
  const sizes = [1, 50, 100, 200, 500, 1000, 3000].map(draw)
  assert.ok(new Set(sizes).size >= 3)
  assert.deepEqual(
    sizes,
    sizes.toSorted((a, b) => a - b),
  )
  cache.dispose()
  assert.equal(cache.stats.bytes, 0)
})
test('late reads after a camera cut or disposal cannot displace the current resident', async () => {
  const resolve = new Map<number, () => void>()
  let notified = 0
  const cache = new PageCache(
    archive,
    owners,
    async (off, n, sig) => {
      if (off) await new Promise<void>((done) => resolve.set(off, done))
      return read(off, n, sig)
    },
    1,
    1,
    () => notified++,
  )
  await cache.ready
  const [a, b, c] = archive.variants[0].groups.map((g) => g.page)
  const ask = (i: number) => {
    cache.begin()
    const available = cache.page(i, 2)
    cache.end()
    return available
  }
  const resume = (i: number) => resolve.get(archive.pages[i].offset)!()
  ask(a)
  const stale = cache.idle()
  ask(b)
  resume(b)
  await cache.idle()
  resume(a)
  await stale
  assert.equal(cache.stats.cancelled, 1)
  assert.equal(notified, 1)
  assert.ok(ask(b))
  assert.equal(cache.stats.resident, 1)
  ask(c)
  const other = cache.idle()
  assert.equal(cache.stats.evictions, 1)
  cache.dispose()
  resume(c)
  await other
  assert.equal(notified, 1)
  assert.equal(cache.stats.resident, 0)
})
test('corrupt detail keeps its parent and never loops on an invalid page', async () => {
  const cache = new PageCache(
    archive,
    owners,
    async (o, s, signal) => (o ? new Uint8Array(s) : read(o, s, signal)),
    4,
    2,
    () => {},
  )
  await cache.ready
  const m = archive.variants[0]
  const draw = () => {
    cache.begin()
    const cut = selectCut(cache, m, new T.Matrix4(), new T.Vector3(), 1, 500)
    cache.end()
    return cut
  }
  const root = draw()
  await cache.idle()
  assert.equal(draw().key, root.key)
  assert.ok(cache.stats.failed > 0)
  cache.dispose()
})
test('HTTP Range validates both offset and length, and reuses a complete response', async (t) => {
  const sig = new AbortController().signal
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(new Uint8Array([1, 2, 3, 4])),
  )
  const get = rangeSource('http://localhost/test', 4)
  assert.deepEqual([...(await get(1, 2, sig))], [2, 3])
  assert.deepEqual([...(await get(3, 1, sig))], [4])
  assert.equal(fetch.mock.callCount(), 1)
  fetch.mock.mockImplementation(
    async () =>
      new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'Content-Range': 'bytes 0-1/4' } }),
  )
  await assert.rejects(rangeSource('http://localhost/test', 4)(2, 2, sig))
  assert.deepEqual([...(await rangeSource('http://localhost/test', 4)(0, 2, sig))], [1, 2])
})
test('virtual geometry settings require scans and a screen error and rebuild the GPU stage', () => {
  const w = parseWorld(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  const set = (options: object, error?: number) =>
    parseWorld(
      JSON.stringify({ ...w, render: { ...w.render, rockPixelError: error, virtualGeometry: options } }),
    )
  const v = set({}, 1.4)
  assert.equal(v.render.virtualGeometry?.raster, 'hardware')
  assert.notEqual(sceneKey(v), sceneKey(w))
  assert.notEqual(materialKey(v), materialKey(w))
  assert.throws(() => set({}))
  for (const o of [
    { pages: -1 },
    { pages: 513 },
    { reads: 0 },
    { reads: 1.5 },
    { raster: 'bad' },
    { debug: 'yes' },
  ])
    assert.throws(() => set(o, 1))
})
test('motion predicts a bounded future eye, seeks reset it and visible pages win a tight budget', async () => {
  const prev = new T.Vector3(NaN, NaN, NaN),
    eye = new T.Vector3(1, 0, 0),
    ahead = new T.Vector3()
  assert.equal(predictEye(eye, prev, ahead), false)
  assert.equal(predictEye(eye.setX(1.5), prev, ahead), true)
  assert.equal(ahead.x, 3.5)
  assert.equal(predictEye(eye.setX(3), prev, ahead), true)
  assert.equal(ahead.x, 6)
  assert.equal(predictEye(eye.setX(50), prev, ahead), false)
  assert.equal(predictEye(eye, prev, ahead), false)
  const cache = new PageCache(archive, owners, read, 1, 1, () => {})
  await cache.ready
  const demand = (variant: number, hint: boolean) =>
    selectCut(
      cache,
      archive.variants[variant],
      new T.Matrix4(),
      new T.Vector3(0, 0, 3),
      1,
      hint ? 1e6 : 1e4,
      hint,
    )
  cache.begin()
  demand(0, true)
  demand(1, false)
  cache.end()
  await cache.idle()
  cache.begin()
  assert.equal(demand(0, true).key, '')
  assert.notEqual(demand(1, false).key, '')
  cache.end()
  cache.begin()
  demand(0, true)
  cache.end()
  await cache.idle()
  cache.begin()
  assert.notEqual(demand(0, false).key, '')
  cache.end()
  cache.dispose()
})
