import { display } from './host-display.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { runtime } from '../../packages/engine/src/public.js'
import {
  spectatorView,
  type CommandRequest,
  type CommandScope,
} from '../../packages/engine/src/hosting/index.js'
import { replica } from '../../packages/engine/src/network/index.js'
import { memoryStore } from '../../packages/engine/src/persistence/store.js'
import { authorize, pin } from '../../packages/engine/src/observation/index.js'
import {
  choose,
  controls,
  decision,
  enter,
  exit,
  quorum,
} from '../../packages/engine/src/cinematic/director.js'
import { journal, lookup, submit, type Connection } from '../../packages/engine/src/cinematic/host.js'
import { digest } from '../../packages/engine/src/cinematic/data.js'
import { ok } from '../../packages/engine/src/cinematic/result.js'
import { cases, denied, fields, gamePlan, take } from './host-fixture.js'

async function liveRun(viewers: number, hidden = -200, ticks = cases['P3-A'].ticks) {
  const { room, session } = take(gamePlan('volatile', hidden).open('testRoom', 'journey7', { seed: 71 }))
  try {
    const live = runtime.host(session),
      store = memoryStore()
    const [world] = live.list()
    const host = room.commands!
    const conn = take(host.join('driver', 'Ada'))
    const captures = Array.from({ length: viewers }, (_, i) => {
      const watch = take(room.watch('seat' + i, i === 0 ? 'Ada' : 'Bo'))
      return {
        watch,
        view: spectatorView(watch),
        grant: authorize({
          id: 'public',
          scope: 'testWorld',
          generation: 3,
          fields: ['actor', 'arch', 'bank'],
          span: [0, ticks + 1],
        }),
      }
    })
    const trace: number[][] = [],
      publicTrace: unknown[] = [],
      sent: CommandRequest[] = [],
      saved: string[] = []
    const player = controls({ player: 'Ada', role: 'actor', generation: 3, owner: 'player' })
    const scene = take(enter(player, { generation: 3, channels: ['move', 'look'], owner: 'scene' }))
    const selection = decision([{ id: 'continue', required: [] }], 30, 300)
    const fixture = cases['P3-A']
    const command = (id: string) => {
      const q: CommandRequest = {
        kind: 'submit',
        version: 2,
        scope: conn.scope,
        epoch: conn.epoch,
        sequence: sent.length + 1,
        id,
      }
      assert.equal(take(conn.exchange(q)).kind, 'accepted')
      sent.push(q)
    }
    const decisions = new Map<number, ReturnType<typeof select>>()
    function select(o: Parameters<typeof choose>[0], previous?: Parameters<typeof choose>[2]) {
      return take(
        choose(
          o,
          {
            shots: [
              { id: 'arch', field: 'arch', pages: ['actor'], zoom: 1 },
              { id: 'bank', field: 'bank', pages: ['cart'], zoom: 2 },
              { id: 'private', field: 'hidden' },
            ],
            safe: 'fixed',
          },
          previous,
        ),
      )
    }
    const output = viewers > 0 ? await display() : undefined
    await output?.tick(0, Number(live.read(world, fields[0])))
    for (let i = 1; i <= ticks; i++) {
      if (i === 7201) {
        assert.equal(take(player.input('move', 83, 'down')), 'player')
        command('move')
      }
      if (i === fixture.boardTick) command('board')
      if (i === fixture.activateTick) command('activate')
      if (i >= 30 && i <= 330) take(selection.resolve(i))
      live.step(world, 1)
      const values = fields.slice(0, 5).map((f) => live.read(world, f)!)
      await output?.tick(i, values[0])
      if (i === 7200) take(exit(player, scene, 'normal'))
      if (i % 600 === 0) {
        const text = JSON.stringify(live.snapshot(world))
        const revision = take(await store.write('journey7', saved.length, text))
        const entry = take(await store.read('journey7'))
        assert.equal(entry?.revision, revision)
        assert.equal(entry?.text, text)
        saved.push(digest(JSON.parse(text)))
      }
      const progress = take(host.inspect(conn.scope.participantId))
      trace.push([
        i,
        ...values,
        sent.length,
        saved.length,
        progress.acceptedThrough,
        progress.finalizedThrough,
      ])
      for (const [index, { watch, view, grant }] of captures.entries()) {
        const frame = take(watch.poll(view.after))
        assert.equal(frame.point.steps, i)
        take(view.accept(frame))
        if (index === 0) continue
        assert.equal(view.read(fields[5]), undefined)
        const actor = view.read(fields[0])
        assert.equal(actor, values[0])
        const o = take(
          pin(
            {
              source: index === 3 ? 'take' : 'public',
              scope: 'testWorld',
              generation: 3,
              revision: 7,
              at: i,
              committedThrough: i,
              values: { actor, arch: 70, bank: i >= 40 ? 82 : 68 },
            },
            grant,
          ),
        )
        const selected = select(o, decisions.get(index))
        decisions.set(index, selected)
        if (index === 1)
          publicTrace.push([selected.id, selected.score, selected.zoom, selected.pages, selected.reason])
        o.release()
      }
      if (i === 330) assert.equal(selection.inspect().resolved?.reason, 'timeout')
      if (i === 7200) assert.deepEqual(values, [0, 0, 0, 0, 0])
    }
    for (const { watch, grant } of captures) {
      watch.close()
      grant.revoke()
    }
    return { trace, saved, publicTrace, submissions: output?.close() ?? [] }
  } finally {
    take(room.close())
  }
}

test('P3-A and P4-C · real game state, authorized commands and reward match every tick across zero, one and four readers', async () => {
  const solo = await liveRun(0)
  const player = await liveRun(1)
  const observed = await liveRun(4)
  assert.equal(solo.trace.length, 7800)
  assert.equal(solo.submissions.length, 0)
  assert.equal(player.submissions.length, 2881)
  assert.deepEqual(observed.submissions, player.submissions)
  assert.deepEqual(solo.trace.at(-1)?.slice(1, 7), [1, 1, 1, 1, 9, 3])
  assert.deepEqual(player.trace, solo.trace)
  assert.deepEqual(observed.trace, solo.trace)
  assert.equal(solo.saved.length, 13)
  assert.deepEqual(player.saved, solo.saved)
  assert.deepEqual(observed.saved, solo.saved)
})

test('P4-A · a real spectator cannot observe hidden world coordinates through score, zoom, pages or diagnostics', async () => {
  const [left, right] = cases['P4-A'].hiddenX
  const a = await liveRun(2, left, 90),
    b = await liveRun(2, right, 90)
  assert.deepEqual(a.publicTrace, b.publicTrace)
  assert.deepEqual(a.publicTrace[0], ['arch', 70, 1, ['actor'], 'score'])
  assert.deepEqual(a.publicTrace.at(-1), ['bank', 82, 2, ['cart'], 'score'])
})

test('P4-D · a damaged original can never authorize a second non-idempotent move', async () => {
  const { room, session } = take(gamePlan('volatile').open('testRoom', 'journey7', { seed: 71 }))
  try {
    const live = runtime.host(session)
    const [world] = live.list()
    const connection = take(room.commands!.join('driver', 'Ada'))
    const intent = { key: ['journey7', 'actor', 'move', '1'], id: 'move' }
    const ledger = journal(() => ok(undefined))
    assert.equal(take(await submit(ledger, connection, intent, 1)).status, 'accepted')
    live.step(world, 1)
    assert.equal(live.read(world, fields[0]), 1)
    const original = ledger.save()[0]
    const request = original.request
    const scope = request.scope
    for (const change of [
      { sequence: 2 },
      { epoch: 2 },
      { id: 'board' },
      { scope: { ...scope, roomId: 'elsewhere' } },
      { scope: { ...scope, generation: scope.generation + 1 } },
      { scope: { ...scope, ownerTerm: scope.ownerTerm + 1 } },
      { scope: { ...scope, session: 'other' } },
      { scope: { ...scope, participantId: 'other' } },
    ]) {
      const recovered = journal(() => ok(undefined))
      denied(recovered.restore([{ ...original, request: { ...request, ...change } }]), 'cine.checkpoint')
      assert.deepEqual(recovered.save(), [])
      denied(await submit(recovered, connection, intent, 2), 'cine.checkpoint')
    }
    const recovered = journal(() => ok(undefined))
    denied(recovered.restore([{ ...original, key: ['another'] }]), 'cine.checkpoint')
    take(recovered.restore(JSON.parse(JSON.stringify(ledger.save()))))
    denied(await submit(recovered, connection, intent, 2), 'cine.uncertain')
    live.step(world, 1)
    assert.equal(live.read(world, fields[0]), 1)
    assert.equal(take(room.commands!.inspect(scope.participantId)).acceptedThrough, 1)
    const second = { key: ['journey7', 'actor', 'move', '2'], id: 'move' }
    assert.equal(take(await submit(recovered, connection, second, 2)).status, 'accepted')
    const log = recovered.save()
    const next = journal(() => ok(undefined))
    denied(next.restore(log.slice(1)), 'cine.checkpoint')
    denied(next.restore(log.toReversed()), 'cine.checkpoint')
    take(next.restore(log))
  } finally {
    take(room.close())
  }
})

test('P4-D · vote once, lose replies, reconnect, evict both transport decisions and recover the game receipt after a durable restart', async () => {
  const fixture = cases['P4-D']
  const vote = quorum(fixture.voters, fixture.required)
  assert.equal(take(vote.vote('ada')), false)
  assert.equal(take(vote.vote('ada')), false)
  denied(vote.vote(fixture.late), 'cine.authority')
  assert.equal(take(vote.vote('bo')), true)
  assert.equal(take(vote.vote('cy')), false)
  const store = memoryStore()
  const plan = gamePlan('durable')
  let room = take(await plan.openDurable('testRoom', 'journey7', { mode: 'create', seed: 71, store }))
  const key = fixture.key
  const intent = { key, id: 'activate', value: 9 }
  const exchanges: string[] = []
  const saved = async () => {
    const client = replica('Ada')
    take(client.accept(take(await room.poll('driver', 'Ada')).packet))
    return fields.slice(0, 5).map((f) => client.read(f))
  }
  function connect(who: { scope: CommandScope; epoch: number }, drop = false): Connection {
    return {
      ...who,
      exchange: async (message) => {
        exchanges.push(message.kind)
        const reply = await room.exchange('driver', message)
        if (drop) throw Error('reply lost')
        return reply
      },
    }
  }
  const book = () =>
    journal(async (original) => {
      const [, , activated, reward, token] = await saved()
      if (!activated || digest(original.key) !== digest(key)) return ok(undefined)
      return ok({ key, fingerprint: digest(['activate', token]), result: { activated, reward } })
    })
  try {
    const ledger = book()
    const who = take(await room.join('driver', 'Ada'))
    const stopped = new AbortController()
    stopped.abort()
    denied(await submit(ledger, connect(who), intent, 1, stopped.signal), 'cine.cancelled')
    assert.equal(exchanges.length, 0)
    // A transport failure before delivery cannot authorize an automatic replay.
    const undelivered: Connection = {
      ...who,
      exchange() {
        throw Error('disconnected')
      },
    }
    denied(await submit(ledger, undelivered, intent, 1), 'cine.uncertain')
    assert.equal(take(await submit(ledger, connect(who), intent, 1)).status, 'notAccepted')
    assert.deepEqual(exchanges, ['lookup'])
    const lost = connect(who, true)
    const results = await Promise.all([submit(ledger, lost, intent, 1), submit(ledger, lost, intent, 1)])
    for (const r of results) denied(r, 'cine.uncertain')
    assert.deepEqual(exchanges, ['lookup', 'submit'])
    denied(await submit(ledger, lost, { ...intent, value: 8 }, 2), 'cine.conflict')
    denied(
      await lookup(ledger, { ...lost, scope: { ...who.scope, participantId: 'other' } }, key),
      'cine.authority',
    )
    assert.equal(take(await lookup(ledger, connect(who), key)).status, 'accepted')
    assert.deepEqual(await saved(), [0, 0, 0, 0, 0])
    take(await room.step())
    denied(await lookup(ledger, lost, key), 'cine.uncertain')
    const next = take(await room.join('driver', 'Ada', who.scope.participantId))
    assert.equal(next.epoch, 2)
    const envelope = ledger.save()[0].request
    const check = take(await lookup(ledger, connect(next), key))
    assert.equal(check.status, 'applied')
    assert.equal(check.original.request.epoch, 1)
    assert.deepEqual(check.result, { activated: 1, reward: 1 })
    const late = replica('Dia')
    take(late.accept(take(await room.poll('late', 'Dia')).packet))
    assert.equal(late.read(fields[2]), 1)
    assert.equal(late.read(fields[3]), undefined)
    for (const sequence of [2, 3]) {
      take(await room.exchange('driver', { ...next, kind: 'submit', version: 2, id: 'move', sequence }))
      take(await room.step())
    }
    assert.equal(
      take(await room.exchange('driver', { ...next, version: 2, kind: 'lookup', request: envelope }))
        .kind,
      'expired',
    )
    const log = JSON.parse(JSON.stringify(ledger.save()))
    take(await room.close())
    room = take(await plan.openDurable('testRoom', 'journey7', { mode: 'resume', store }))
    const after = take(await room.join('driver', 'Ada', next.scope.participantId))
    const restored = book()
    denied(restored.restore([...log, ...log]), 'cine.checkpoint')
    denied(restored.restore([{ ...log[0], request: { ...envelope, epoch: 0 } }]), 'cine.checkpoint')
    assert.deepEqual(restored.save(), [])
    take(restored.restore(log))
    assert.equal(take(await lookup(restored, connect(after), key)).status, 'applied')
    const noRecord = journal(() => ok(undefined))
    take(noRecord.restore(log))
    denied(await lookup(noRecord, connect(after), key), 'cine.uncertain')
    assert.deepEqual(await saved(), [2, 0, 1, 1, 9])
    assert.equal(exchanges.filter((v) => v === 'submit').length, 1)
  } finally {
    take(await room.close())
  }
})
