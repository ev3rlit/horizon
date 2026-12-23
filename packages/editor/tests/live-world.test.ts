import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { initialPanels, focus, findWorld, standalone, available, address } from '../src/live-world/model'

const project = parse(
  readFileSync(new URL('../../../examples/multi-world-runtime/project.yaml', import.meta.url), 'utf8'),
)

test('live editor pins each viewport to a generation and does not silently retarget a recycled name', () => {
  const client = standalone(project)
  try {
    const initial = client.frame()
    const panels = initialPanels(initial)
    assert.deepEqual(panels, { views: ['game@1', 'preview@2'], active: 0 })
    assert.equal(initial.connections.length, 6)
    const [battle, preview] = initial.worlds
    assert.deepEqual([battle.contexts[0].value, preview.contexts[0].value], ['ko', 'ja'])
    const target = battle.handle
    assert.equal(client.dispatch({ op: 'pause', target }).ok, true)
    client.advance(0.2)
    assert.equal(findWorld(client.frame(), panels.views[0])?.time, 0)
    assert.equal(findWorld(client.frame(), panels.views[1])?.time, 0.2)
    assert.equal(client.dispatch({ op: 'dispose', target }).ok, true)
    assert.equal(client.dispatch({ op: 'create', id: 'game', definition: 'battle' }).ok, true)
    assert.equal(findWorld(client.frame(), panels.views[0]), undefined)
    const fresh = address(client.frame().worlds.at(-1)!.handle)
    assert.equal(fresh, 'game@4')
    const next = focus(panels, fresh)
    assert.deepEqual(next.views, ['game@4', 'preview@2'])
    assert.deepEqual(focus(next, 'preview@2'), { ...next, active: 1 })
    assert.equal(client.dispatch({ op: 'start', target }).ok, false)
    assert.equal(client.frame().history.at(-1)?.error?.code, 'world.stale')
    assert.equal(client.frame().history.at(-1)?.source, 'editor')
  } finally {
    client.close()
  }
})
test('editor controls use the runtime lifecycle, manual predictions and explicit replacement', () => {
  const client = standalone(project)
  try {
    const battle = client.frame().worlds[0]
    assert.equal(available(battle, 'start'), false)
    assert.equal(available(battle, 'pause'), true)
    assert.equal(available(battle, 'step'), false)
    assert.ok(client.dispatch({ op: 'snapshot', target: battle.handle, slot: 'init' }).ok)
    assert.ok(client.dispatch({ op: 'fork', source: 'init', id: 'strike' }).ok)
    const branch = client.frame().worlds.at(-1)!
    assert.equal(available(branch, 'resume'), false)
    assert.equal(available(branch, 'step'), true)
    assert.equal(available(branch, 'reset'), false)
    assert.ok(client.dispatch({ op: 'post', target: branch.handle, event: 'attack' }).ok)
    assert.ok(client.dispatch({ op: 'step', target: branch.handle, count: 60 }).ok)
    const frame = client.frame()
    assert.equal(frame.worlds[0].values['Knight.hp'], 100)
    assert.equal(frame.worlds.at(-1)?.values['Knight.hp'], 94)
    assert.equal(frame.history.at(-1)?.result?.steps, 60)
    assert.equal(frame.history.at(-1)?.source, 'editor')
  } finally {
    client.close()
  }
})

test('creating or resetting an unrelated world does not regrant a revoked sample route', () => {
  const client = standalone(project)
  try {
    const edge = client.frame().connections.find((edge) => edge.route === 'equip')!
    assert.ok(client.dispatch({ op: 'disconnect', ...edge }).ok)
    assert.ok(client.dispatch({ op: 'create', definition: 'battle', id: 'sandbox' }).ok)
    const target = client.frame().worlds.at(-1)!.handle
    assert.ok(client.dispatch({ op: 'reset', target }).ok)
    assert.ok(!client.frame().connections.some((item) => item.route === 'equip'))
    assert.ok(client.dispatch({ op: 'reset', target: edge.to }).ok)
    const next = client.frame()
    assert.equal(next.connections.length, 5)
    assert.ok(!next.connections.some((item) => item.route === 'equip'))
    const replacement = next.worlds.find((w) => w.handle.id === 'game')!.handle
    assert.ok(client.dispatch({ op: 'connect', ...edge, to: replacement }).ok)
    assert.equal(client.frame().connections.length, 6)
  } finally {
    client.close()
  }
})

test('reconnecting during a selection preserves both the pending preview and the unconfirmed choice', () => {
  const client = standalone(project)
  try {
    const frame = client.frame()
    const target = frame.worlds[2].handle
    const edge = frame.connections.find((edge) => edge.route === 'equip')!
    assert.ok(client.dispatch({ op: 'post', target, event: 'choose', value: 2 }).ok)
    for (const pending of [1, 0]) {
      client.advance(1 / 60)
      assert.equal(client.frame().worlds[1].pending, pending)
      assert.ok(client.dispatch({ op: 'disconnect', ...edge }).ok)
      assert.ok(client.dispatch({ op: 'connect', ...edge }).ok)
      assert.equal(client.frame().worlds[2].pending, 0)
    }
    client.advance(0.1)
    assert.equal(client.frame().worlds[2].values['Rack.helm'], 2)
    assert.equal(client.frame().worlds[1].values['Knight.helm'], 2)
    assert.equal(client.frame().worlds[0].values['Knight.helm'], 1)
  } finally {
    client.close()
  }
})

for (const reply of ['worn', 'refused', 'updated', 'cancelled'] as const) {
  test('reconnecting ' + reply + ' reconciles an unanswered request without deciding it again', () => {
    const client = standalone(project)
    try {
      const initial = client.frame()
      const [battle, preview, menu] = initial.worlds.map((w) => w.handle)
      const edge = initial.connections.find((c) => c.route === reply)!
      const game = () => client.frame().worlds[0]
      const mirror = () => client.frame().worlds[1].values
      const rack = () => client.frame().worlds[2].values
      const denied = reply === 'refused' || reply === 'cancelled'
      const advance = () => client.advance(1 / 30)
      assert.ok(client.dispatch({ op: 'pause', target: battle }).ok)
      assert.ok(client.dispatch({ op: 'post', target: menu, event: 'choose', value: 2 }).ok)
      advance()
      advance()
      assert.ok(client.dispatch({ op: 'post', target: preview, event: 'confirm' }).ok)
      advance()
      assert.equal(game().pending, 1)
      assert.ok(client.dispatch({ op: 'disconnect', ...edge }).ok)
      assert.ok(client.dispatch({ op: 'connect', ...edge }).ok)
      advance()
      assert.equal(mirror()['Knight.waiting'], 1, 'a pending request must not be acknowledged early')
      assert.equal(game().pending, 1)
      assert.ok(client.dispatch({ op: 'disconnect', ...edge }).ok)
      if (denied) assert.ok(client.dispatch({ op: 'post', target: battle, event: 'sell', value: 2 }).ok)
      assert.ok(client.dispatch({ op: 'step', target: battle }).ok)
      advance()
      const decided = game()
      const expected = denied ? 1 : 2
      assert.equal(decided.values['Knight.helm'], expected)
      assert.equal(decided.values[denied ? 'Knight.rejected' : 'Knight.equipped'], 1)
      if (edge.to.id === preview.id) {
        assert.equal(mirror()['Knight.waiting'], 1)
        assert.equal(mirror()['Knight.confirmed'], 1)
      } else {
        assert.equal(mirror()['Knight.waiting'], 0)
        assert.equal(rack()['Rack.confirmed'], 1)
        assert.equal(rack()['Rack.helm'], 2)
      }
      assert.ok(client.dispatch({ op: 'connect', ...edge }).ok)
      advance()
      assert.equal(mirror()['Knight.waiting'], 0)
      assert.equal(mirror()['Knight.confirmed'], expected)
      assert.equal(mirror()['Knight.helm'], expected)
      assert.equal(rack()['Rack.confirmed'], expected)
      assert.equal(rack()['Rack.helm'], expected)
      assert.deepEqual(game(), decided)
    } finally {
      client.close()
    }
  })
}

test('a JSON workspace, request program and canvas share one declaration revision and effective clocks', () => {
  const room = (name: string) =>
    JSON.parse(
      readFileSync(
        new URL('../../../examples/multi-world-runtime/room.' + name + '.json', import.meta.url),
        'utf8',
      ),
    )
  const client = standalone(room('runtime'))
  try {
    const [a, b] = client.frame().worlds
    assert.equal(a.clock.hz, 60)
    assert.equal(b.clock.hz, 30)
    const requests = room('requests')
    for (const request of requests) assert.ok(client.request(request).ok)
    assert.equal(client.frame().worlds[1].steps, 10)
    assert.equal(client.frame().worlds[1].status, 'running')
    const stale = client.request(requests[1])
    assert.ok(!stale.ok)
    assert.equal(stale.error.code, 'runtime.revision')
    const result = client.request({
      verb: 'apply',
      change: { baseRevision: 1, patch: [{ op: 'replace', path: '/instances/B/clock/hz', value: 20 }] },
    })
    assert.ok(result.ok)
    client.advance(1)
    assert.deepEqual(
      client.frame().worlds.map((row) => [row.clock.hz, row.steps]),
      [
        [60, 60],
        [20, 30],
      ],
    )
  } finally {
    client.close()
  }
})
