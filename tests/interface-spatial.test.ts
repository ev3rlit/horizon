import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createCueReceiver,
  pickMarker,
  projectMarkers,
  type InterfaceMarker,
  type MarkerCommand,
} from 'everlight-engine/interface'
import { openHud } from '../examples/interface-intent/hud.js'
import { openLiveExample } from '../examples/interface-intent/live.js'

const viewport = { left: 20, top: 10, width: 200, height: 100 }
const center = [0, 0, 0, 1] as const

function marker(id: string, ratio: number, clip: InterfaceMarker['clip'] = center): InterfaceMarker {
  return { id, target: 'Unit' + id, basis: 'B' + id, ratio, clip }
}

test('P5-A · project a live HUD observation, cull on camera motion, clear the frame on revocation', (t) => {
  const game = openLiveExample()
  t.after(game.close)
  const session = game.host.attach('Ada')
  const hud = openHud(session.connection)
  t.after(hud.close)
  hud.list()
  const id = game.ids.scout
  const response = hud.read(id)
  assert.ok(response.ok)
  const view = response.value as { id: string; target: string; basis: string }
  const ratio = hud.frame().ratio
  assert.equal(ratio, 0.799)
  const observe = (w: number) => projectMarkers([{ ...view, ratio, clip: [0, 0, 0, w] }], viewport, 0.8)
  let frame = observe(2)
  const hit = pickMarker(frame, 120, 60, 8)
  assert.deepEqual(hit, { id, target: 'Scout', basis: view.basis, ratio, x: 120, y: 60 })
  assert.equal(frame.below, 1)
  for (const w of [0, -1]) {
    frame = observe(w)
    assert.equal(frame.commands.length, 0)
    assert.equal(pickMarker(frame, 120, 60, 8), undefined)
    assert.equal(frame.below, 1)
    assert.deepEqual(session.connection.call({ op: 'read', id }), response)
  }
  frame = observe(1)
  t.after(
    session.connection.onInvalidate(() => {
      frame = projectMarkers([], viewport)
    }),
  )
  session.authenticate('Bo')
  assert.deepEqual([frame.total, frame.below, frame.commands.length], [0, 0, 0])
  assert.equal(hud.frame().text, '')
  assert.equal(pickMarker(frame, 120, 60, 8), undefined)
  assert.equal(
    session.connection.call({
      op: 'run',
      id,
      basis: view.basis,
      inputId: 'in-1',
      action: 'potion',
      value: 1,
    }).ok,
    false,
  )
  assert.equal(game.scout.receipts.length, 0)
})

test('P5-A · reject off-screen, invalid and occluded anchors before building a draw command', () => {
  const invalid: InterfaceMarker['clip'][] = [
    [0, 0, 0, 0],
    [0, 0, 0, -1],
    [2, 0, 0, 1],
    [0, -2, 0, 1],
    [0, 0, -2, 1],
    [0, 0, 2, 1],
    [NaN, 0, 0, 1],
  ]
  const recorded: MarkerCommand[] = []
  const frame = projectMarkers(
    [
      ...invalid.map((clip, i) => marker(String(i), 0.5, clip)),
      { ...marker('occluded', 0.4), occluded: true },
      marker('first', 0.8, [1, 1, 0, 2]),
      marker('last', 0.7, [1, 1, 0, 2]),
    ],
    viewport,
    0.2,
    (command) => recorded.push(command),
  )
  assert.deepEqual(recorded, frame.commands)
  assert.deepEqual(
    recorded.map((c) => c.id),
    ['first', 'last'],
  )
  assert.equal(pickMarker(frame, 170, 35, 2)?.id, 'last')
  assert.equal(pickMarker(frame, 170, 39, 2), undefined)
  assert.equal(pickMarker(frame, 170, 35, NaN), undefined)
  assert.equal(pickMarker(frame, 10, 35, 300), undefined)
  assert.equal(projectMarkers([marker('x', 0)], { ...viewport, width: 0 }).commands.length, 0)
})

test('P5-A · eight value updates keep all public observations and build only visible commands', () => {
  const counts = new Map<string, number>()
  for (let tick = 0; tick < 8; tick++) {
    const marks = Array.from({ length: 1000 }, (_, i) =>
      marker(String(i), (tick + 1) / 10, i < 100 ? center : [2, 0, 0, 1]),
    )
    const frame = projectMarkers(marks, viewport, 0.2, ({ id }) =>
      counts.set(id, (counts.get(id) ?? 0) + 1),
    )
    assert.equal(frame.total, 1000)
    assert.equal(frame.below, tick === 0 ? 1000 : 0)
    assert.equal(frame.commands.length, 100)
    assert.ok(frame.commands.every((c) => c.ratio === (tick + 1) / 10))
  }
  assert.equal(counts.size, 100)
  for (let i = 0; i < 100; i++) assert.equal(counts.get(String(i)), 8)
})

test('P5-C · muted and reduced motion send only alternatives, retry an unacknowledged route', (t) => {
  const game = openLiveExample()
  t.after(game.close)
  const deliveries: string[] = []
  const hud = openHud(game.host.attach('Ada').connection, {
    deliver({ key, channel }) {
      deliveries.push(key + '/' + channel)
      return deliveries.length !== 2
    },
  })
  t.after(hud.close)
  hud.list()
  hud.read(game.ids.scout)
  hud.configure({ muted: true, reducedMotion: true })
  game.alerts.bind(hud.receive)
  assert.equal(game.alerts.ring().ok, false)
  assert.ok(game.alerts.retry('Alerts.1.0').ok)
  assert.ok(hud.receive('Alerts.1.0'))
  assert.deepEqual(deliveries, ['Alerts.1.0/caption', 'Alerts.1.0/speech', 'Alerts.1.0/speech'])
  assert.deepEqual(
    game.alerts.history().entries.map((e) => e.key),
    ['Alerts.1.0'],
  )
  assert.equal(game.alerts.pending().length, 0)
})

test('P5-C · reentry cannot double-send, and revocation or stricter preferences suppress pending devices', () => {
  const receive = createCueReceiver()
  const settings = { muted: false, reducedMotion: false }
  const routes: string[] = []
  let active = true
  const retries: boolean[] = []
  const deliver = (): boolean =>
    receive(
      'Ada',
      'alarm',
      settings,
      () => active,
      (channel) => {
        routes.push(channel)
        retries.push(deliver())
        active = false
        return true
      },
    )
  assert.equal(deliver(), false)
  active = true
  settings.muted = settings.reducedMotion = true
  assert.ok(deliver())
  assert.deepEqual(routes, ['caption'])
  assert.deepEqual(retries, [false])
  assert.ok(
    receive(
      'Bo',
      'alarm',
      settings,
      () => true,
      (channel) => {
        routes.push(channel)
        return true
      },
    ),
  )
  assert.deepEqual(routes, ['caption', 'caption', 'speech'])
})

test('P5-D · count only authorized views, without rounding, averaging or retaining a prior subject', () => {
  const publicViews = [marker('a', 0.1), marker('b', 1)]
  const frame = projectMarkers([...publicViews, undefined], viewport)
  assert.deepEqual([frame.total, frame.below], [2, 1])
  const next = projectMarkers([undefined, publicViews[1]], viewport)
  assert.deepEqual([next.total, next.below], [1, 0])
  assert.doesNotMatch(JSON.stringify(next), /Unita|Ba/)
  assert.equal(projectMarkers([marker('a', 0.1999), marker('b', 0.2)], viewport).below, 1)
  assert.throws(() => projectMarkers([publicViews[0], publicViews[0]], viewport), /marker/)
  assert.throws(() => projectMarkers([marker('a', NaN)], viewport), /marker/)
  const invalid = { ...publicViews[0], basis: { private: true } } as unknown as InterfaceMarker
  assert.throws(() => projectMarkers([invalid], viewport), /marker/)
})
