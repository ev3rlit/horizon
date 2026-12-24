import assert from 'node:assert/strict'
import test from 'node:test'
import { flow, linkFlow, on, open, replacePart, screen } from 'everlight-engine/ui'
import { harbor, type Harbor, type Order } from './game'
import { orderDesk } from './orders'
import { types, voyage, type Target } from './voyage'

const save = (h: Harbor) => JSON.parse(JSON.stringify(h.run.snapshot()))
function open73(h = harbor()) {
  const sent: Order[] = [],
    accepted: boolean[] = []
  const run = linkFlow(voyage, {
    types,
    commands: {
      order(command: Order) {
        sent.push(command)
        accepted.push(h.order(command))
        return accepted.at(-1)!
      },
    },
  })
  const desk = orderDesk(h)
  return {
    h,
    sent,
    accepted,
    run,
    desk,
    select: (target: Target, focus: string) =>
      assert.ok(run.send('TargetSelected', target, { focus }).ok),
    help: () => assert.ok(run.send('GuideRequested', undefined, { focus: 'book' }).ok),
    confirm: (entry = run.top()) => run.confirm(entry.key, desk.at(entry).focus.order),
    screens: () => run.read().visible.map((e) => e.screen),
  }
}
const reason = (result: { ok: boolean; error?: { code: string } }) => result.error?.code

test('M1 · an order under help is kept, cancelled without effect, then placed exactly once', () => {
  const g = open73()
  assert.deepEqual([g.h.state.seed, g.h.light.read('Silver'), g.screens()], [73, 98, ['Chart']])
  const before = save(g.h)

  g.select({ spot: 2 }, 'reef-2')
  const order = g.run.top()
  const { focus, sheet } = g.desk.at(order)
  assert.deepEqual(
    [focus.order, focus.preview.price, focus.preview.range],
    [{ op: 'build', spot: 2, kind: 'bolt' }, 42, 158],
  )
  assert.equal(sheet.confirm, '건설 · 42')
  assert.deepEqual(save(g.h), before)

  // The same reef keeps the instance and the tower the player picked.
  g.desk.pick(order, 'fire')
  g.select({ spot: 2 }, 'reef-2')
  assert.equal(g.run.top().key, order.key)
  assert.deepEqual(g.desk.at(g.run.top()).focus.order, { op: 'build', spot: 2, kind: 'fire' })
  g.desk.pick(order, 'bolt')
  g.help()
  assert.deepEqual(g.screens(), ['Chart', 'Order', 'Guide'])
  assert.equal(reason(g.confirm(order)), 'ui.flow.blocked')
  assert.equal(reason(g.run.send('TargetSelected', { spot: 5 })), 'ui.flow.blocked')

  assert.ok(g.run.back())
  assert.deepEqual([g.run.top().key, g.run.read().focus, g.run.read().held], [order.key, 'book', true])
  assert.ok(g.run.back())
  assert.deepEqual([g.screens(), g.run.read().focus, g.run.read().held], [['Chart'], 'reef-2', false])
  assert.ok(!g.run.back())
  assert.deepEqual([g.sent, save(g.h)], [[], before])

  g.select({ spot: 2 }, 'reef-2')
  const again = g.run.top()
  assert.ok(g.confirm(again).ok)
  // The repeated input arrives after another window has opened.
  g.select({ spot: 2 }, 'reef-2')
  assert.equal(reason(g.confirm(again)), 'ui.flow.stale')
  assert.equal(g.desk.at(g.run.top()).focus.order.op, 'upgrade')
  g.run.back()
  assert.deepEqual([g.sent.length, g.h.state.towers.length, g.h.light.read('Silver')], [1, 1, 56])

  const control = harbor()
  assert.ok(control.order({ op: 'build', spot: 2, kind: 'bolt' }))
  assert.deepEqual(save(g.h), save(control))
  assert.deepEqual([...g.h.events], [...control.events])
  g.h.run.dispose()
  control.run.dispose()
})

test('M1 · a reef taken just before confirming costs nothing and adds no tower', () => {
  const g = open73()
  g.select({ spot: 2 }, 'reef-2')
  const quoted = g.run.top()
  g.desk.at(quoted)
  assert.ok(g.h.order({ op: 'build', spot: 2, kind: 'fire' }))
  const taken = save(g.h)
  const result = g.confirm(quoted)
  assert.deepEqual(result.ok && result.value.commands, [{ id: 'order', accepted: false }])
  assert.deepEqual([g.h.state.towers.length, save(g.h)], [1, taken])
  g.h.run.dispose()
})

test('M1 · drawing again after a failed display never repeats the committed order', () => {
  const g = open73()
  let broken = true,
    drawn = 0
  g.run.subscribe(() => {
    if (broken) throw Error('no display')
    drawn++
  })
  assert.throws(() => g.run.send('TargetSelected', { spot: 2 }), /ui.flow.display/)
  assert.throws(() => g.confirm(), /ui.flow.display/)
  broken = false
  g.run.refresh()
  assert.deepEqual([drawn, g.sent.length, g.h.light.read('Silver'), g.screens()], [1, 1, 56, ['Chart']])
  g.h.run.dispose()
})

test('M1 · closing both windows never resumes a paused voyage', () => {
  const g = open73()
  assert.ok(g.h.start())
  for (let i = 0; i < 20; i++) g.h.tick()
  assert.ok(g.h.pause())
  const paused = save(g.h)
  g.select({ spot: 5 }, 'reef-5')
  g.help()
  assert.ok(g.run.back() && g.run.back() && !g.run.read().held)
  assert.deepEqual([g.h.state.phase, save(g.h)], ['paused', paused])
  g.h.run.dispose()
})

test('another reef replaces the order, a lane opens the same window and invalid targets are refused', () => {
  const g = open73()
  g.select({ spot: 2 }, 'reef-2')
  const first = g.run.top()
  g.select({ spot: 5 }, 'reef-5')
  assert.deepEqual(g.screens(), ['Chart', 'Order'])
  assert.equal(reason(g.confirm(first)), 'ui.flow.stale')
  g.select({ lane: 'north' }, 'north')
  const { sheet } = g.desk.at(g.run.top())
  assert.deepEqual([sheet.options, sheet.reason], [[], '함대가 진입하면 종을 울릴 수 있어요'])
  assert.equal(reason(g.run.send('TargetSelected', { spot: 8 })), 'ui.flow.payload')
  assert.ok(g.run.back())
  assert.equal(g.run.read().focus, 'north')
  g.h.run.dispose()
})

test('a spectator replaces the order window only, from data, beside the original', () => {
  const spectator = replacePart(
    replacePart(
      flow(
        replacePart(
          voyage,
          'rules',
          'InspectTarget',
          on('InspectTarget', 'TargetSelected', open('Detail')),
        ),
        screen('Detail', { layer: 'order', params: 'Target' }),
      ),
      'rules',
      'PlaceOrder',
    ),
    'commands',
    'order',
  )
  const watching = linkFlow(JSON.parse(JSON.stringify(spectator)), { types })
  const g = open73()
  assert.ok(watching.send('TargetSelected', { spot: 2 }).ok)
  g.select({ spot: 2 }, 'reef-2')
  const command = { op: 'build', spot: 2, kind: 'bolt' }
  assert.equal(watching.top().screen, 'Detail')
  assert.equal(reason(watching.confirm(watching.top().key, command)), 'ui.flow.payload')
  assert.ok(g.confirm().ok)
  assert.deepEqual([g.sent, spectator.commands, voyage.commands.length], [[command], [], 1])
  g.h.run.dispose()
})
