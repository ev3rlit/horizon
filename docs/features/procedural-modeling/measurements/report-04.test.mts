import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { report, volumes } from './report-04.mjs'
import { surfaceScene } from './surface-04.mjs'

test('04 restored edit costs and volumes reproduce the reports and reject mismatched inputs', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'modeling-04-report-'))
  t.after(() => temp.remove())
  const dir = join(realpathSync(temp.path), 'ledger')
  const archive = join(import.meta.dirname, '04')
  execFileSync(process.execPath, [
    join(import.meta.dirname, 'archive-04.mjs'),
    '--restore',
    archive,
    dir,
  ])
  const actual = report(dir)
  assert.equal(actual['edits.csv'].trimEnd().split('\n').length, 241)
  for (const [file, text] of Object.entries(actual))
    assert.equal(text, readFileSync(join(archive, file), 'utf8'), file)

  const { triangles } = surfaceScene(dir).data
  const bands = (from: number, count: number) => {
    const bins = [0, 0, 0, 0, 0]
    for (const { material } of triangles.slice(from, from + count)) bins[material]++
    return bins
  }
  assert.deepEqual(bands(0, 6996), [74, 1712, 3236, 1246, 728])
  assert.deepEqual(bands(6996, 28524), [14196, 14328, 0, 0, 0])

  const config = JSON.parse(readFileSync(join(dir, 'build.json'), 'utf8'))
  const source = join(dir, 'p4-volume/trial-1/facts.json')
  const facts = readFileSync(source)
  writeFileSync(source, JSON.stringify({ ...JSON.parse(facts.toString()), ms: 0 }))
  assert.throws(() => volumes(config), assert.AssertionError)
  writeFileSync(source, facts)
  const surface = join(dir, 'p4-volume/trial-1/surface.json')
  const changed = JSON.parse(readFileSync(surface, 'utf8'))
  const missing = changed.solid.faces.pop()
  writeFileSync(surface, JSON.stringify(changed))
  assert.throws(() => volumes(config), /model\.openBoundary/)
  changed.solid.faces.push(missing)
  // Translation preserves closure and volume but changes radius and the six intersections.
  for (const vertex of changed.solid.vertices) vertex[0] += 0.02
  writeFileSync(surface, JSON.stringify(changed))
  assert.throws(() => volumes(config), assert.AssertionError)
  writeFileSync(join(dir, 'p3-trial-2/capture/B04-3.json'), '{}')
  assert.throws(() => report(dir), /Changed evidence/)
})

test('04 CSV accounts for every published cost, percentile and edit capture', () => {
  const archive = join(import.meta.dirname, '04')
  const [header, ...lines] = readFileSync(join(archive, 'edits.csv'), 'utf8').trimEnd().split('\n')
  const keys = header.split(',')
  const rows = lines.map((line) => {
    const fields = line.split(',')
    assert.equal(fields.length, keys.length)
    return Object.fromEntries(keys.map((key, i) => [key, fields[i]]))
  })
  const { comparisons } = JSON.parse(readFileSync(join(archive, 'p3-summary.json'), 'utf8'))
  const { p3 } = JSON.parse(readFileSync(join(archive, 'runs.json'), 'utf8'))
  assert.equal(rows.length, 240)
  assert.equal(comparisons.length, 4)
  const images = new Map<string, string>()
  for (const [i, pair] of comparisons.entries()) {
    for (const [j, mode] of ['full', 'partial'].entries()) {
      const trial = 2 * i + j + 1
      const edits = rows.filter((r) => Number(r.trial) === trial)
      assert.equal(edits.length, 30)
      const ms = edits
        .map((r, index) => {
          assert.deepEqual(
            [r.subject, r.api, r.mode, Number(r.tick)],
            [pair.subject, pair.api, mode, index + 1],
          )
          const key = r.subject + '-' + r.tick
          if (images.has(key)) assert.equal(r.pngSha256, images.get(key))
          else images.set(key, r.pngSha256)
          const elapsed = Number(r.confirmedMs) - Number(r.acceptedMs)
          assert.equal(Number(r.latencyMs), elapsed)
          return elapsed
        })
        .sort((a, b) => a - b)
      assert.equal(ms[28], pair.p95[mode])
      assert.equal(ms[28], p3[trial - 1].latencyMs.p95)
      for (const { field, costs } of pair.byField) {
        const group = edits.filter((r) => r.field === field)
        assert.equal(group.length, 10)
        for (const cost of costs) {
          const key = cost.key === 'geometry' || cost.key === 'total' ? cost.key + 'Bytes' : cost.key
          assert.equal(
            group.reduce((n, r) => n + Number(r[key]), 0),
            cost[mode],
          )
          assert.equal(cost.partial - cost.full, cost.delta)
        }
      }
    }
  }
  assert.equal(images.size, 60)
})
