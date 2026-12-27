import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileWorlds, type WorldSnapshot } from 'everlight-engine/worlds'
import { game, entity, component, when, event, increment, emit, ref } from 'everlight-engine/composition'
import { ui } from 'everlight-engine/ui'
import { openCounter, value } from '../examples/interface-intent/shop-network.js'
import { openPreview, type PreviewOptions } from '@everlight/game-ui/preview'

function pendingReply<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

const plan = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'battle',
      game: game(
        entity(
          'Vehicle',
          component('hp', 50),
          component('mana', 1),
          component('potions', 1),
          when(
            event('potion'),
            increment('hp', 30),
            increment('potions', -1),
            emit('network'),
            emit('file'),
          ),
          when(event('spell'), increment('hp', 40), increment('mana', -1), emit('award')),
          when(event('damage'), increment('hp', -15)),
        ),
      ),
    },
  ],
})
const fields = {
  hp: ref('Vehicle', 'hp'),
  mana: ref('Vehicle', 'mana'),
  potions: ref('Vehicle', 'potions'),
}
const options: PreviewOptions = {
  fields,
  actions: { potion: 'potion', spell: 'spell' },
  capture: { network: 'capture', file: 'capture', award: 'capture' },
  widget: ui.define({
    id: 'battle',
    kind: 'widget',
    version: 1,
    inputs: { hp: { type: 'number' }, mana: { type: 'number' }, potions: { type: 'number' } },
    outputs: { potion: { type: 'record' }, spell: { type: 'record' } },
    state: { selection: 'none' },
    rules: ['potion', 'spell'].map((port) => ({
      id: port,
      on: port,
      set: { selection: port },
      emit: { port },
    })),
    body: ui.group('hud', [
      ui.text('health', ui.input('hp')),
      ...['potion', 'spell'].map((name) =>
        ui.control(name, { role: 'button', name, outputs: { activate: { on: name } } }),
      ),
      ui.text('selection', ui.state('selection')),
    ]),
  }),
}
function origin() {
  const live = plan.create()
  const main = live.instantiate('battle', 'preview')
  const effects: string[] = []
  live.subscribe(main, (msg) => effects.push(msg.output.name))
  live.start(main)
  live.pause(main)
  const saved = live.snapshot(main)
  return { live, main, saved, effects }
}
const hp = (window: ReturnType<typeof openPreview>) => window.view.read()?.children[0].props.text
const empty = { subscriptions: 0, pending: 0, instances: 0, worlds: 0, resources: 0 }

test('W12 same vehicle, keys, generations and presses remain isolated across restore and device retirement', async (t) => {
  const { live, main, saved, effects } = origin()
  t.after(() => live.close())
  const a = openPreview(plan, saved, options),
    b = openPreview(plan, saved, options)
  t.after(() => Promise.all([a.close(), b.close()]).then(() => {}))
  const old = a.view
  assert.deepEqual(old.read(), b.view.read())
  const key = old.read()!.children[1].key
  const left = a.begin(key)!,
    right = b.begin(key)!
  let changes = 0
  old.subscribe(() => changes++)
  b.view.subscribe(() => {})
  const ordered: string[] = []
  const gate = pendingReply<void>()
  a.attach({
    detach() {
      ordered.push('detach')
    },
    completed: gate.promise,
    release() {
      ordered.push('release')
    },
  })
  const response = pendingReply<WorldSnapshot>()
  const late = a.load(response.promise)
  a.restore(saved)
  assert.equal(changes, 1)
  assert.deepEqual(ordered, ['detach'])
  assert.equal(old.read(), null)
  assert.equal(left(), false)
  assert.equal(right(), true)
  assert.equal(right(), false)
  assert.equal(a.inspect().pending, 0)
  assert.equal(b.inspect().subscriptions, 1)
  assert.deepEqual([hp(a), hp(b)], [50, 80])
  assert.deepEqual(
    [a, b].map((p) => p.view.read()!.children.at(-1)!.props.text),
    ['none', 'potion'],
  )
  response.resolve({ ...saved, definition: 'retired' })
  assert.equal(await late, false)
  assert.equal(hp(a), 50)
  assert.equal(a.inspect().resources, 1)
  const done = a.close()
  gate.resolve()
  await done
  assert.deepEqual(ordered, ['detach', 'release'])
  assert.deepEqual(a.inspect(), empty)
  assert.equal(hp(b), 80)
  const failed = pendingReply<WorldSnapshot>()
  const result = b.load(failed.promise)
  await b.close()
  failed.reject(Error('late transport failure'))
  assert.equal(await result, false)
  assert.deepEqual(b.inspect(), empty)
  assert.deepEqual(live.snapshot(main), saved)
  assert.deepEqual(effects, [])
  live.post(main, 'potion')
  live.step(main)
  assert.deepEqual(effects, ['network', 'file'])
})

test('P2-4 only direct forecast fields cross the fork, queued damage invalidates an old press and interactive play is local', async (t) => {
  const { live, main, saved, effects } = origin()
  t.after(() => live.close())
  assert.throws(() => openPreview(plan, saved, { ...options, capture: {} }), /plan.undeclaredOutput/)
  const a = openPreview(plan, saved, options)
  t.after(a.close)
  const key = a.view.read()!.children[1].key
  const before = a.begin(key)!
  const spell = a.predict('spell'),
    potion = a.predict('potion')
  assert.deepEqual(spell, { hp: 90, mana: 0, potions: 1 })
  assert.deepEqual(potion, { hp: 80, mana: 1, potions: 0 })
  assert.equal(a.inspect().worlds, 1)
  assert.equal(hp(a), 50)
  const branch = live.fork(saved, 'forecast')
  assert.throws(() => a.restore(live.snapshot(branch)), /prediction cannot mount/)
  assert.throws(() => live.subscribe(branch, () => assert.fail()), /world.isolated/)
  await assert.rejects(
    live.openView(branch, { id: 'map', camera: 'top', target: 'display', assets: [] }, () =>
      assert.fail(),
    ),
    /world.isolated/,
  )
  live.dispose(branch)
  live.post(main, 'damage')
  const pending = live.snapshot(main)
  assert.equal(await a.load(Promise.resolve(pending)), true)
  assert.equal(a.predict('potion').hp, 65)
  assert.equal(before(), false)
  assert.equal(hp(a), 50)
  const stale = a.load(Promise.resolve(saved))
  const selected = a.begin(a.view.read()!.children[2].key)!
  assert.equal(selected(), true)
  assert.equal(await stale, false)
  assert.equal(selected(), false)
  assert.equal(hp(a), 75)
  assert.deepEqual(live.snapshot(main), pending)
  assert.deepEqual(effects, [])
})

test('P2-3 camera changes in a historical widget affect projection only, with no command or clock advance', (t) => {
  const counter = openCounter()
  t.after(counter.close)
  counter.order(2)
  const history = [0, 20000, 50000].map((time) => counter.poll(time))
  const before = counter.state()
  const source = ui.define({
    kind: 'widget',
    id: 'record',
    version: 1,
    inputs: { items: { type: 'number' }, cash: { type: 'number' }, timeUs: { type: 'number' } },
    outputs: { order: { type: 'record' } },
    body: ui.group('panel', [
      ui.text('items', ui.input('items')),
      ui.text('cash', ui.input('cash')),
      ui.text('clock', ui.input('timeUs')),
      ui.text('camera', ui.context('camera')),
      ui.control('order', { name: '구매', role: 'button', outputs: { activate: ui.emit('order') } }),
    ]),
  })
  const session = value(
    value(
      value(ui.compile(source)).prepare(
        {
          inputs: history[2],
          context: { camera: 0 },
          emit: () => assert.fail('history sent a command'),
        },
        { mode: 'history' },
      ),
    ).commit(),
  )
  t.after(session.dispose)
  for (const record of history.toReversed()) {
    for (const camera of [0, 48]) {
      value(session.update(record, { camera }))
      const nodes = session.read()!.children
      assert.deepEqual(
        nodes.slice(0, 4).map((node) => node.props.text),
        [record.items, 12, record.timeUs, camera],
      )
      assert.equal(session.begin(nodes[4].key), undefined)
      assert.equal(session.dispatch(nodes[4].key, 'activate').ok, false)
    }
  }
  assert.deepEqual(counter.state(), before)
  assert.deepEqual(counter.outputs, [2])
  assert.equal(counter.poll(50000).timeUs, 50000)
})

test('resource completion failures surface after every release, including on an earlier restore', async (t) => {
  const { live, saved } = origin()
  t.after(() => live.close())
  const a = openPreview(plan, saved, options)
  const failed = pendingReply<void>()
  const released: string[] = []
  a.attach({
    detach() {},
    completed: failed.promise,
    release() {
      released.push('first')
    },
  })
  a.restore(saved)
  failed.reject(Error('lost device'))
  await Promise.resolve()
  a.attach({
    detach() {},
    release() {
      released.push('second')
    },
  })
  await assert.rejects(a.close(), AggregateError)
  assert.deepEqual(released, ['first', 'second'])
  assert.deepEqual(a.inspect(), empty)
})
