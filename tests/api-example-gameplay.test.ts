import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { gradePad, solutionT3 } from '../evals/capability/api-document/pad.js'
import { evidence } from './fixtures/api-evidence.js'

test('E3: instance methods lead to the actual Gather calls and the two recorded game runs', async (t) => {
  const { query, checks } = evidence(t)
  const example = 'deskwar/gather'
  const guide = 'gameplay/gameplay#gather'
  const names = ['readGrants', 'grant', 'revoke'].map((name) => 'AbilitySystem.' + name)
  const api = await query('describe', 'api', names.join(','), '--module', 'gameplay')
  assert.equal(api.items.length, 3)
  const { items } = await query('describe', 'example', example + ',' + example + '@idle')
  assert.equal(items.length, 2)
  const [active, idle] = items
  assert.equal(active.variant, 'default')
  assert.equal(idle.variant, 'idle')
  assert.ok(active.guideRefs.includes(guide))
  for (const name of names) {
    const id = 'everlight-engine/gameplay#' + name + '@instance'
    const method = api.items.find((row: { id: string }) => row.id === id)
    assert.ok(method?.guideRefs.includes(guide), id)
    assert.ok(method?.exampleRefs.includes(example), id)
    const matches = await query('find', 'example', '--api', id)
    assert.equal(matches.total, 1)
    assert.equal(matches.items[0].id, example)
    const sites = active.calls.filter((c: { api: string }) => c.api === id)
    assert.ok(
      sites.some((c: { at: { file: string } }) => c.at.file === 'examples/deskwar/battle.ts'),
      id,
    )
  }

  const runs = checks.filter((c) => c.example === example)
  assert.equal(runs.length, 2)
  const stocks = []
  for (const entry of [active, idle]) {
    assert.equal(entry.checks.length, 1)
    const [check] = entry.checks
    const run = runs.find((c) => c.variant === entry.variant)
    assert.ok(run?.result)
    assert.equal(check.status, 'matched')
    assert.deepEqual(check.changed, [])
    assert.equal(check.basis, 'index')
    assert.equal(check.checkId, 'grants-and-stock')
    assert.equal(check.scope, 'gameplay')
    assert.equal(check.profile, 'cpu-20hz')
    assert.deepEqual(check.artifact, run.result.artifact)
    assert.deepEqual(check.observed, run.result.observed)
    assert.equal(check.observed.outcome, 'replayed')
    const facts = run.result.observed.facts
    const rows = facts.find((f) => f.id === 'rows')!.value as number[][]
    assert.deepEqual(
      rows.map(([tick]) => tick),
      [0, 40, 80, 81, 131, 160, 200],
    )
    assert.deepEqual(
      rows.map(([, count]) => count),
      entry === active ? [0, 1, 1, 0, 0, 1, 1] : [0, 0, 0, 0, 0, 0, 0],
    )
    if (entry === active)
      assert.deepEqual(facts.find((f) => f.id === 'handles')?.value, {
        retained: true,
        renewed: true,
        old: { status: 'Rejected', code: 'RemovedAbility', stateCommitted: false },
      })
    stocks.push(rows.map(([, , stock]) => stock))
  }
  assert.deepEqual(stocks, [
    [65, 71, 79, 79, 79, 87, 93],
    [65, 65, 67, 67, 67, 69, 69],
  ])
  const [ordered, baseline] = stocks
  assert.equal(ordered[2] - ordered[1] - (baseline[2] - baseline[1]), 6)
})

test('E3/T3: independent two-actor ledger rejects churn, missed payments and shared or stale state', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-pad-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let id = 0
  async function grade(source: string) {
    const file = join(dir, 'example-' + ++id + '.mts')
    writeFileSync(file, source)
    const { createPad } = await import(pathToFileURL(file).href)
    return gradePad(createPad)
  }
  assert.deepEqual(await grade(solutionT3), [])
  const broken = [
    ['if (!held) {', 'if (held) actor.revoke(held)\n    if (true) {'],
    ['actor.tryActivate(granted.value)', '/* no reward on entry */'],
    ['actor.tryActivate(held)', '{ /* base income instead of credit */ }'],
    ['if (held) actor.revoke(held)', 'if (held) { actor.tryActivate(held); actor.revoke(held) }'],
    ['!inside || !powered', '!inside'],
    ['starts.set(actor.id, tick)', 'starts.set(actor.id, 0)'],
    ['actor.id', '"shared"'],
    ['starts.set(actor.id, tick)', 'starts.set(actor.id, tick === 10 ? 3 : tick)'],
  ]
  for (const [from, to] of broken) {
    const source = solutionT3.replaceAll(from, to)
    assert.notEqual(source, solutionT3)
    assert.ok((await grade(source)).length > 0, to)
  }
})
