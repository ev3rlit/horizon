// Run with node --import tsx. Only this process instruments the loaded TypeScript.
// The official series never imports this diagnostic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { cpus } from 'node:os'
import { transformSync } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const [cut, mode, out] = process.argv.slice(2)
assert.ok(['c2', 'c3'].includes(cut))
const hash = (x) => createHash('sha256').update(x).digest('hex')
const path = 'packages/engine/src/field/tiles.ts'
const original = readFileSync(path, 'utf8')
const id = hash(original)
const desc = JSON.parse(readFileSync('docs/features/virtualized-field/acceptance.cases.json', 'utf8'))
const rank = (a, p) => [...a].sort((x, y) => x - y)[Math.ceil(a.length * p) - 1]
const take = (r) => {
  assert.ok(r.ok, r.error?.code)
  return r.value
}
if (mode === 'all') {
  const runs = []
  for (let i = 0; i < 5; i++) {
    const result = {}
    for (const variant of ['plain', 'detail', 'content']) {
      const r = spawnSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), cut, variant],
        { encoding: 'utf8' },
      )
      if (r.status !== 0) throw Error(r.stderr)
      const run = JSON.parse(r.stdout)
      assert.equal(run.id, id)
      assert.equal(
        run.state,
        JSON.parse(readFileSync('docs/features/virtualized-field/replay-03-final.json', 'utf8')).cpu
          .stateSha256,
      )
      result[variant] = run
    }
    if (cut === 'c3') {
      const prior = JSON.parse(
        readFileSync('docs/features/virtualized-field/evidence/04/c2-write.json', 'utf8'),
      )
      assert.equal(result.content.refs, prior.runs[i].content.refs)
      for (const k of ['encode', 'hash', 'root', 'json', 'compare', 'addressJson'])
        assert.equal(result.detail.counts[k] ?? 0, 0, k)
      assert.equal(result.detail.counts.seal, 64 * 200)
    }
    assert.equal(result.plain.final, result.content.final)
    assert.equal(result.detail.final, result.content.final)
    runs.push(result)
    console.log(i + 1, result.plain.p95.total, result.detail.p95.total, result.content.p95.total)
  }
  const medians = {}
  for (const mode of ['plain', 'detail', 'content']) {
    const group = runs.map((r) => r[mode].p95)
    medians[mode] = Object.fromEntries(
      Object.keys(group[0]).map((k) => [
        k,
        rank(
          group.map((s) => s[k]),
          0.5,
        ),
      ]),
    )
  }
  writeFileSync(
    out,
    JSON.stringify({
      cut,
      at: new Date().toISOString(),
      cpu: cpus()[0].model,
      node: process.version,
      id,
      medians,
      runs,
    }) + '\n',
  )
  console.log(medians)
  process.exit(0)
}

const now = () => performance.now()
let costs = {},
  hits = {},
  active = false
const stack = []
function enter(k) {
  if (active) stack.push({ k, start: now(), child: 0 })
}
function exit() {
  if (!active) return
  const end = now(),
    { start, k, child } = stack.pop()
  const elapsed = end - start
  if (stack.length) stack.at(-1).child += elapsed
  costs[k] = (costs[k] ?? 0) + elapsed - child
  hits[k] = (hits[k] ?? 0) + 1
}
globalThis.writeProbe = {
  enter,
  exit,
  measure(k, fn) {
    enter(k)
    try {
      return fn()
    } finally {
      exit()
    }
  },
}
function patch(raw, filename) {
  let src = raw
  const replace = (a, b) => {
    assert.equal(src.split(a).length, 2, 'probe marker ' + a)
    src = src.replace(a, () => b)
  }
  const measure = (expr, label) => replace(expr, 'probe.measure("' + label + '",()=>' + expr + ')')
  if (filename.endsWith('/bundle/data.ts')) {
    if (cut === 'c3') {
      measure('utf8ToBytes(suffix)', 'encode')
      measure('utf8ToBytes(prefix)', 'encode')
      measure(
        'bytesToHex(sha256.create().update(probe.measure("encode",()=>utf8ToBytes(prefix))).update(bytes).digest())',
        'hash',
      )
    }
    replace(
      "return 'sha256:' + bytesToHex(sha256(utf8ToBytes(text)))",
      "const bytes=probe.measure('encode',()=>utf8ToBytes(text));return probe.measure('hash',()=> 'sha256:' + bytesToHex(sha256(bytes)))",
    )
  } else {
    measure('difference(source, old?.values)', 'compare')
    measure('sameCells(source, prior.values)', 'dedup')
    if (cut === 'c2') {
      measure('payload(gathered ?? Array.from(source))', 'validateReduceFreeze')
      measure('JSON.stringify(values)', 'json')
      measure('reducePages(next, layout, changed, base)', 'ancestors')
      measure('digest(JSON.stringify(ordered.map((page) => reductions.get(page)!.digest)))', 'root')
      measure('JSON.stringify(detached)', 'addressJson')
      replace('if (cells) write(index, cells)', 'if(cells) probe.measure("seal",()=>write(index,cells))')
    } else {
      measure('payload(data)', 'validateReduceFreeze')
      measure('JSON.stringify(page.values)', 'json')
      measure('JSON.stringify(page.index)', 'addressJson')
      measure('digest(JSON.stringify(hashes))', 'root')
      measure('invalidate(next, layout, keys, large, base)', 'ancestors')
      replace(
        "if (cells) write(index, cells, offsets ?? 'all')",
        "if(cells) probe.measure('seal',()=>write(index,cells,offsets ?? 'all'))",
      )
    }
    measure('update(initial, spec, levels, base)', 'directory')
    measure(
      'project(spec, levels, end, probe.measure("directory",()=>update(initial, spec, levels, base)), base?.token)',
      'publish',
    )
    measure('layout.keys.map((key) => pages.get(key)!)', 'order')
    replace(
      'const lo = tuple((i) => Math.floor(start[i] / side))',
      'probe.enter("gather");const lo = tuple((i) => Math.floor(start[i] / side))',
    )
    replace('return size[0] * size[1] * size[2]', 'probe.exit();return size[0] * size[1] * size[2]')
    replace('checkTree(raw)', 'probe.enter("validate");checkTree(raw)')
    replace('return probe.measure("publish",', 'probe.exit();return probe.measure("publish",')
  }
  return transformSync('const probe=globalThis.writeProbe;\n' + src, {
    loader: 'ts',
    format: 'esm',
    target: 'es2023',
    sourcefile: filename,
  }).code
}
const loaded = []
if (mode === 'detail')
  registerHooks({
    load(url, ctx, next) {
      if (!url.endsWith('/field/tiles.ts') && !url.endsWith('/bundle/data.ts')) return next(url, ctx)
      loaded.push(url)
      return {
        format: 'module',
        source: patch(readFileSync(new URL(url), 'utf8'), url),
        shortCircuit: true,
      }
    },
  })
const field = await import('everlight-engine/field')
if (mode === 'detail') assert.equal(loaded.length, 2)
const scope = { id: 'east', generation: 1 }
const origin = [0, 0, 0],
  size = [32, 32, 32],
  spec = {
    scope,
    revision: 0,
    at: 0,
    originRevision: 0,
    origin,
    counts: desc.profile.tiles,
    side: 8,
    cellM: 1,
    unit: 'kg/m^3',
    missing: 'unknown',
  }
function run(n) {
  let mass = Float64Array.from(
    { length: 32768 },
    (_, i) => (1 + (((i % 32) + 3 * (Math.floor(i / 32) % 32) + 5 * Math.floor(i / 1024)) % 8)) / 100,
  )
  let scratch = new Float64Array(mass.length)
  const input = () => ({ start: origin, size, values: mass })
  let grid = take(field.tiles(spec, input()))
  const state = createHash('sha256'),
    refs = createHash('sha256')
  const samples = [],
    counts = {}
  for (let i = 1; i <= n; i++) {
    const before = mass
    mass = take(field.periodicX(mass, 32, 0.05, scratch))
    scratch = before
    costs = {}
    hits = {}
    const request = {
      scope,
      at: i * 3,
      baseRevision: grid.spec.revision,
      unit: spec.unit,
      pages: input(),
    }
    active = true
    const start = now()
    const next = grid.edit(request)
    const edited = now()
    active = false
    grid = take(next)
    assert.equal(stack.length, 0)
    const edit = edited - start
    const row = { edit, total: edit }
    if (mode === 'detail') {
      const parts = Object.values(costs).reduce((a, b) => a + b, 0)
      Object.assign(row, costs, { other: edit - parts })
      assert.ok(row.other >= -1e-8)
      for (const [k, v] of Object.entries(hits)) counts[k] = (counts[k] ?? 0) + v
    }
    if (mode === 'content') {
      const first = now()
      const a = grid.reference
      const issued = now()
      const b = grid.reference
      const cached = now()
      const summary = take(grid.summary(2, origin))
      const done = now()
      assert.equal(a, b)
      assert.equal(summary.count, mass.length)
      refs.update(a.digest)
      Object.assign(row, {
        first: issued - first,
        cached: cached - issued,
        summary: done - cached,
        total: edit + done - first,
      })
    }
    assert.equal(grid.work.cells, 32768)
    state.update(mass)
    samples.push(row)
    if (i === 100) grid = take(field.tiles({ ...spec, at: i * 3, revision: i }, input()))
  }
  const keys = [...new Set(samples.flatMap((s) => Object.keys(s)))]
  const p95 = Object.fromEntries(
    keys.map((k) => [
      k,
      rank(
        samples.map((s) => s[k] ?? 0),
        0.95,
      ),
    ]),
  )
  return {
    id,
    state: state.digest('hex'),
    final: grid.reference.digest,
    refs: refs.digest('hex'),
    counts,
    p95,
    samples,
  }
}
run(40)
console.log(JSON.stringify(run(200)))
