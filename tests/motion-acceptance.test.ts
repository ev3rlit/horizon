import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, writeFileSync } from 'node:fs'
import { cases, rows, rejections } from './motion-acceptance/check.js'

const specs = new URL('./motion-acceptance/', import.meta.url)
const entries = new Map<number, { file: string; invalid: string }>()
for (const file of readdirSync(specs)
  .filter((f) => f.endsWith('.ts') && f !== 'check.ts')
  .sort()) {
  await import(new URL(file, specs).href)
  for (const [n, invalid] of cases) if (!entries.has(n)) entries.set(n, { file, invalid })
}

test('Every source row has its own normal and boundary case plus a rejection or a totality reason', () => {
  assert.deepEqual(
    [...rows].filter(([n]) => !entries.has(n)),
    [],
  )
  assert.equal(entries.size, 628)
  for (const [line, { invalid }] of entries)
    assert.equal(
      rejections.has(line),
      ['throws', 'result'].includes(invalid),
      'Rejection evidence for B' + line,
    )
  if (process.env.MOTION_CASE_FILE)
    writeFileSync(
      process.env.MOTION_CASE_FILE,
      JSON.stringify(
        Object.fromEntries(
          [...entries].map(([n, row]) => [n, { ...row, rejection: rejections.get(n) }]),
        ),
      ),
    )
})
