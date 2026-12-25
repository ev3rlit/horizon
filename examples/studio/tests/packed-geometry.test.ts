import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  absent,
  checkPayload,
  packGeometry,
  readDirectory,
  readHeader,
  type PackedPage,
} from '../../../src/three/virtual/packed'
import { PackedStream, rankRequests, openDirectory } from '../../../src/three/virtual/stream'
import { checksum } from '../../../src/three/virtual/archive'
import { rangeSource, type ReadRange } from '../../../src/three/virtual/residency'

const data = readFileSync('examples/studio/assets/virtual/crags.avg')
const layout = readDirectory(data)
const read: ReadRange = async (o, n) => data.slice(o, o + n)
test('Electron file ranges with status 200 do not cache the first 24 bytes as a complete file', async (t) => {
  const url = 'file:///dist/assets/crags.avg'
  const fetch = t.mock.method(globalThis, 'fetch', async (name: string, options: RequestInit) => {
    assert.equal(name, url)
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(new Headers(options.headers).get('Range')!)!
    const response = new Response(Uint8Array.from(data.subarray(Number(a), Number(b) + 1)))
    Object.defineProperty(response, 'url', { value: url })
    return response
  })
  const source = rangeSource(url),
    signal = new AbortController().signal
  const directory = await openDirectory(source, signal)
  const page = directory.pages.at(-1)!
  checkPayload(page, await source(page.offset, page.size, signal))
  assert.equal(fetch.mock.callCount(), 3)
})
const score = (...ids: number[]) => {
  const s = new Uint32Array(layout.pages.length)
  ids.forEach((id, i) => (s[id] = 3000 + i))
  return s
}
test('AVG stores each complete hierarchy, with an independently decodable leaf for every source face', () => {
  const models = [
    ['crags', 64491],
    ['coast_land_rocks_02', 1291146],
    ['coastal_cliff_04', 1537926],
  ] as const
  for (const [name, faces] of models) {
    const bin = readFileSync('examples/studio/assets/virtual/' + name + '.avg')
    const dir = readDirectory(bin)
    assert.equal(dir.bytes, bin.length)
    let leaves = 0
    for (const v of dir.variants) {
      let triangles = 0
      for (let i = v.first; i < v.first + v.length; i++) {
        const p = dir.pages[i]
        const w = checkPayload(p, bin.subarray(p.offset, p.offset + p.size))
        for (const [j, child] of p.children.entries()) {
          if (child === absent) triangles += w[j + 1] & 255
          else assert.ok(child > i && dir.ranks[child] > dir.ranks[i] && dir.parents[child].includes(i))
        }
      }
      assert.equal(triangles, v.faces)
      leaves += triangles
    }
    assert.equal(leaves, faces)
    assert.ok(dir.parents.some((g) => g.length > 1))
    assert.ok(dir.roots.length < dir.pages.length / 4)
  }
})
test('packed vertices, orientation and duplicate seam positions survive random access', () => {
  const position = new Float32Array([
    -0.5, 0.125, 0.456, 0.4, -0.3, 0.35, 0, -0.1, -0.3, -0.5, 0.125, 0.456,
  ])
  const normal = new Float32Array([0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0])
  const uv = new Float32Array([0, 0.5, 1, 0, 0.2, 0.1, 0.77, 0.83])
  const two = new Uint32Array([0, 2, 1, 3, 1, 2])
  const bytes = packGeometry({ position, normal, uv }, [two])
  const page: PackedPage = {
    offset: 0,
    size: bytes.length,
    hash: checksum(bytes),
    children: [absent],
    start: 0,
    sphere: [0, 0, 0, 1],
    error: 0,
  }
  const w = checkPayload(page, bytes)
  for (let i = 0; i < two.length; i++) {
    const id = (w[2 + Math.floor(i / 3)] >>> (10 * (i % 3))) & 1023
    const j = w[0] + 4 * id
    const values = [w[j] & 65535, w[j] >>> 16, w[j + 1]].map((q) => q / 65535 - 0.5)
    for (let a = 0; a < 3; a++) assert.ok(Math.abs(values[a] - position[two[i] * 3 + a]) <= 0.5 / 65535)
    assert.ok(Math.abs((w[j + 3] & 65535) / 65535 - uv[two[i] * 2]) <= 0.5 / 65535)
  }
  assert.equal(w[w[0]], w[w[0] + 12])
  w[2] = 0x3fffffff
  assert.throws(() => checkPayload({ ...page, hash: checksum(bytes) }, bytes), /packed corner/)
  assert.throws(() => readHeader(bytes))
  const stale = Buffer.from(data)
  stale[80] ^= 1
  assert.throws(() => readDirectory(stale), /checksum/)
})
test('page admission preserves the prerequisite closure for every budget, even at equal scores', () => {
  const all = new Uint32Array(layout.pages.length).fill(1)
  const joins = layout.parents.map((a, i) => (a.length > 1 ? i : -1)).filter((i) => i >= 0)
  for (const scores of [all, score(...joins)]) {
    for (let count = 0; count < 255; count++) {
      const ids = rankRequests(layout, scores, count, new Set())
      assert.ok(ids.length <= count)
      const active = new Set(layout.roots)
      for (const id of ids) {
        assert.ok(layout.parents[id].every((p) => active.has(p)))
        active.add(id)
      }
    }
  }
  const p = layout.parents[joins[0]].find((x) => !layout.roots.includes(x))!
  assert.ok(!rankRequests(layout, all, 256, new Set([p])).includes(joins[0]))
})
test('a late block cannot overwrite a reused GPU slot, and disposal stops uploads', async () => {
  const signal = new AbortController().signal
  const dir = await openDirectory(read, signal)
  const waiting = new Map<number, () => void>()
  const received: number[] = []
  const stream = new PackedStream(
    dir,
    async (o, n, signal) => {
      if (o !== dir.pages[dir.roots[0]].offset) await new Promise<void>((done) => waiting.set(o, done))
      return read(o, n, signal)
    },
    1,
    1,
    (slot, words) => {
      received.push(slot)
      assert.ok(slot + words.length <= stream.maxWords)
    },
    () => {},
  )
  await stream.ready
  const [a, b, c] = dir.variants.map((v) => v.first + 1)
  const finish = (id: number) => waiting.get(dir.pages[id].offset)!()
  stream.request(score(a))
  stream.request(score(b))
  finish(b)
  await stream.idle()
  finish(a)
  await new Promise<void>((done) => setImmediate(done))
  assert.equal(stream.addresses[a], absent)
  assert.notEqual(stream.addresses[b], absent)
  stream.request(score(c))
  finish(c)
  await stream.idle()
  assert.equal(stream.stats.resident, 1)
  assert.equal(stream.stats.evictions, 1)
  assert.equal(stream.stats.cancelled, 1)
  assert.equal(stream.addresses[b], absent)
  assert.equal(received.at(-1), received.at(-2))
  stream.request(score(a))
  stream.dispose()
  finish(a)
  await new Promise<void>((done) => setImmediate(done))
  assert.equal(received.length, dir.roots.length + 2)
})
test('range coalescing never publishes a damaged page, nor discards a pinned root', async () => {
  const page = layout.pages[1]
  const stream = new PackedStream(
    layout,
    async (o, n, s) => {
      const b = Uint8Array.from(await read(o, n, s))
      if (o <= page.offset && o + n > page.offset) b[page.offset - o] ^= 12
      return b
    },
    256,
    4,
    () => {},
    () => {},
  )
  await stream.ready
  stream.request(new Uint32Array(layout.pages.length).fill(1))
  await stream.idle()
  assert.equal(stream.stats.failed, 1)
  assert.equal(stream.addresses[1], absent)
  assert.ok(layout.roots.every((id) => stream.addresses[id] !== absent))
  assert.ok(stream.stats.requests < layout.pages.length / 3)
  assert.equal(stream.stats.received, data.length - readHeader(data).words * 4)
  stream.dispose()
})
