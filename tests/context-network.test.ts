import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import {
  compileContexts,
  set,
  read,
  call,
  literal,
  select,
  type ContextProgram,
} from '../packages/engine/src/context'
import { memoryStore, compilePersistence, persistence } from '../packages/engine/src/persistence'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import {
  replica,
  compileNetwork,
  network,
  replicate,
  replicatedContexts,
  serverOnly,
  type NetworkHost,
} from '../packages/engine/src/network'
import {
  entity,
  component,
  event,
  cue,
  seconds,
  ref,
  when,
  chance,
  P,
  payload,
  changed,
  emit,
  sequence,
  multiply,
  increment,
  type Output,
  type Snapshot,
} from '../packages/engine/src/composition'
import { asIssue, type Result } from '../packages/engine/src/result'

const program: ContextProgram = {
  version: 1,
  inputs: [
    {
      id: 'game.difficulty',
      type: 'number',
      default: 1,
      integer: true,
      min: 1,
      max: 3,
      authority: ['server'],
      scopes: ['game'],
      boundary: 'tick',
      persistence: 'simulation',
    },
    {
      id: 'locale.language',
      type: 'string',
      default: 'ko-KR',
      choices: ['ko-KR', 'en-US', 'ja-JP'],
      persistence: 'profile',
    },
    {
      id: 'ui.scale',
      type: 'number',
      unit: 'ratio',
      default: 1,
      min: 0.75,
      max: 2,
      persistence: 'profile',
    },
    { id: 'debug', type: 'boolean', default: false },
  ],
  derived: [
    { id: 'rules.factor', type: 'number', value: read('game.difficulty'), boundary: 'tick' },
    {
      id: 'ui.size',
      type: 'number',
      unit: 'px',
      value: call('times', literal(16, 'px'), read('ui.scale')),
    },
    {
      id: 'ui.bonus',
      type: 'number',
      value: select(read('locale.language'), { 'en-US': literal(10) }, literal(0)),
    },
  ],
}
const contexts = compileContexts(program)
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('a local profile restores explicit preferences into a new player without preview, transient or simulation state', async () => {
  const storage = memoryStore()
  const runtime = contexts.create()
  const play = runtime.open({ id: 'play', kind: 'player' })
  play.apply([set('locale.language', 'ja-JP'), set('ui.scale', 1), set('debug', true)])
  runtime.open({
    id: 'preview',
    kind: 'preview',
    parent: 'play',
    values: { 'locale.language': 'en-US' },
  })
  const profile = play.profile()
  const slot = 'profiles/Ada'
  assert.equal(value(await storage.write(slot, 0, JSON.stringify(profile))), 1)
  runtime.dispose()
  const stored = JSON.parse(value(await storage.read(slot))!.text)
  assert.deepEqual(stored, {
    kind: 'everlight.contextProfile',
    version: 1,
    values: { 'locale.language': 'ja-JP', 'ui.scale': 1 },
  })
  const fresh = contexts.create()
  const parent = fresh.open({ id: 'project', values: { 'ui.scale': 1.5 } })
  const player = fresh.open({ id: 'newPlay', parent: parent.id, kind: 'player' }, { profile: stored })
  assert.equal(fresh.stats().subscriptions, 0)
  assert.equal(player.read('ui.size'), 16)
  assert.equal(player.inspect('ui.scale').provider, 'newPlay')
  assert.equal(player.read('locale.language'), 'ja-JP')
  assert.equal(player.read('debug'), false)
  const before = fresh.snapshot()
  for (const [key, data, code] of [
    ['game.difficulty', 3, 'context.profile'],
    ['ui.size', 80, 'context.profile'],
    ['debug', true, 'context.profile'],
    ['ui.scale', 4, 'context.range'],
  ] as const) {
    const profile = { ...stored, values: { ...stored.values, [key]: data } }
    assert.throws(
      () => fresh.open({ id: 'other', kind: 'game' }, { profile }),
      (error) => {
        assert.deepEqual(asIssue(error).path, ['profile', 'values', key])
        return asIssue(error).code === code
      },
    )
    assert.deepEqual(fresh.snapshot(), before)
  }
  fresh.dispose()
})

const difficulty = 'game.difficulty'
const contract = {
  entity: 'Match',
  event: 'configure',
  fields: [{ key: difficulty, component: 'difficulty' }],
}
const update = { tick: 1_000_000, changes: [set(difficulty, 2)] }
const inputs = [
  cue(seconds(0.25), 'hit', 2, 'Hero'),
  cue(seconds(1), 'hit', 3, 'Hero'),
  cue(seconds(1.5), 'hit', 1, 'Hero'),
]
const seed = 19127

test('authority and tick contracts reject indirect presentation dependencies and scheduling escapes', () => {
  const bad = {
    ...program,
    derived: [
      ...program.derived!,
      { id: 'displayBonus', type: 'number', value: read('ui.bonus') },
      {
        id: 'game.attack',
        type: 'number',
        value: select(read('game.difficulty'), { '3': read('displayBonus') }, literal(1)),
        boundary: 'tick',
      },
    ],
  }
  assert.throws(
    () => compileContexts(bad),
    (error) => {
      assert.deepEqual(asIssue(error).path, ['derived', 4, 'value', 'cases', '3', 'read'])
      return asIssue(error).code === 'context.presentationRead'
    },
  )
  const untrusted = replicatedContexts(contexts, contract)
  assert.throws(() => untrusted.replay([update], inputs), /context.authority/)
  const config = replicatedContexts(contexts, contract, { authority: 'server' })
  assert.throws(
    () =>
      replicatedContexts(contexts, { ...contract, fields: [{ key: 'ui.bonus', component: 'bonus' }] }),
    /context.presentationRead/,
  )
  assert.throws(() => config.ref('locale.language'), /context.presentationRead/)
  assert.throws(
    () => config.replay([{ ...update, changes: [set(difficulty, 5)] }], inputs),
    /context.range/,
  )
  assert.throws(
    () => config.replay([{ ...update, changes: [...update.changes, set('ui.scale', 1)] }], inputs),
    /context.boundary/,
  )
  assert.throws(() => config.replay([update, update], inputs), /context.tick/)
  assert.throws(
    () => config.replay([update], [cue(seconds(1), 'configure', { difficulty: 3 }, 'Match')]),
    /context.reserved/,
  )
  assert.deepEqual(config.replay([update, { ...update, tick: 1_000_001 }], inputs), [
    inputs[0],
    cue(seconds(1), 'configure', { difficulty: 2 }, 'Match'),
    ...inputs.slice(1),
  ])
})

function arena() {
  const settings = replicatedContexts(contexts, contract, { authority: 'server' })
  const factor = settings.ref(difficulty)
  const health = ref('Hero', 'health')
  const game = network(
    settings.fragment,
    entity(
      'Hero',
      component('health', 30),
      when(changed(factor), emit('difficultyChanged', payload('after'))),
      when(
        event('hit'),
        sequence(
          increment('health', multiply(-1, multiply(factor, payload()))),
          emit('health', health),
          chance(P(0.5), emit('spark', health)),
        ),
      ),
    ),
    replicate(health, serverOnly()),
  )
  const plan = compileNetwork(JSON.parse(JSON.stringify(game)))
  return { settings, plan, health, factor }
}
const clock = [250_000, 999_999, 1_000_000, 1_000_001, 1_500_000]
async function run(edited: boolean, resume?: Snapshot) {
  const { settings, plan, factor, health } = arena()
  const events: Output[] = []
  const observers = { onEmit: (event: Output) => events.push(event) }
  const script = settings.replay([update], inputs)
  const host: NetworkHost = resume
    ? value(plan.resume('restored', resume, observers))
    : plan.server('arena', { seed, inputs: script, ...observers })
  const save = compilePersistence(persistence('Arena', 1), memoryStore())
  const players = ['Ada', 'Bo'].map((id, index) => {
    const client = replica(id)
    value(client.accept(value(host.join(id))))
    const local = contexts.create()
    const profile = local.open({
      id,
      kind: 'player',
      values: { 'locale.language': index ? 'en-US' : 'ko-KR' },
    })
    const mirror = settings.mirror(client)
    const notifications: number[] = []
    mirror.subscribe('rules.factor', (v) => notifications.push(Number(v)))
    return { client, profile, local, mirror, notifications }
  })
  const snapshots: Snapshot[] = []
  const checkpoints: Snapshot[] = []
  const trace: unknown[] = []
  const [ada, bo] = players
  try {
    assert.notEqual(ada.profile.read('locale.language'), bo.profile.read('locale.language'))
    const denied = ada.client.command(factor, 3)
    assert.equal(!denied.ok && denied.error.code, 'network.authority')
    const before = host.snapshot()
    const forged = host.receive('Ada', {
      kind: 'command',
      version: 1,
      session: host.session,
      epoch: ada.client.epoch,
      sequence: 1,
      field: 'Match.difficulty',
      value: 3,
    })
    assert.equal(!forged.ok && forged.error.code, 'network.authority')
    assert.deepEqual(host.snapshot(), before)
    for (const tick of clock) {
      if (resume && tick <= resume.tick) continue
      value(host.advanceToTick(tick))
      if (edited && tick === 999_999) {
        const last = host.snapshot()
        ada.profile.apply([set('locale.language', 'ja-JP'), set('ui.scale', 1.5)])
        assert.equal(ada.profile.read('ui.size'), 24)
        assert.equal(bo.profile.read('ui.size'), 16)
        assert.equal(bo.profile.read('locale.language'), 'en-US')
        assert.deepEqual(host.snapshot(), last)
      }
      const values = []
      for (const { client, mirror } of players) {
        const packet = value(host.frame(client.id, client.cursor))
        assert(!JSON.stringify(packet).match(/locale|ui\.scale|ko-KR|en-US|ja-JP/))
        value(client.accept(packet))
        assert.equal(value(client.accept(packet)).applied, false)
        mirror.sync()
        assert.equal(mirror.sync().scopes.length, 0)
        assert.equal(mirror.read('rules.factor'), host.read(factor))
        assert.equal(client.read(health), host.read(health))
        assert.equal(client.tick, tick)
        values.push([client.id, client.read(factor), client.read(health)])
      }
      trace.push([tick, host.read(factor), host.read(health), values])
      snapshots.push(host.snapshot())
      if (!resume && (tick === 999_999 || tick === 1_000_000)) {
        const slot = tick === 999_999 ? 'before' : 'after'
        value(await save.save(slot, host))
        const record = value(await save.load(slot))
        assert.doesNotMatch(
          JSON.stringify(record),
          /locale|ui\.scale|ko-KR|en-US|ja-JP|subscriptions|handle/,
        )
        checkpoints.push(record.snapshot)
      }
    }
    for (const player of players)
      assert.deepEqual(player.notifications, (resume?.tick ?? 0) < update.tick ? [2] : [])
    return { trace, snapshots, events, checkpoints }
  } finally {
    for (const player of players) {
      player.mirror.dispose()
      player.local.dispose()
      player.client.disconnect()
    }
    host.dispose()
  }
}
test('two locales, one authoritative tick and two save boundaries match an uninterrupted game and replay', async () => {
  const baseline = await run(false)
  const edited = await run(true)
  assert.deepEqual(edited, baseline)
  assert.deepEqual(
    baseline.events.filter((e) => e.name !== 'spark').map((e) => [e.time, e.name, e.value]),
    [
      [0.25, 'health', 28],
      [1, 'difficultyChanged', 2],
      [1, 'health', 22],
      [1.5, 'health', 20],
    ],
  )
  assert.deepEqual(
    baseline.checkpoints.map((s) => [s.tick, s.cursor]),
    [
      [999999, 1],
      [1000000, 3],
    ],
  )
  for (const snapshot of baseline.checkpoints) {
    assert.equal(snapshot.seed, seed)
    assert.equal(snapshot.inputs.filter((input) => input.event === 'configure').length, 1)
    const resumed = await run(false, snapshot)
    const offset = clock.indexOf(snapshot.tick) + 1
    assert.deepEqual(resumed.snapshots, baseline.snapshots.slice(offset))
    assert.deepEqual(resumed.trace, baseline.trace.slice(offset))
    assert.deepEqual(
      resumed.events,
      baseline.events.filter((e) => e.time > snapshot.tick / 1e6),
    )
  }
})

test('SQLite room handoff reopens the database before and after the rule tick without replaying acknowledged outputs', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'everlight-tick-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, 'arena.db')
  const sessions = new Set<string>()
  const baseline = await run(false)
  let after = 0
  for (const target of [999_999, 1_000_000, 1_500_000]) {
    const db = new DatabaseSync(file)
    try {
      const { plan, settings, health, factor } = arena()
      const rooms = plan.rooms(value(sqliteStore(db)))
      const room = value(
        !after
          ? await rooms.create('Arena', { seed, inputs: settings.replay([update], inputs) })
          : await rooms.resume('Arena'),
      )
      try {
        assert.ok(!sessions.has(room.session))
        sessions.add(room.session)
        assert.equal(room.outbox().length, 0)
        value(await room.advanceToTick(target))
        assert.deepEqual(room.snapshot(), baseline.snapshots[clock.indexOf(target)])
        assert.equal(room.read(health), target === 999_999 ? 28 : target === 1_000_000 ? 22 : 20)
        assert.equal(room.read(factor), target < 1_000_000 ? 1 : 2)
        const items = room.outbox()
        assert.deepEqual(
          items.map((x) => x.output),
          baseline.events.filter((e) => e.time > after / 1e6 && e.time <= target / 1e6),
        )
        assert.equal(
          items.filter((x) => x.output.name === 'difficultyChanged').length,
          Number(target === 1_000_000),
        )
        value(await room.acknowledge(room.revision))
        after = target
      } finally {
        await room.close()
      }
    } finally {
      db.close()
    }
  }
})

test('a tick projection excludes presentation callbacks and updates gravity and difficulty as one typed input', () => {
  const gravity = 'world.gravity'
  const plan = compileContexts(
    {
      ...program,
      inputs: [
        ...program.inputs,
        {
          id: gravity,
          type: 'number',
          unit: 'm/s2',
          default: 9.8,
          min: 0,
          max: 30,
          boundary: 'tick',
          persistence: 'simulation',
        },
      ],
      derived: [
        ...program.derived!,
        { id: 'frame.title', type: 'string', value: call('render.title', read('locale.language')) },
        { id: 'fall', type: 'number', unit: 'm/s2', boundary: 'tick', value: read(gravity) },
        {
          id: 'conditional',
          type: 'number',
          unit: 'm/s2',
          boundary: 'tick',
          value: select(read(difficulty), { '3': read('fall') }, literal(0, 'm/s2')),
        },
      ],
    },
    [
      {
        id: 'render.title',
        version: 1,
        inputs: [{ type: 'string' }],
        output: { type: 'string' },
        evaluate() {
          assert.fail('a server or replica executed a presentation operation')
        },
      },
    ],
  )
  const binding = replicatedContexts(
    plan,
    { ...contract, fields: [...contract.fields, { key: gravity, component: 'gravity' }] },
    { authority: 'server' },
  )
  const batch = binding.replay([{ tick: 7, changes: [set(gravity, 3.5), set(difficulty, 3)] }])
  assert.deepEqual(batch, [
    { event: 'configure', value: { difficulty: 3, gravity: 3.5 }, at: 0.000007, entity: 'Match' },
  ])
  const game = compileNetwork(binding.fragment)
  const server = game.server('orbit', { inputs: batch })
  const reduced = replicatedContexts(plan, contract, { authority: 'server' })
  const client = replica('Grace')
  assert.throws(() => binding.mirror(client), /context.unbound/)
  value(client.accept(value(server.join(client.id))))
  const view = binding.mirror(client)
  const partial = reduced.mirror(client)
  try {
    assert.throws(() => view.read('frame.title'), /context.missing/)
    assert.throws(() => partial.read(gravity), /context.unbound/)
    assert.throws(() => partial.inspect('fall'), /context.unbound/)
    assert.throws(() => partial.subscribe('conditional', () => {}), /context.unbound/)
    const log: number[][] = []
    view.subscribe(difficulty, () =>
      log.push([Number(view.read(gravity)), Number(view.read(difficulty))]),
    )
    value(server.advanceToTick(6))
    assert.equal(server.read(binding.ref(gravity)), 9.8)
    const invalid = server.send('configure', { gravity: 4, difficulty: 2.5 }, 'Match')
    assert.ok(!invalid.ok)
    assert.equal(server.read(binding.ref(gravity)), 9.8)
    value(server.advanceToTick(7))
    value(client.accept(value(server.frame(client.id, client.cursor))))
    const receipt = view.sync()
    assert.equal(receipt.tick, 7)
    assert.deepEqual(receipt.scopes[0].changed, [
      difficulty,
      gravity,
      'rules.factor',
      'fall',
      'conditional',
    ])
    assert.equal(view.read('conditional'), 3.5)
    assert.deepEqual(log, [[3.5, 3]])
  } finally {
    view.dispose()
    partial.dispose()
    client.disconnect()
    server.dispose()
  }
})
