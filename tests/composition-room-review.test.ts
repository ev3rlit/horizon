import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { declarationWriter } from '../packages/engine/src/authoring'
import {
  after,
  component,
  emit,
  entity,
  event,
  increment,
  ref,
  seconds,
  when,
  type Result,
} from '../packages/engine/src/composition'
import {
  inspectRoom,
  projectRoom,
  compileNetwork,
  network,
  grant,
  replicate,
  serverOnly,
  visibleTo,
  replicationContract,
  type RoomState,
} from '../packages/engine/src/network'
import { command } from '../packages/engine/src/domains'
import { memoryStore } from '../packages/engine/src/persistence'
import { reviewer } from '../packages/engine/src/review'
import { languageTools } from '../packages/engine/src/language'

function value<T>(outcome: Result<T>): T {
  assert.ok(outcome.ok, JSON.stringify(outcome))
  return outcome.value
}
async function fixture() {
  const store = memoryStore()
  const count = ref('Visit', 'people')
  const visible = replicate(count, serverOnly(), visibleTo('Ada'))
  const plan = compileNetwork(
    network(
      entity(
        'Visit',
        component('people', 2),
        component('private', 81011),
        when(
          event('enter'),
          increment('people', 1),
          emit('checkedIn'),
          after(seconds(2), increment('people', -1), emit('checkedOut')),
        ),
      ),
      command('walkIn', 'enter', 'Visit'),
      grant('Ada', 'walkIn'),
      visible,
      replicationContract('venue', 1, visible),
    ),
  )
  const host = value(await plan.rooms(store).create('exhibition'))
  const joined = value(await host.exchange('Ada', { kind: 'join', version: 1 }))
  assert.equal(joined.kind, 'snapshot')
  value(
    await host.exchange('Ada', {
      kind: 'act',
      id: 'walkIn',
      session: host.session,
      epoch: joined.epoch,
      version: 1,
      sequence: 1,
    }),
  )
  value(await host.advanceTo(0.5))
  await host.close()
  const entry = value(await store.read('network/rooms/exhibition'))!
  return { doc: JSON.parse(entry.text) as RoomState, store, entry }
}

test('Offline room inspection separates past outputs from future work. Projected packets contain no history, other clients or internal events', async () => {
  const { doc, store, entry } = await fixture()
  const room = { slot: 'exhibition', revision: 3, peers: 1, receipts: 1, pending: 1 }
  const before = { room, entities: 1, rules: 1, time: 0.5, outputs: 0, recovered: 0 }
  const after = { ...before, time: 2, outputs: 1 }
  assert.deepEqual(value(inspectRoom(doc)), before)
  assert.deepEqual(value(inspectRoom(doc, 2)), after)
  assert.deepEqual(value(inspectRoom(doc)), before)
  const a = value(projectRoom(doc, 'Ada'))
  assert.equal(a.kind, 'snapshot')
  assert.equal(a.fields[0].value, 3)
  assert.deepEqual(a.actions, [{ id: 'walkIn' }])
  assert.equal(a.processed, 1)
  assert.equal(value(projectRoom(doc, 'Ada', 2)).fields[0].value, 2)
  const b = value(projectRoom(doc, 'Bo', 2))
  assert.deepEqual(b.fields, [])
  assert.equal(b.processed, 0)
  assert.doesNotMatch(JSON.stringify(b), /Ada|walkIn|people|checked|receipt|outbox|private|81011/)
  assert.deepEqual(value(await store.read('network/rooms/exhibition')), entry)
  for (const format of ['json', 'yaml'] as const) {
    const source = { name: 'demo.' + format, format, text: value(declarationWriter(format)(doc)) }
    const tools = reviewer()
    assert.deepEqual(tools.validate(source), { ok: true, kind: 'room', entities: 1, rules: 1, room })
    assert.deepEqual(tools.preview({ ...source, through: 2 }), { ok: true, kind: 'room', ...after })
    assert.deepEqual(languageTools().diagnostics(source), [])
  }
})

test('Every stored reference retains its own original source range, including both ends of policy conflicts', async () => {
  const { doc } = await fixture()
  for (const [change, paths] of [
    [
      (bad: RoomState) => {
        bad.history[0].deliveries[0].receipt.sequence = 17
      },
      [['history', 0, 'deliveries', 0, 'receipt', 'sequence']],
    ],
    [
      (bad: RoomState) => {
        bad.history[0].deliveries[0].receipt.peer = 'Bo'
      },
      [['history', 0, 'deliveries', 0, 'receipt', 'peer']],
    ],
    [
      (bad: RoomState) => {
        bad.outbox[0].output.name = 'other'
      },
      [['outbox', 0, 'output', 'name']],
    ],
    [
      (bad: RoomState) => {
        bad.snapshot.cursor = 22
      },
      [['snapshot', 'cursor']],
    ],
    [
      (bad: RoomState) => {
        bad.policy.grants![0].action = 'removed'
      },
      [['policy', 'grants', 0, 'action']],
    ],
    [
      (bad: RoomState) => {
        bad.policy.fields[0].policies = []
      },
      [
        ['policy', 'fields', 0, 'policies'],
        ['policy', 'contracts', 0, 'fields', 0, 'policies', 0],
      ],
    ],
  ] as const)
    for (const format of ['json', 'yaml'] as const) {
      const bad = structuredClone(doc)
      change(bad)
      const source = { name: 'corrupt.' + format, format, text: value(declarationWriter(format)(bad)) }
      const result = reviewer().preview(source)
      assert.ok(!result.ok)
      assert.deepEqual(
        result.locations.map((item) => item.source),
        paths,
      )
      assert.ok(result.locations.every((item) => item.match === 'exact'))
      assert.deepEqual(languageTools().diagnostics(source), result.locations)
      assert.equal(projectRoom(bad, 'Bo').ok, false)
    }
})

test('The inspector returns only aggregate counts by default or a single explicit projection and leaves the input untouched', async (t) => {
  const { doc } = await fixture()
  const base = mkdtempSync(join(tmpdir(), 'room-view-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const path = join(base, 'room.yaml')
  const source = value(declarationWriter('yaml')(doc))
  writeFileSync(path, source)
  function inspect(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/inspect-game.ts', path, '--at=2s', ...args],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, 0, result.stderr + result.stdout)
    assert.doesNotMatch(result.stdout, /checkedIn|checkedOut|private|81011|history|outbox|grants/)
    return JSON.parse(result.stdout)
  }
  const report = inspect()
  assert.equal(report.kind, 'room')
  assert.equal(report.room.pending, 1)
  assert.equal(report.outputs, 1)
  assert.deepEqual(inspect('--peer=Bo').value.fields, [])
  const visible = inspect('--peer=Ada').value
  assert.equal(visible.fields[0].value, 2)
  assert.equal(visible.processed, 1)
  assert.equal(readFileSync(path, 'utf8'), source)
})
