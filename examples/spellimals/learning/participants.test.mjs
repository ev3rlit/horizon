import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarize, template } from './participants.mjs'

// Test inputs only. Never write these rows into the study.
function fixture() {
  const sheet = template()
  sheet.revision = 'test version'
  sheet.setup = 'synthetic conditions'
  for (const row of sheet.rows) {
    const developer = row.role === 'developer'
    row.source = 'synthetic'
    row.elapsedMs = developer ? 2700000 : 600000
    row.installWaitMs = 1000
    row.computeWaitMs = 2000
    if (developer) row.scores = [-1, -1]
    const steps = developer
      ? 'install firstGame observe action reward termination firstBatch train4 weightUpdate reload difference change target nextReward rescore reproduce'
      : 'recommend target change difference nextBattle'
    row.events = steps
      .split(' ')
      .map((kind, i) => ({ atMs: (i + 1) * 3000, kind, note: 'synthetic ' + kind }))
  }
  return sheet
}

test('blank reservations, rehearsal, automation and authors do not supply real participants', () => {
  const empty = summarize(template())
  assert.equal(empty.actual.developer.status, '미측정')
  assert.equal(empty.actual.player.total, 0)
  const sheet = fixture()
  const full = summarize(sheet)
  assert.deepEqual(full.actual, empty.actual)
  assert.equal(full.rehearsal.player.status, '통과')
  assert.equal(full.rehearsal.developer.independent, 3)
  sheet.rows[1].source = 'author'
  sheet.rows[2].source = 'automation'
  sheet.rows.push({ ...template().rows[0], id: 'D09' })
  const output = summarize(sheet)
  assert.equal(output.rehearsal.developer.status, '판정 보류')
  assert.equal(output.rehearsal.developer.total, 1)
  assert.equal(output.excluded.length, 3)
  assert.deepEqual(output.actual, empty.actual)
})

test('help, timeout and missing steps stay in the denominator, installation and compute waits stay on the clock', () => {
  const sheet = fixture()
  const [a, b, c, x, y] = sheet.rows
  a.events.unshift(
    ...['error', 'retry', 'wrongChoice', 'help'].map((kind, i) => ({ kind, atMs: i, note: 'note' })),
  )
  b.elapsedMs++
  c.events.pop()
  x.events.push({ kind: 'timeout', note: 'stopped', atMs: x.elapsedMs })
  const { developer, player } = summarize(sheet).rehearsal
  assert.equal(developer.total, 3)
  assert.equal(developer.independent, 0)
  assert.equal(developer.status, '미달')
  const [help, late, stopped] = developer.results
  assert.equal(help.firstError.atMs, 0)
  assert.deepEqual([help.assistance, help.retries, help.wrongChoices], [1, 1, 1])
  assert.equal(late.timeout, true)
  assert.equal(stopped.lastSuccess, 'rescore')
  assert.deepEqual(stopped.missing, ['reproduce'])
  assert.equal(player.independent, 2)
  assert.equal(player.status, '통과')
  y.events.pop()
  assert.equal(summarize(sheet).rehearsal.player.status, '미달')
})

test('same submission must pass every stage and both rescores, with zero prohibited edits or damage', () => {
  const sheet = fixture()
  const [a, b, c, p] = sheet.rows
  a.scores = [-1, -0.7]
  assert.equal(summarize(sheet).rehearsal.developer.independent, 2)
  b.events.shift()
  assert.equal(summarize(sheet).rehearsal.developer.status, '미달')
  a.scores = [-1, -1]
  b.events.unshift({ kind: 'install', atMs: 1, note: 'installed' })
  for (const key of ['battle', 'transport', 'trainer']) {
    c.edits[key] = 1
    const result = summarize(sheet).rehearsal.developer
    assert.equal(result.independent, 2)
    assert.equal(result.status, '미달')
    c.edits[key] = 0
  }
  p.duplicateApplications = 1
  assert.equal(summarize(sheet).rehearsal.player.status, '미달')
  p.duplicateApplications = 0
  p.originalDamaged = true
  assert.equal(summarize(sheet).rehearsal.player.status, '미달')
})

test('duplicate identity across roles, invalid clock or counts, and mixed setup cannot alter results', () => {
  const invalid = [
    (rows) => {
      rows[5].id = rows[0].id
    },
    (rows) => {
      rows[0].elapsedMs = 2000
    },
    (rows) => {
      rows[0].events[3].atMs = 1
    },
    (rows) => {
      rows[0].events[3].kind = 'unverified'
    },
    (rows) => {
      rows[0].edits.transport = -1
    },
    (rows) => {
      rows[0].setup = 'changed'
    },
    (rows) => {
      rows[5].duplicateApplications = NaN
    },
    (rows) => {
      rows.push({ ...rows[5], id: 'P04' })
    },
  ]
  for (const change of invalid) {
    const sheet = fixture()
    change(sheet.rows)
    assert.throws(() => summarize(sheet))
  }
  const sheet = template()
  sheet.rows[0].source = 'participant'
  assert.throws(() => summarize(sheet), /Missing revision/)
  sheet.revision = 'test'
  sheet.setup = 'test'
  assert.throws(() => summarize(sheet), /invalid time/)
})
