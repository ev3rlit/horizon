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
