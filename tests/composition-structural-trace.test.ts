import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { trace } from './structural-trace.ts'

// Observable results of the linker that rebuilds the whole game per edit.
// They are the reference for docs/guides/architecture/entity-rows.ko.md. An intended change
// of behavior is recorded with `UPDATE_TRACES=1` and explained in its commit.
const file = new URL('./fixtures/structural-traces.json', import.meta.url)
const seeds = Array.from({ length: 160 }, (_, i) => i)

test('Random structural edits reproduce the recorded state, order, errors and notifications', () => {
  const update = process.env.UPDATE_TRACES === '1'
  const expected: Record<string, string> = update ? {} : JSON.parse(readFileSync(file, 'utf8'))
  const codes = new Map<string, number>()
  for (const seed of seeds) {
    const run = trace(seed)
    assert.deepEqual(run.violations, [])
    for (const [code, n] of run.codes) codes.set(code, (codes.get(code) ?? 0) + n)
    if (update) {
      expected[seed] = run.digests.join(' ')
      continue
    }
    const known = expected[seed].split(' ')
    const step = run.digests.findIndex((digest, i) => digest !== known[i])
    if (step < 0 && known.length === run.digests.length) continue
    // The state repeats the whole game. The operation usually identifies the cause.
    const { state: _, ...record } = run.records[step]
    assert.fail(
      `seed ${seed}, step ${step} · ${JSON.stringify(record, null, 2)}\n` +
        `trace(${seed}, { until: ${step + 1} }) on the reference revision has the expected record.`,
    )
  }
  if (update) writeFileSync(file, JSON.stringify(expected, null, 1) + '\n')
  // A generator that only produces rejected or trivial edits proves nothing.
  assert.ok(codes.get('ok')! > 1000, String(codes.get('ok')))
  for (const code of [
    'composition.invalid',
    'component.constraint',
    'ecs.duplicate',
    'ecs.missing',
    'ecs.staleRevision',
    'relation.restrict',
    'relation.cycle',
    'field.invalid',
  ])
    assert.ok(codes.has(code), code)
})
