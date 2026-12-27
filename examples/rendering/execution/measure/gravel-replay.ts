// Offline RD-03 replay. Separate input drift from disagreements between the
// sorted CPU candidates and the shader on each API's own float32 inputs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { PNG } from 'pngjs'
import { gravelDiff } from './gravel-diff'
import { referenceCells } from './gravel-reference'
import { coordinates, taps, type readGround } from './gravel'

type Row = Awaited<ReturnType<typeof readGround>>
type NumberMap = Record<string, number | null>
type Sample = ReturnType<typeof referenceCells>
type Statistic = { n: number; different: number; max: number }
const [captures, probes, name] = process.argv.slice(2)
assert(captures && probes && ['half', 'base', 'base720', 'base1080'].includes(name))
const vectorTolerance = 1e-5
const apis = ['webgpu', 'webgl2'] as const
const files = apis.flatMap((api) =>
  ['control', ...taps].map((tap) => join(probes, [api, 'gravel', name, tap].join('-') + '.json')),
)
const verified = gravelDiff(files)
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const sessions = new Set<string>()
const runs = new Set<string>()

function expected(row: NumberMap, seed: 300 | 310) {
  const key = seed + '.'
  if (row[key + 'place.x'] === null) return null
  const read = (name: string) => {
    const v = row[key + name]
    assert(typeof v === 'number')
    return v
  }
  const vec = (name: string) => ['x', 'y', 'z'].map((axis) => read(name + '.' + axis))
  return referenceCells(
    {
      place: vec('place'),
      cell: vec('cell'),
      size: vec('size'),
      turn: [0, 1, 2].map((i) => vec('turn[' + i + ']')),
      width: read('width'),
      seed: read('seed'),
    },
    seed,
  )
}

function compare(stats: Record<string, Statistic>, field: string, a: number, b: number) {
  const entry = (stats[field] ??= { n: 0, different: 0, max: 0 })
  entry.n++
  if (a !== b) entry.different++
  entry.max = Math.max(entry.max, Math.abs(a - b))
}

function collect(api: (typeof apis)[number]) {
  const path = join(captures, api + '-' + name + '-1.json')
  const base = JSON.parse(readFileSync(path, 'utf8'))
  const { width, height } = base.data.config
  const xy = coordinates(width, height)
  const rows = verified.results.map((): NumberMap => ({}))
  const stats: Record<string, Statistic> = {}
  const differences: {
    frame: number
    x: number
    y: number
    channel: number
    control: number
    baseline: number
  }[] = []
  let original = ''
  const raw = []
  for (const file of files.filter((p) => basename(p).startsWith(api + '-'))) {
    const bytes = readFileSync(file)
    const { adapter, data, browser, stats: after } = JSON.parse(bytes.toString('utf8'))
    assert.equal(after.textures, 0)
    assert.equal(after.buffers, 0)
    assert.equal(browser, base.browser)
    assert.deepEqual(adapter.adapter, base.adapter.adapter)
    assert(!sessions.has(adapter.key.session) && !runs.has(adapter.key.run))
    sessions.add(adapter.key.session)
    runs.add(adapter.key.run)
    original = digest(data.source.original)
    raw.push([data.tap, digest(bytes)])
    for (const row of data.sequence as Row[]) {
      const frame = base.data.runs.at(-1).sequence[row.seq]
      for (const k of ['seq', 'through', 'tick', 'revision', 'position', 'direction'] as const)
        assert.deepEqual(row[k], frame[k])
      const control = data.tap === 'control'
      const pixels = control
        ? PNG.sync.read(readFileSync(join(path + '.frames', row.seq + '.png')))
        : undefined
      row.samples.forEach(({ x, y, values }, i) => {
        const target = rows[row.seq * xy.length + i]
        if (!pixels) {
          target[data.tap] = values[0]
          return
        }
        verified.order.slice(taps.length).forEach((k, j) => {
          target[k] = values[j]
          if (j < 3) return
          const channel = j - 3
          const control = Math.round(values[j]! * 255)
          const baseline = pixels.data[4 * (y * width + x) + channel]
          // Keep every off-by-one in the retained diagnostic view. These colors
          // never replace the two native PNG sets used by the quality gate.
          if (control !== baseline)
            differences.push({ frame: row.seq, x, y, channel, control, baseline })
        })
      })
    }
  }
  const cells = ([300, 310] as const).map((seed) => {
    const prefix = seed + '.'
    const keys = taps.filter((k) => k.startsWith(prefix))
    const missing: Record<string, number> = {}
    const partial: number[] = []
    const consistency = (['nearest', 'next'] as const).map((field) => ({
      field,
      visible: 0,
      aboveTolerance: 0,
      maxError: 0,
      maxRatio: 0,
      peak: -1,
    }))
    let skipped = 0,
      dormant = 0,
      active = 0,
      checkedId = 0,
      checkedSecond = 0,
      wrongId = 0,
      wrongSecond = 0
    const cpu = rows.map((row, index) => {
      const absent = keys.filter((k) => row[k] === null)
      if (absent.length === keys.length) {
        skipped++
        return null
      }
      // A conditional can take different branches under separate instrumentation.
      // Keep partial reads and never synthesize an ID from another program.
      if (absent.length) {
        partial.push(index)
        for (const k of absent) missing[k] = (missing[k] ?? 0) + 1
        if (absent.some((k) => /\.(place|cell|size|width|seed|turn)\b/.test(k))) return null
      }
      const result = expected(row, seed)
      assert(result)
      if (result.shown === 0) dormant++
      else active++
      for (const field of Object.keys(result) as (keyof Sample)[]) {
        const value = result[field]
        const v = typeof value === 'number' ? [value] : value
        let differs = false,
          complete = true
        v.forEach((num, i) => {
          const k = prefix + field + (v.length === 1 ? '' : '.' + 'xyzw'[i])
          const seen = row[k]
          if (seen === null) {
            complete = false
            return
          }
          assert(Number.isFinite(seen))
          if (seen !== num) differs = true
          compare(stats, k, num, seen)
        })
        if (field === 'id' && complete) {
          checkedId++
          if (differs) wrongId++
        }
        if (field === 'second' && complete) {
          checkedSecond++
          if (differs) wrongSecond++
        }
      }
      // A suppressed cell stores a sentinel distance of 8. Only visible cells
      // should obey the relation between the vector and its stored length.
      if (row[prefix + 'shown']! > 0) {
        for (const item of consistency) {
          const [x, y, z, w] = [...'xyzw'].map((axis) => row[prefix + item.field + '.' + axis])
          if (x === null || y === null || z === null || w === null) continue
          assert(w > 0)
          const length = Math.max(Math.hypot(x, y, z), Math.fround(1e-5))
          const error = Math.abs(length - w)
          item.visible++
          if (error > vectorTolerance) item.aboveTolerance++
          if (error > item.maxError) {
            item.maxError = error
            item.peak = index
          }
          item.maxRatio = Math.max(item.maxRatio, length / w)
        }
      }
      return result
    })
    return {
      cpu,
      counts: {
        seed,
        skipped,
        dormant,
        active,
        partial: partial.length,
        firstPartial: partial[0] ?? null,
        missing,
        checkedId,
        checkedSecond,
        wrongId,
        wrongSecond,
        consistency,
      },
    }
  })
  return {
    rows,
    cells,
    summary: {
      api,
      raw,
      original,
      rgbChecked: rows.length * 3,
      controlMatches: differences.length === 0,
      differences,
      cells: cells.map((c) => c.counts),
      stats,
    },
  }
}

const [left, right] = apis.map(collect)
const across: Record<string, Statistic> = {}
const first: Record<string, number> = {}
const firstBetweenApis: Record<string, number> = {}
const unmatched: Record<string, number> = {}
const examples = new Set([4, 6 * 18 + 13])
for (const side of [left, right])
  for (const cell of side.cells) {
    if (cell.counts.firstPartial !== null) examples.add(cell.counts.firstPartial)
    for (const item of cell.counts.consistency) if (item.aboveTolerance) examples.add(item.peak)
  }
for (const [i, result] of verified.results.entries()) {
  const key = result.status + ('key' in result ? '.' + result.key : '')
  first[key] = (first[key] ?? 0) + 1
  // gravelDiff also reports disagreement with the CPU. Keep a separate
  // first differing scalar for a strictly API-to-API comparison.
  const point = ![left, right].some((s) => s.rows[i]['300.place.x'] !== null)
    ? 'noGround'
    : (verified.order.find((k) => left.rows[i][k] !== right.rows[i][k]) ?? 'equal')
  firstBetweenApis[point] = (firstBetweenApis[point] ?? 0) + 1
  for (const k of verified.order) {
    const a = left.rows[i][k],
      b = right.rows[i][k]
    if (a === null || b === null) {
      if (a !== b) unmatched[k] = (unmatched[k] ?? 0) + 1
    } else compare(across, k, a, b)
  }
}
const sample = (i: number) => {
  const { xy, frame } = verified.results[i]
  const values = (side: typeof left) => ({
    actual: side.rows[i],
    expected: side.cells.map((c) => c.cpu[i]),
  })
  return { frame, xy, webgpu: values(left), webgl2: values(right) }
}
console.log(
  JSON.stringify(
    {
      name,
      vectorTolerance,
      count: verified.results.length,
      sessions: sessions.size,
      first,
      firstBetweenApis,
      unmatched,
      across,
      devices: [left.summary, right.summary],
      examples: [...examples].map(sample),
    },
    null,
    2,
  ),
)
