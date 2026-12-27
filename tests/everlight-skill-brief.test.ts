import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { evidence } from './fixtures/api-evidence.js'

const filter = resolve(import.meta.dirname, '../skills/everlight/scripts/brief.mjs')
const pipe = (input: string, ...args: string[]) =>
  spawnSync(process.execPath, [filter, ...args], { input, encoding: 'utf8' })
const envelope = (value: unknown) => JSON.stringify({ protocolVersion: '1', ok: true, value })
function brief(value: unknown, api?: string) {
  const result = pipe(envelope(value), ...(api ? ['--api', api] : []))
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.length < 14_000, 'fit one observation before the host cuts off the response')
  return JSON.parse(result.stdout)
}

test('the skill distinguishes published checks from static call paths and incomplete evidence', async (t) => {
  const { query } = evidence(t)
  const scenes = await query('describe', 'example', 'shore@base,shore@default')
  const summary = brief(scenes)
  assert.deepEqual(summary.index, scenes.index)
  const [base, temporal] = summary.items
  assert.deepEqual([base.variant, temporal.variant], ['base', 'default'])
  assert.equal(base.entry, scenes.items[0].entry)
  assert.deepEqual(base.callStates, temporal.callStates)
  assert.equal(base.omittedCalls, scenes.items[0].calls.length)
  assert.equal(base.checks.length, 2)
  assert.equal(temporal.checks.length, 4)
  const filtered = brief(scenes, '@everlight/rendering/features#temporalResolve')
  assert.equal(filtered.items[0].calls.length, 1)
  assert.deepEqual(filtered.items[0].calls, filtered.items[1].calls)
  assert.deepEqual(filtered.items[0].checks, base.checks)
  assert.deepEqual(filtered.items[1].checks, temporal.checks)
  assert.ok(filtered.items[0].checks.every((check: { scope: string }) => check.scope === 'plan'))
  assert.ok(filtered.items[1].checks.some((check: { scope: string }) => check.scope === 'recording'))
  for (const [i, row] of temporal.checks.entries()) {
    const original = scenes.items[1].checks[i]
    assert.deepEqual(row.artifact, original.artifact)
    assert.equal(row.profile, original.profile)
    assert.equal(row.status, 'matched')
    assert.equal(row.observed.outcome, row.scope === 'recording' ? 'submitted' : 'compiled')
    for (const [j, fact] of row.observed.facts.entries()) {
      const full = original.observed.facts[j]
      if (['passes', 'ran'].includes(full.id)) assert.equal(fact.omittedCount, full.value.length)
      else assert.deepEqual(fact, full)
    }
  }

  const result = await query('describe', 'example', 'calm,missing,passage@temporal,deskwar/gather')
  const selected = brief(result, '@everlight/rendering/features#terrain')
  assert.deepEqual(selected.missing, ['missing'])
  const [calm, passage, gather] = selected.items
  assert.equal(calm.calls.length, 1)
  assert.equal(calm.calls[0].state, 'excluded')
  assert.equal(calm.calls[0].guards[0].expression, 'ground')
  assert.equal(calm.calls[0].at.file, 'examples/rendering/water/stage.ts')
  assert.equal(calm.omittedCalls, result.items[0].calls.length - 1)
  assert.equal(passage.checks[0].status, 'matched')
  assert.equal(passage.checks[0].observed.outcome, 'rejected')
  assert.equal(passage.checks[0].observed.facts[0].value.context.id, 'frame.position')
  assert.deepEqual(gather.calls, [])
  assert.ok(gather.callStates.unknown > 0)
  assert.deepEqual(gather.incomplete, result.items[2].incomplete)
  assert.ok(gather.incomplete.length > 0)

  const [stale, unverified] = scenes.items[0].checks
  Object.assign(stale, { status: 'stale', changed: ['engine'] })
  Object.assign(unverified, { status: 'unverified', observed: null, artifact: null })
  const [changed, absent] = brief(scenes).items[0].checks
  assert.equal(changed.status, 'stale')
  assert.deepEqual(changed.changed, ['engine'])
  assert.deepEqual(absent, unverified)
  Object.assign(stale, { status: 'failed', changed: [] })
  assert.equal(brief(scenes).items[0].checks[0].status, 'failed')
  stale.observed.outcome = 'measured'
  const bad = pipe(envelope(scenes))
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /outcome/)
  assert.equal(bad.stdout, '')
})

test('a broken pipe, a CLI rejection or a different resource cannot look like an empty summary', () => {
  for (const input of [
    '',
    '{',
    '{"ok":false,"error":{"code":"example.missing"}}',
    envelope({ items: [] }),
  ]) {
    const result = pipe(input)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.ok(result.stderr)
  }
  assert.match(pipe('{}', '--api', 'terrain').stderr, /module#symbol/)
})
