// Supply the four phases' TAP logs. Standalone device, UI and replay producers are still required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rows } from './coverage.ts'

const expected = new Set(rows.map((r) => JSON.stringify(r)))
const seen = new Set(),
  executed = new Set()
const diagnostics = []
const phases = []
const logs = process.argv.slice(2)
assert.ok(logs.length, 'pass TAP log paths')
for (const path of logs) {
  const text = readFileSync(path, 'utf8')
  assert.match(text, /^# fail 0$/m)
  assert.match(text, /^# cancelled 0$/m)
  assert.match(text, /^# skipped 0$/m)
  const n = Number(text.match(/^# tests (\d+)$/m)?.[1])
  assert.ok(n > 0 && n === Number(text.match(/^# pass (\d+)$/m)?.[1]))
  phases.push(n)
  let source
  for (const line of text.split('\n')) {
    const heading = line.match(/^ok \d+ - (A\d\d.*)$/)
    if (heading) {
      source = heading[1]
      executed.add(source.slice(0, 3))
    }
    if (!line.startsWith('# {') || !line.includes('"coverage":[')) continue
    const d = JSON.parse(line.slice(2))
    assert.equal(source?.slice(0, 3), d.id)
    assert.ok(d.coverage.length && d.unit && Number.isFinite(d.maxError))
    assert.ok(d.actual.length > 0 && d.actual.length === d.expected.length)
    for (const row of d.coverage) {
      const key = JSON.stringify(row)
      assert.ok(expected.has(key) && row.id === d.id, key)
      seen.add(key)
    }
    diagnostics.push({ source, ...d })
  }
}
const missing = rows.filter((r) => !seen.has(JSON.stringify(r)))
assert.equal(expected.size, 364)
assert.deepEqual(missing, [])
assert.deepEqual(
  [...executed].sort(),
  Array.from({ length: 30 }, (_, i) => 'A' + String(i + 1).padStart(2, '0')),
)
console.log(
  JSON.stringify(
    {
      schema: 'spatial-test-trace',
      version: 1,
      phases,
      acceptance: executed.size,
      entries: seen.size,
      diagnostics,
    },
    null,
    2,
  ),
)
