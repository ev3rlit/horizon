// Isolate layout costs. All variants are numeric column stores with the
// same stable IDs, sparse component and single-owner relation. Gameplay,
// names, compiler/linker, map maintenance and guard evaluation are excluded.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { arch, cpus, platform, release, totalmem } from 'node:os'

const sizes = [100, 1000, 10000, 100000]
const layouts = ['columns', 'chunk256', 'archetype']
const repeats = 13
const warmups = 8
const chunk = 256
function page(capacity) {
  return {
    length: 0,
    ids: new Uint32Array(capacity),
    position: new Float64Array(capacity),
    velocity: new Float64Array(capacity),
    parent: new Uint32Array(capacity),
  }
}
function allocate(kind, n) {
  const pages =
    kind === 'chunk256'
      ? Array.from({ length: Math.ceil(n / chunk) }, (_, i) => page(Math.min(chunk, n - i * chunk)))
      : kind === 'archetype'
        ? [page((3 * n) / 4), page(n / 4)]
        : [page(n)]
  const index = new Uint32Array(n)
  const sparse = new Float64Array(n / 4)
  const bucket = (id) => (kind === 'chunk256' ? id >>> 8 : kind === 'archetype' && id % 4 === 0 ? 1 : 0)
  function insert(id, p, v, owner, extra) {
    const row = pages[bucket(id)]
    const i = row.length++
    row.ids[i] = id
    index[id] = i
    row.position[i] = p
    row.velocity[i] = v
    row.parent[i] = owner
    if (id % 4 === 0) sparse[kind === 'archetype' ? i : id / 4] = extra
  }
  function remove(id) {
    const row = pages[bucket(id)]
    const i = index[id],
      last = --row.length
    row.ids[i] = row.ids[last]
    row.position[i] = row.position[last]
    row.velocity[i] = row.velocity[last]
    row.parent[i] = row.parent[last]
    index[row.ids[i]] = i
    index[id] = 0xffffffff
    if (kind === 'archetype' && id % 4 === 0) sparse[i] = sparse[last]
  }
  function move() {
    let sum = 0
    for (const { length, position, velocity } of pages) {
      for (let i = 0; i < length; i++) {
        position[i] += velocity[i]
        sum += position[i]
      }
    }
    return sum
  }
  function relink(id, owner) {
    pages[bucket(id)].parent[index[id]] = owner
  }
  function visit(fn) {
    // Logical order stays stable even when deletion rearranges a page.
    for (let id = 0; id < n; id++) {
      const i = index[id]
      if (i === 0xffffffff) continue
      const row = pages[bucket(id)]
      fn(
        row.ids[i],
        row.position[i],
        row.velocity[i],
        row.parent[i],
        id % 4 === 0 ? sparse[kind === 'archetype' ? i : id / 4] : 0,
      )
    }
  }
  // Typed payload only. Page objects and the engine's string keys, edges
  // and schemas are not included in this byte count.
  const bytes =
    index.byteLength +
    sparse.byteLength +
    pages.reduce(
      (sum, p) =>
        sum + p.ids.byteLength + p.position.byteLength + p.velocity.byteLength + p.parent.byteLength,
      0,
    )
  return { insert, remove, move, relink, visit, bytes, pages: pages.length }
}
function stats(samples) {
  const order = samples.toSorted((a, b) => a - b)
  return {
    median: order[Math.floor(samples.length / 2)],
    p95: order[Math.ceil(samples.length * 0.95) - 1],
    samples,
  }
}
function measure(n, kind) {
  const timings = { create: [], scan: [], unlinkAndRemove: [], insert: [], relink: [], repack: [] }
  const cycles = Math.max(1, 100000 / n)
  const scans = 32
  let sum = 0,
    store,
    replica
  function check(layer) {
    let count = 0
    layer.visit((id, p, v, owner, extra) => {
      assert.equal(id, count++)
      assert.equal(v, id % 5)
      assert.equal(p, id + (id % 10 === 0 ? 0 : scans * v))
      assert.equal(owner, id % 10 === 0 ? 3 : 1)
      assert.equal(extra, id % 4 === 0 ? id + 1 : 0)
    })
    assert.equal(count, n)
  }
  function fill(store) {
    for (let id = 0; id < n; id++) store.insert(id, id, id % 5, 1, id + 1)
  }
  const base = allocate('columns', n)
  fill(base)
  for (let r = -warmups; r < repeats; r++) {
    const total = Object.fromEntries(Object.keys(timings).map((key) => [key, 0]))
    for (let i = 0; i < cycles; i++) {
      let start = performance.now()
      store = allocate(kind, n)
      fill(store)
      let now = performance.now()
      total.create += now - start
      start = now
      for (let pass = 0; pass < scans; pass++) sum = store.move()
      now = performance.now()
      total.scan += (now - start) / scans
      start = now
      for (let id = 0; id < n; id += 10) store.remove(id)
      now = performance.now()
      total.unlinkAndRemove += now - start
      start = now
      for (let id = 0; id < n; id += 10) store.insert(id, id, id % 5, 1, id + 1)
      now = performance.now()
      total.insert += now - start
      start = now
      for (let id = 0; id < n; id += 10) store.relink(id, 3)
      now = performance.now()
      total.relink += now - start
      start = now
      replica = allocate(kind, n)
      base.visit(replica.insert)
      total.repack += performance.now() - start
    }
    assert.equal(sum, (n * (n - 1)) / 2 + scans * n * 2)
    check(store)
    let count = 0
    replica.visit((id, p, v, owner, extra) => {
      assert.equal(id, count++)
      assert.equal(p, id)
      assert.equal(v, id % 5)
      assert.equal(owner, 1)
      assert.equal(extra, id % 4 === 0 ? id + 1 : 0)
    })
    assert.equal(count, n)
    if (r >= 0)
      for (const name of Object.keys(total)) timings[name].push(+(total[name] / cycles).toFixed(7))
  }
  return {
    n,
    kind,
    cycles,
    scans,
    pages: store.pages,
    typedBytes: store.bytes,
    times: Object.fromEntries(Object.entries(timings).map(([name, samples]) => [name, stats(samples)])),
  }
}
// Run each population/layout in its own V8 isolate to avoid measuring a
// different tier of compilation just because a variant happened to run last.
if (process.argv[2]) {
  const size = Number(process.argv[2]),
    kind = process.argv[3]
  assert.ok(sizes.includes(size) && layouts.includes(kind))
  console.log(JSON.stringify(measure(size, kind)))
} else {
  const results = sizes.flatMap((n) =>
    layouts.map((kind) =>
      JSON.parse(
        execFileSync(process.execPath, [fileURLToPath(import.meta.url), String(n), kind], {
          encoding: 'utf8',
        }),
      ),
    ),
  )
  console.log(
    JSON.stringify(
      {
        meta: {
          node: process.version,
          os: [platform(), release(), arch()],
          cpu: cpus()[0].model,
          cores: cpus().length,
          memoryBytes: totalmem(),
          workers: 0,
          repeats,
          warmups,
          units: 'ms per operation, 10% of rows edited, repack from dense columns',
          note: 'Storage prototypes, not end-to-end engine measurements. Sparse component on every fourth ID.',
        },
        results,
      },
      null,
      2,
    ),
  )
}
