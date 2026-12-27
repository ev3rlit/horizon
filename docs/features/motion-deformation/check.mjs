// Validate design documents and the checked-in evidence without importing the engine.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyCPU, verifyGPU, verifySamples } from './performance.check.mjs'
import { timeline } from '../../../scripts/reference/motion-timeline.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const read = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
const doc = (name) => read(join(root, name + '.ko.md'))
const lines = (s) => s.split('\n')
const cells = (s) =>
  s
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim())
const ids = (s) => [...s.matchAll(/<a id="([^"]+)"><\/a>/g)].map((m) => m[1])
const docs = readdirSync(root)
  .filter((f) => f.endsWith('.md'))
  .sort()
const api = docs.filter((f) => f.startsWith('api-'))
const rows = [],
  rules = new Map(),
  owners = new Set(),
  groups = [],
  counts = {}
assert.equal(api.length, 9)
for (const file of api) {
  let group
  for (const line of lines(read(join(root, file)))) {
    const title = /^## (\d+)\. /.exec(line)
    if (title) {
      group = Number(title[1])
      groups.push(group)
    }
    if (line.includes('[패키지 계약]')) owners.add(line.split('packages.ko.md#')[1].split(')')[0])
    if (!/^\| \d+ \|/.test(line)) continue
    const [n, signature, kind, description, rule] = cells(line)
    const name = signature.split('(')[0].slice(1)
    assert.match(signature, /^`[\w.]+\([^)]+\) → [^`]+`$/)
    assert.ok(rule && description && group)
    rules.set(Number(n), rule)
    counts[kind] = (counts[kind] ?? 0) + 1
    rows.push([Number(n), group, name, description])
  }
}
assert.deepEqual(
  groups,
  Array.from({ length: 37 }, (_, i) => i + 1),
)
assert.equal(rows.length, 628)
assert.equal(new Set(rows.map((r) => r[0])).size, 628)
// A test location must continue to point to the declaration of that exact B row.
const receipts = lines(read(join(root, 'acceptance.tsv')).trimEnd()).slice(1)
assert.equal(receipts.length, rows.length)
const files = new Map()
for (const [i, line] of receipts.entries()) {
  const [n, candidate, entry, canonical, rule, cases, reason, spec] = line.split('\t')
  assert.equal(Number(n), rows[i][0])
  assert.equal(candidate, rows[i][2])
  assert.equal(rule, rules.get(Number(n)))
  assert(entry.includes('#') && canonical.includes('#') && reason)
  assert.match(cases, /^normal\+boundary(\+rejection)?$/)
  assert.match(spec, /^tests\/motion-acceptance\/[\w-]+\.ts#L\d+$/)
  const [file, start] = spec.split('#L')
  if (!files.has(file)) files.set(file, lines(read(resolve(root, '../../..', file))))
  const declaration = files
    .get(file)
    .slice(Number(start) - 1, Number(start) + 1)
    .join(' ')
  assert.equal(/^check\(\s*(\d+),/.exec(declaration)?.[1], n, spec)
}
const performanceEvidence = JSON.parse(read(join(root, 'performance-evidence.json')))
const costs = verifyCPU(performanceEvidence.cpu)
const selected = verifyGPU(performanceEvidence.gpu)
verifySamples(performanceEvidence, read(join(root, 'performance-samples.jsonl')))
assert.equal(
  read(join(root, 'metal-timeline.svg')),
  timeline(performanceEvidence.gpu.sessions.find((s) => s.metal)),
)
console.log(
  '04 p95 sums (ms)',
  costs,
  'GPU complete/charged',
  performanceEvidence.gpu.records.length,
  performanceEvidence.gpu.used,
  'Selected',
  selected,
)
const hardware = JSON.parse(read(join(root, 'gpu-evidence.json')))
assert.deepEqual(
  hardware.map((d) => d.api),
  ['webgpu', 'webgl2'],
)
for (const d of hardware) {
  assert.equal(d.adapter.fallback, false)
  assert.deepEqual(
    d.garden.map((g) => g.revision),
    [7, 7, 7, 8, 7, 8],
  )
  assert.deepEqual(
    d.garden.map((g) => g.angle),
    [0, 45, 90, 90, 90, 90],
  )
  assert.deepEqual(d.garden[2], d.garden[4])
  assert.deepEqual(d.garden[3], d.garden[5])
  for (const g of d.garden) {
    assert.equal(g.covered[0], d.garden[0].covered[0])
    assert.equal(g.selected, g.revision === 8 ? 10 : 8)
    assert(g.maxError >= 0 && g.maxError < 1e-6)
  }
  assert.deepEqual(
    d.splits.map((s) => s.path),
    ['cpu', 'vertex'],
  )
  for (const s of d.splits) {
    assert.deepEqual(s.source, [1, 1, 1, 4, 4, 4, 7, 7, 7, 10, 10, 10])
    assert.deepEqual(s.visible, [null, null, 1, 1, 1, 4, 4, 4, 7, 7, 7, 10])
    assert.deepEqual(s.remaining, [4, 2, 0, 4, 2, 0, 4, 2, 0, 4, 2, 0])
    assert.equal(s.readbacks, 60)
    assert.deepEqual(s.published, [0, 0, ...Array(10).fill(6)])
    assert.equal(s.liveVertexZ.length, 12)
    assert(s.liveVertexZ.every((z, i, a) => Number.isFinite(z) && z !== a[i - 1]))
    assert.equal(s.tileOrigins.length, 4)
    s.tileOrigins.forEach((row, i) => {
      assert.equal(new Set(row).size, 6)
      if (i) assert(!row.some((k) => s.tileOrigins[i - 1].includes(k)))
    })
    assert(s.maxDepthError >= 0 && s.maxDepthError <= 1e-5 && s.miss + s.stale === 0)
    assert(s.peakFrozenBytes > 0 && Object.values(s.released).every((n) => n === 0))
  }
  if (d.api === 'webgl2') {
    const { rows, control, accepted, query, completion, exceedsBoth, slackMs, interval } = d.elapsed
    assert.equal(interval, 'whole-submission')
    assert.equal(slackMs, 0.35)
    assert.equal(rows.length, 71)
    assert.equal(new Set(rows.map((r) => r.submission)).size, 71)
    for (const r of rows) {
      if (r.missing) continue
      assert(Number.isSafeInteger(r.nanoseconds) && r.nanoseconds >= 0)
      assert(
        Number.isFinite(r.collectionMs) &&
          r.collectionMs >= 0 &&
          Number.isFinite(r.completionMs) &&
          r.completionMs >= 0,
      )
      const ms = r.nanoseconds / 1e6
      assert.equal(
        r.rejectedAt,
        ms > r.collectionMs + slackMs ? 'query' : ms > r.completionMs + slackMs ? 'completion' : null,
      )
    }
    assert.equal(accepted, rows.filter((r) => r.rejectedAt === null).length)
    assert.equal(query, rows.filter((r) => r.nanoseconds / 1e6 > r.collectionMs + slackMs).length)
    assert.equal(
      completion,
      rows.filter(
        (r) =>
          r.nanoseconds / 1e6 <= r.collectionMs + slackMs &&
          r.nanoseconds / 1e6 > r.completionMs + slackMs,
      ).length,
    )
    assert.equal(
      exceedsBoth,
      rows.filter((r) => r.nanoseconds / 1e6 > Math.max(r.collectionMs, r.completionMs) + slackMs)
        .length,
    )
    assert.equal(
      accepted,
      d.day.reduce((n, r) => n + (r.timing.accepted ?? 0), 0),
    )
    assert.equal(
      query + completion,
      d.day.reduce((n, r) => n + (r.timing.range ?? 0), 0),
    )
    assert.deepEqual(
      control.rows.map((r) => r.flush),
      [false, true, true, false, false, true, true, false],
    )
    assert.equal(control.draws, 24)
    assert(control.bits > 0)
    for (const r of control.rows) {
      assert.equal(r.disjoint, false)
      assert.deepEqual(r.pixel, control.rows[0].pixel)
      assert(Number.isSafeInteger(r.nanoseconds) && r.nanoseconds > 0)
      assert(r.nanoseconds / 1e6 <= r.completionMs + slackMs && r.completionMs <= r.collectionMs)
    }
  }
  assert.deepEqual(
    d.motion.map((m) => [m.path, m.cut]),
    [
      ['cpu', false],
      ['vertex', false],
      ['cpu', true],
      ['vertex', true],
    ],
  )
  for (const m of d.motion) {
    assert.equal(m.accepted, 16)
    assert.deepEqual(m.rejected, ['B11'])
    assert.deepEqual(m.uv12, [0.0625, 0.125, 0.125])
    assert(m.maxUVError <= 2 ** -10 && m.maxChannelError < 0.0001 && m.maxReactiveError <= 1 / 255)
    assert.equal(m.miss + m.stale, 0)
  }
}
assert.deepEqual(counts, {
  P: 95,
  C: 374,
  K: 60,
  R: 22,
  'C!': 40,
  E: 16,
  'O!': 4,
  'K!': 6,
  O: 9,
  'E!': 2,
})
const names = rows.map((r) => r[2])
assert.deepEqual(
  names.filter((n, i) => names.indexOf(n) !== i),
  ['clip.compress'],
)
const extra = lines(doc('catalog'))
  .filter((l) => /^\| [AB]\d+/.test(l))
  .map((l) => {
    const [refs, candidate, decision, signature, rule] = cells(l)
    assert.ok(decision && signature && rule)
    return [candidate.slice(1, -1), refs.split(' · ')]
  })
assert.equal(new Set(extra.map((r) => r[0])).size, 36)
const deps = new Map()
let standalone = 0
for (const line of lines(doc('packages')).filter((l) => l.startsWith('| <a id='))) {
  const [module, phase, requires, what, proof] = cells(line)
  const [id] = ids(line)
  assert.ok(!deps.has(id) && module.endsWith('/' + id + '`') && what && proof)
  assert.match(phase, /^P[0-4]$/)
  if (module.includes('@everlight/')) standalone++
  const edges = [...requires.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1])
  assert.ok(edges.length || requires === '공통', line)
  for (const dep of edges) {
    assert.ok(deps.has(dep), id + ' requires missing or later ' + dep)
    assert.ok(deps.get(dep).phase <= phase, id + ' stage mismatch with ' + dep)
  }
  deps.set(id, { edges, phase })
}
assert.equal(standalone, 28)
assert.equal(deps.size, 37)
for (const owner of owners) assert.ok(deps.has(owner), owner)
for (const id of 'hijklmnopqrstu') assert.ok(ids(doc('verification')).includes(id))
let checked = 0
for (const file of docs) {
  const s = read(join(root, file))
  assert.equal(new Set(ids(s)).size, ids(s).length, file)
  let fence = false,
    columns = 0
  for (const line of lines(s)) {
    if (line.startsWith('```')) fence = !fence
    if (fence) continue
    if (line.startsWith('|')) {
      const n = cells(line).length
      if (columns) assert.equal(n, columns, file + ' ' + line)
      columns = n
    } else columns = 0
    for (const [, href] of line.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(href)) continue
      const [path, anchor] = decodeURIComponent(href).split('#')
      const text = read(resolve(root, path || file))
      checked++
      if (!anchor) continue
      if (/^L\d+$/.test(anchor)) {
        assert.ok(+anchor.slice(1) <= lines(text).length, href)
        continue
      }
      const heads = lines(text)
        .filter((l) => /^#+ /.test(l))
        .map((l) =>
          l
            .replace(/^#+ /, '')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}_ -]/gu, '')
            .replaceAll(' ', '-'),
        )
      assert.ok(heads.includes(anchor) || ids(text).includes(anchor), file + ' ' + href)
    }
  }
  assert.ok(!fence, file)
}
const trace = lines(doc('trace'))
  .filter((line) => /^\| [AB]\d+ \|/.test(line))
  .map(cells)
assert.equal(trace.length, 187)
assert.equal(new Set(trace.map((r) => r[0])).size, 187)
const sources = process.argv.slice(2)
if (sources.length) {
  assert.equal(sources.length, 2, 'Pass both domain text and function text')
  const [A, B] = sources.map(read)
  const actual = [],
    used = new Map()
  let group = 0
  for (const [i, line] of lines(B).entries()) {
    const title = /^## \*\*(\d+)\./.exec(line)
    if (title) group = Number(title[1])
    if (!line.startsWith('| `')) continue
    const [name, description] = cells(line)
    actual.push([i + 1, group, name.slice(1, -1), description])
  }
  assert.deepEqual(actual, rows)
  for (const [label, source] of [
    ['A', A],
    ['B', B],
  ]) {
    for (const [i, line] of lines(source).entries()) {
      if (line.includes('http')) continue
      for (const [name] of line.matchAll(/\b[A-Za-z]+(?:\.[A-Za-z]\w*)+\b/g)) {
        if (!names.includes(name)) used.set(name, [...(used.get(name) ?? []), label + (i + 1)])
      }
    }
  }
  assert.deepEqual([...used], extra)
  const headings = [...A.matchAll(/^# \*\*(\d+)\./gm)].map((m) => Number(m[1]))
  assert.deepEqual(
    headings,
    Array.from({ length: 16 }, (_, i) => i + 1),
  )
  const matrix = (s) =>
    lines(s)
      .filter((l) => l.startsWith('|') && l.includes('●'))
      .map(cells)
  assert.equal(matrix(B).length, 11)
  assert.deepEqual(matrix(B), matrix(doc('analysis')))
  const topics = []
  for (const [label, source] of [
    ['A', A],
    ['B', B],
  ]) {
    const input = lines(source)
    let section = ''
    for (const [i, line] of input.entries()) {
      if (line.startsWith('# **')) section = line.slice(4).split('.')[0]
      if (label === 'B' && !['XII', 'XIII'].includes(section)) continue
      if (!line.startsWith('|') || line.includes('---') || input[i + 1]?.includes('---')) continue
      const [first, second] = cells(line)
      const item = /^P[0-4]$/.test(first)
        ? [second, first]
        : section === 'XIII'
          ? [first, second]
          : [first]
      topics.push([label + (i + 1), ...item])
    }
  }
  assert.deepEqual(
    topics,
    trace.map((r) => r.slice(0, r.length === 3 ? 2 : r.length === 5 || /^P[0-4]$/.test(r[2]) ? 3 : 2)),
  )
  console.log(
    'Original inputs matched 628 function rows, 36 other names with references, 187 topic and priority rows and 11 reuse rows.',
  )
}
console.log(
  'Verified',
  docs.length,
  'documents,',
  checked,
  'local references,',
  deps.size,
  'ordered modules and',
  rows.length,
  'rows in',
  groups.length,
  'domains.',
)
