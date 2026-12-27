// Re-score both orders from the original receipts and PNGs, never from a pooled median.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { audit, compare } from './audit-v3.mjs'

export function pairOrder(journal, runs, order) {
  const take = (run) => {
    const rows = journal.filter((r) => r.file === run.file && r.event !== 'conflict')
    assert.deepEqual(
      rows.map((r) => r.event),
      ['start', 'complete'],
    )
    const [first, last] = rows
    for (const row of rows) {
      assert.equal(row.api, run.api)
      assert.equal(row.scene, 'day')
      assert.deepEqual(row.params, [run.setting, 'full'])
    }
    for (const id of ['run', 'session', 'generation']) assert.equal(last[id], run.key[id])
    const start = Date.parse(first.time)
    const end = Date.parse(last.time)
    assert(start < end)
    return { start, end }
  }
  const [first, second] = [...order].map((side) => take(runs[side]))
  assert(first.end <= second.start, 'Reversed order or overlapping visits')
  return { start: first.start, end: second.end }
}

export async function assess(root, mode, tag) {
  const { quality } = await import('./quality.ts')
  const journal = readFileSync(join(root, 'visits.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  const pairs = []
  const sessions = new Set(),
    ids = new Set()
  const settings = {}
  let last = 0
  for (const api of ['webgpu', 'webgl2']) {
    for (const order of ['AB', 'BA']) {
      const file = (side) => join(root, [api, tag, order, side].join('-') + '.json')
      const A = audit(file('A')),
        B = audit(file('B'))
      assert.equal(A.api, api)
      for (const [side, run] of Object.entries({ A, B })) {
        assert(!ids.has(run.key.run) && !sessions.has(run.key.session))
        ids.add(run.key.run)
        sessions.add(run.key.session)
        settings[side] ??= run.config
        assert.deepEqual(run.config, settings[side])
      }
      const times = pairOrder(journal, { A, B }, order)
      assert(times.start >= last)
      last = times.end
      const cost = compare(A, B, mode)
      const image = quality(file('A'), file('B'), mode)
      pairs.push({ order, ...times, cost, image })
    }
  }
  const passed = pairs.every(
    ({ cost, image }) => cost.wallPass && cost.timerPass && image.summary.pass === true,
  )
  return { tag, settings, mode, passed, pairs }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, mode, tag] = process.argv.slice(2)
  assert(['code', 'settings'].includes(mode) && /^[a-z0-9]+$/.test(tag))
  console.log(JSON.stringify(await assess(root, mode, tag), null, 2))
}
