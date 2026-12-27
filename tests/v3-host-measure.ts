/** 03 smoke counters. Only pass --persistent when collecting the separate 04 baseline. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { ui, observeInterface, type UISession } from 'everlight-engine/ui'
import { jsxs } from 'everlight-engine/ui/jsx-runtime'
import { openExample } from '../examples/interface-intent/live.js'
import { value } from '../examples/interface-intent/shop-network.js'

const inputs = ['scout', 'counter', 'jsx', 'function'] as const
type Input = (typeof inputs)[number]

function observations(id: 'scout' | 'counter') {
  const game = openExample({ initial: 50 }),
    client = game.connect('Ada', true),
    store = observeInterface(client, id)
  try {
    const initial = value(store.refresh()),
      published = store.getSnapshot()
    const stats = game.stats(),
      before = store.inspect()
    const replies = Array.from({ length: 8 }, () => initial)
    const start = process.hrtime.bigint()
    for (let i = 0; i < 8; i++) replies[i] = value(store.refresh())
    const elapsedNs = Number(process.hrtime.bigint() - start)
    const after = store.inspect(),
      reads = game.stats()
    const sample = {
      elapsedNs,
      reads: reads.reads - stats.reads,
      checks: reads.checks - stats.checks,
      builds: reads.builds - stats.builds,
      snapshots: after.snapshots - before.snapshots,
      submissions: reads.submissions - stats.submissions,
      notifications: after.notifications - before.notifications,
    }
    assert.deepEqual(
      [sample.reads, sample.checks, sample.builds, sample.submissions, sample.notifications],
      [8, 8, 0, 0, 0],
    )
    assert.ok(replies.every((v) => v === initial))
    assert.equal(store.getSnapshot(), published)
    if (id === 'scout') game.scout.change(1)
    else game.shop.change('gift', 1)
    const changed = value(store.refresh())
    assert.notEqual(changed, initial)
    const updates = store.inspect().snapshots - after.snapshots
    assert.equal(updates, 1)
    client.authenticate('Bo')
    const revoked = store.getSnapshot() === null
    assert.ok(revoked)
    assert.equal(store.submit(changed, id === 'scout' ? 'potion' : 'buy', 1).ok, false)
    return { ...sample, updates, revoked, K: sample.snapshots }
  } finally {
    store.dispose()
    client.close()
    game.close()
  }
}

function links(path: 'jsx' | 'function') {
  const game = openExample({ initial: 50 })
  const clients = Array.from({ length: 8 }, () => game.connect('Ada', true))
  const sessions: UISession[] = []
  try {
    const readout = value(
      ui.normalize(
        ui.define({
          kind: 'widget',
          id: 'readout',
          version: 1,
          inputs: { hp: { type: 'number' } },
          body: ui.text('hp', ui.input('hp')),
        }),
      ),
    )
    const ref = ui.ref('kit', 'readout', 1)
    const use = ui.use('meter', ref, { hp: ui.input('hp') })
    const body =
      path === 'function' ? ui.group('panel', [use]) : jsxs('group', { children: [use] }, 'panel')
    const raw = ui.define({
      kind: 'widget',
      id: 'scout',
      version: 1,
      inputs: { hp: { type: 'number' } },
      body,
    })
    const catalog = { kit: [readout] }
    const source = value(ui.normalize(raw))
    assert.equal(value(ui.compile(raw, catalog)).linkCounts.normalizations, 1)
    const stats = game.stats(),
      basis = new Set<string>()
    let normalizations = 0,
      references = 0,
      sources = 0
    const start = process.hrtime.bigint()
    for (const [i, c] of clients.entries()) {
      const current = c.call({ op: 'get', id: source.id })
      if (!current.ok) throw Error(current.error.code)
      const target = current.value as import('everlight-engine/interface').PublicTarget
      if (target.view.id !== source.id || !target.basis || !target.canSubmit) throw Error('forbidden')
      basis.add(target.basis)
      const linked = value(ui.compile(source, catalog))
      sources += linked.linkCounts.sources
      normalizations += linked.linkCounts.normalizations
      references += linked.linkCounts.references
      const ready = value(
        linked.prepare(
          { id: 'owner' + i, inputs: { hp: target.view.fields.hp.value } },
          { mode: 'live' },
        ),
      )
      sessions.push(value(ready.commit()))
    }
    const elapsedNs = Number(process.hrtime.bigint() - start)
    const after = game.stats()
    const checks = after.checks - stats.checks
    assert.equal(checks, 8)
    assert.equal(basis.size, 8)
    assert.equal(references, 8)
    assert.equal(sources, 16)
    assert.equal(new Set(sessions).size, 8)
    assert.ok(sessions.every((s) => s.read()?.children[0].children[0].props.text === 50))
    assert.equal(after.submissions, 0)
    return {
      elapsedNs,
      checks,
      independent: sessions.length,
      sources,
      references,
      normalizations,
      K: normalizations,
    }
  } finally {
    for (const s of sessions) s.dispose()
    for (const c of clients) c.close()
    game.close()
  }
}

const persistent = process.argv.includes('--persistent')
const warmups = persistent ? 10 : 2,
  total = persistent ? 100 : 8,
  runs = persistent ? 5 : 1
const worker = process.argv.indexOf('--sample')
function sample(input: Input) {
  return input === 'scout' || input === 'counter' ? observations(input) : links(input)
}
if (worker >= 0) {
  const input = inputs.find((v) => v === process.argv[worker + 1])
  assert.ok(input)
  const samples = Array.from({ length: warmups + total }, (_, index) => ({
    index,
    warmup: index < warmups,
    ...sample(input),
  }))
  console.log(JSON.stringify({ input, pid: process.pid, warmups, total, samples }))
} else {
  const directory = join(
    'artifacts/semantic-spatial-interface/v3/host',
    new Date().toISOString().replaceAll(':', '-'),
  )
  mkdirSync(directory, { recursive: true })
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const file = fileURLToPath(import.meta.url)
  for (const input of inputs)
    for (let run = 1; run <= runs; run++) {
      const output = execFileSync(
        process.execPath,
        ['--import', 'tsx', file, '--sample', input, ...(persistent ? ['--persistent'] : [])],
        { encoding: 'utf8' },
      )
      const data = JSON.parse(output)
      assert.equal(data.samples.length, warmups + total)
      const samples = data.samples.filter((s: { warmup: boolean }) => !s.warmup)
      assert.equal(samples.length, total)
      const K = samples.reduce((sum: number, s: { K: number }) => sum + s.K, 0)
      const path = join(directory, input + '-' + run + '.json')
      writeFileSync(
        path,
        JSON.stringify(
          {
            mode: persistent ? '04' : '03',
            commit,
            node: process.version,
            platform: process.platform,
            arch: process.arch,
            run,
            ...data,
            K,
          },
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      )
      console.log(JSON.stringify({ path, K, first: samples[0] }))
    }
}
