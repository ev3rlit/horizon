import { strict as assert } from 'node:assert'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { geometry } from 'everlight-engine/geometry'
import type { Result } from 'everlight-engine/result'
import {
  openDrive,
  talusChassis,
  vehicle,
  meshLayers,
  brakingDistance,
  type DriveWorld,
  type DriveControl,
  type DriveInput,
  type DriveSession,
} from '../src/runtime.js'

const fixture = (id: string) =>
  JSON.parse(
    readFileSync(
      new URL('../../../docs/features/procedural-world/verification/' + id + '.json', import.meta.url),
      'utf8',
    ),
  )
const tape = fixture('drive-input') as { commands: DriveInput[]; steps: number }
const reference = fixture('contract-expected').flat
const main = { point: (s: number, t: number) => ({ x: t, z: 250 - s }), at: () => ({ fx: 0, fz: -1 }) }
const road = { height: 0, normal: [0, 1, 0] as const, surface: 'asphalt', key: ['ground'] }
const flat: DriveWorld = { main, ground: () => road }
const neutral: DriveControl = { gear: 'forward', steerRad: 0, throttle: 0, brake: 0 }
function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function close(a: number, b: number, tol = 1e-6) {
  assert.ok(Math.abs(a - b) < tol, `${a} ≠ ${b}`)
}
function ticks(w: DriveSession, n: number) {
  for (let i = 0; i < n; i += 8) value(w.tick(Math.min(8, n - i)))
  return w.state()
}

test('recording T on level F reproduces the independent four-arc solution across time budgets', () => {
  const w = value(openDrive(flat))
  for (const input of tape.commands) value(w.submit(input))
  const observed: number[][] = []
  w.subscribe(({ state: s }) => observed.push([...s.rearXZ, s.vMps, s.yawRad]))
  const s = ticks(w, tape.steps)
  assert.equal(observed.length, 1440)
  close(s.rearXZ[0], 1.8)
  close(-s.rearXZ[1], reference.forwardM)
  close(s.vMps, reference.finalSpeedMps)
  close(Math.max(...observed.map((p) => p[0])) - 1.8, reference.rightShiftM)
  const other = value(openDrive(flat))
  for (const input of w.recording()) value(other.submit(input))
  const request = {
    clock: 'sim',
    scope: other.commit().scope,
    seq: 1,
    through: 12000000,
    inputs: [],
    cuts: {},
  }
  other.subscribe(({ state: s }) =>
    assert.deepEqual([...s.rearXZ, s.vMps, s.yawRad], observed[s.step - 1]),
  )
  for (let i = 0; i < 180; i++) assert.equal(value(other.advance(request)).remaining, i < 179)
  assert.deepEqual(other.state(), s)
  w.dispose()
  other.dispose()
})

test('support load, both wheelbases, forward/reverse free coasting and left/right steering geometry', () => {
  for (const [bedLength, expected] of [
    [1580, reference.turns[0]],
    [2080, reference.turns[1]],
  ]) {
    const straight = value(openDrive(flat, { initialMps: 5, bedLength }))
    close(
      straight.state().contacts.reduce((a, w) => a + w.load, 0),
      23544,
    )
    close(straight.state().contacts[0].load, 23544 * 0.27)
    const s = ticks(straight, 1200)
    close(s.rearXZ[1], -50)
    for (const phase of s.wheelPhase) close(phase, -50 / 0.405)
    straight.dispose()
    for (const sign of [-1, 1]) {
      const w = value(openDrive(flat, { initialMps: sign * 5, bedLength }))
      value(
        w.control({
          ...neutral,
          gear: sign === 1 ? 'forward' : 'reverse',
          steerRad: sign * Math.atan(3.4 / 12),
        }),
      )
      for (let j = 0; j < 3; j++) {
        const state = ticks(w, 80)
        const [x, z] = state.rearXZ,
          cx = 1.8 + sign * expected.turnM
        close(Math.hypot(x - cx, z), expected.turnM)
        close(
          Math.hypot(
            x + Math.sin(state.yawRad) * state.wheelbase - cx,
            z - Math.cos(state.yawRad) * state.wheelbase,
          ),
          expected.frontM,
        )
        close(state.contacts[sign > 0 ? 1 : 0].steerRad, sign * expected.insideRad)
        close(state.contacts[sign > 0 ? 0 : 1].steerRad, sign * expected.outsideRad)
      }
      w.dispose()
    }
  }
})

test('queued revisions resolve by highest sequence, stale edits reject, closed checkpoints continue exactly', () => {
  const w = value(openDrive(flat))
  const one = { ...neutral, step: 1, seq: 1 }
  value(w.submit(one))
  value(w.submit(one))
  assert.ok(!w.submit({ ...one, brake: 1 }).ok)
  assert.ok(!w.submit({ ...one, scope: { id: 'old', generation: 1 } }).ok)
  value(w.submit({ ...one, seq: 2, throttle: 0.2 }))
  assert.equal(value(w.tick()).lastInputSeq, 2)
  assert.ok(!w.submit({ ...one, seq: 3 }).ok)
  assert.ok(!w.change(flat, { publication: 2, cutId: 'changed' }).ok)
  assert.ok(!w.control({ ...neutral, gear: 'reverse' }).ok)
  value(w.submit({ ...one, step: 309, seq: 3, steerRad: 0.03 }))
  ticks(w, 263)
  const save = JSON.parse(JSON.stringify(value(w.snapshot())))
  const other = value(openDrive(flat, { saved: save }))
  assert.equal(other.commit().scope.generation, 2)
  assert.ok(!openDrive(flat, { saved: save, bedLength: 2080 }).ok)
  assert.deepEqual(ticks(w, 147), ticks(other, 147))
  w.dispose()
  other.dispose()
  assert.ok(!other.tick().ok)
})

test('stopped publication switches supports and chassis on a separate control tick, never a forced relocation', () => {
  const w = value(openDrive(flat, { initialMps: 0 }))
  const first = w.commit()
  assert.ok(!w.change({ ...flat, ground: () => undefined }, { cutId: 'x', publication: 2 }).ok)
  assert.equal(w.commit(), first)
  const s = value(w.change(flat, { cutId: 'long', bedLength: 2080, publication: 2 }))
  assert.equal(s.step, 0)
  assert.equal(w.commit().tick, 1)
  close(s.wheelbase, 3.9)
  assert.deepEqual(s.rearXZ, first.state.rearXZ)
  value(w.control({ ...neutral, gear: 'reverse', throttle: 1 }))
  assert.ok(value(w.tick(8)).vMps < 0)
  assert.equal(w.state().step, 8)
  w.dispose()
})

test('hard steering loads the outside suspension without blocking travel on level asphalt', () => {
  const { halfTrack, radius } = talusChassis()
  for (const sign of [-1, 1]) {
    const w = value(openDrive(flat, { initialMps: 25 }))
    value(w.control({ ...neutral, steerRad: sign * 0.08 }))
    let peak = 0,
      blocked = false
    w.subscribe(({ state }) => {
      blocked ||= state.mode !== 'drive'
      const { body, wheelbase } = state
      for (const [i, c] of state.contacts.entries()) {
        if (!c.supported) continue
        const longitudinal = wheelbase * (Number(i < 2) - vehicle.front)
        const lateral = i % 2 ? halfTrack : -halfTrack
        const rest = body.y - vehicle.height + longitudinal * body.pitch + lateral * body.roll
        peak = Math.max(peak, c.hubY - radius - rest)
      }
    })
    const turn = ticks(w, 120)
    assert.equal(blocked, false)
    close(peak, vehicle.travel)
    assert.ok(sign * turn.yawRad > 0.25)
    assert.ok(sign * turn.body.roll > 0)
    close(turn.vMps, 25)
    value(w.control(neutral))
    const straight = ticks(w, 240)
    assert.equal(blocked, false)
    assert.ok(Math.abs(straight.body.roll) < 0.001)
    assert.ok(straight.contacts.every((c) => c.supported && c.load > 0))
    close(straight.yawRad, turn.yawRad)
    w.dispose()
  }
})

test('a vertical ledge beyond suspension travel still blocks the wheels', () => {
  const ledge = { ...road, key: ['ledge'], height: vehicle.travel + 0.01 }
  const w = value(openDrive({ ...flat, ground: (_, z) => (z < -5 ? ledge : road) }))
  const after = ticks(w, 24)
  assert.equal(after.mode, 'collision')
  assert.deepEqual(after.barrier, ['ledge'])
  assert.equal(after.vMps, 0)
  value(w.control({ ...neutral, gear: 'reverse', throttle: 1 }))
  const away = ticks(w, 30)
  assert.equal(away.mode, 'drive')
  assert.deepEqual(away.barrier, [])
  assert.ok(away.rearXZ[1] > after.rearXZ[1])
  w.dispose()
})

test('height layers, unloaded cells, empty space, air and solid barriers stay distinct', () => {
  const upper = { ...road, key: ['bridge'], height: 4 }
  let ready = true
  const w = value(openDrive({ ...flat, layers: () => [upper] }, { residency: { ready: () => ready } }))
  const q = { purpose: 'wheel' as const, cut: 'initial', xz: [1.8, 0] as const, minY: -1, maxY: 1 }
  const h = value(w.ground(q))
  assert.equal(h.kind, 'hit')
  assert.equal(h.heightM, 0)
  const b = value(w.ground({ ...q, maxY: 5 }))
  assert.equal(b.kind, 'hit')
  assert.equal(b.heightM, 4)
  assert.equal(value(w.ground({ ...q, minY: 1, maxY: 3 })).kind, 'air')
  assert.ok(!w.ground({ ...q, cut: 'old' }).ok)
  const last = w.commit()
  ready = false
  assert.equal(value(w.ground(q)).kind, 'pending')
  assert.ok(!w.tick().ok)
  assert.equal(w.commit(), last)
  ready = true
  value(w.tick())
  close(brakingDistance(25), 128.66666667)
  w.dispose()
  const hollow = value(openDrive({ ...flat, ground: (_x, z) => (z < -4 ? undefined : road) }))
  assert.equal(ticks(hollow, 14).contacts[0].load, 0)
  hollow.dispose()
  const barrier = { key: ['wall'], minX: -1, maxX: 2, minY: 0, maxY: 4, minZ: -6.001, maxZ: -6 }
  const crash = value(openDrive({ ...flat, obstacles: [barrier] }))
  const after = ticks(crash, 20)
  assert.equal(after.vMps, 0)
  assert.equal(after.mode, 'collision')
  assert.deepEqual(after.barrier, ['wall'])
  assert.ok(after.rearXZ[1] - after.rearZ - 2.69 > -6)
  crash.dispose()
})

test('one-sided ramp compresses the front right first, settles on the flat, and emergency braking does not reverse', () => {
  const w = value(
    openDrive(
      {
        ...flat,
        ground: (x, z) => ({
          ...road,
          height: x > 1.8 && z < -4 && z > -7 ? 0.05 * Math.sin((Math.PI * (-z - 4)) / 3) : 0,
        }),
      },
      { initialMps: 5 },
    ),
  )
  const s = ticks(w, 26)
  assert.ok(s.contacts[1].compression > s.contacts[0].compression)
  const b = ticks(w, 350)
  assert.ok(Math.abs(b.body.roll) < 0.001)
  value(w.control({ ...neutral, brake: 1 }))
  const stopped = ticks(w, 144)
  assert.equal(Math.abs(stopped.vMps), 0)
  w.dispose()
})

test('manual braking replaces the queued tape with a reproducible control history', () => {
  const w = value(openDrive(flat))
  for (const input of tape.commands) value(w.submit(input))
  ticks(w, 100)
  assert.ok(!w.control({ ...neutral, gear: 'reverse' }).ok)
  assert.deepEqual(w.recording(), tape.commands)
  value(w.control({ ...neutral, brake: 1 }))
  assert.deepEqual(
    w.recording().map((e) => [e.seq, e.step]),
    [
      [1, 1],
      [10, 101],
    ],
  )
  assert.ok(!w.submit(tape.commands[1]).ok)
  const saved = JSON.parse(JSON.stringify(value(w.snapshot())))
  const clone = value(openDrive(flat, { saved }))
  const replay = value(openDrive(flat))
  for (const input of w.recording()) value(replay.submit(input))
  const stopped = ticks(w, 400)
  assert.equal(stopped.vMps, 0)
  assert.deepEqual(ticks(clone, 400), stopped)
  assert.deepEqual(ticks(replay, 500), stopped)
  w.dispose()
  clone.dispose()
  replay.dispose()
})

test('partially consumed requests keep exclusive ownership of their input window', () => {
  const w = value(openDrive(flat))
  for (const input of tape.commands) value(w.submit(input))
  const request = {
    clock: 'sim',
    scope: w.commit().scope,
    seq: 1,
    through: 166667,
    inputs: [],
    cuts: {},
  }
  assert.equal(value(w.advance(request)).remaining, true)
  assert.ok(!w.control({ ...neutral, brake: 1 }).ok)
  assert.ok(!w.submit({ ...neutral, step: 1500, seq: 10 }).ok)
  assert.deepEqual(w.recording(), tape.commands)
  assert.equal(value(w.advance(request)).remaining, true)
  assert.equal(value(w.advance(request)).remaining, false)
  value(w.control({ ...neutral, brake: 1 }))
  assert.equal(value(w.tick()).lastInputSeq, 10)
  w.dispose()
})

test('a publication listener reads support from the new cut and cannot reenter the control tick', () => {
  const w = value(openDrive(flat, { initialMps: 0 }))
  const lifted: DriveWorld = { ...flat, ground: () => ({ ...road, height: 0.05 }) }
  const seen: number[] = []
  const release = w.subscribe(({ state }) => {
    const ground = value(
      w.ground({ cut: state.cutId, xz: state.rearXZ, minY: -1, maxY: 1, purpose: 'wheel' }),
    )
    assert.equal(ground.kind, 'hit')
    assert.ok(!w.tick().ok)
    assert.ok(!w.control(neutral).ok)
    assert.ok(!w.snapshot().ok)
    seen.push(ground.heightM)
  })
  value(w.change(lifted, { cutId: 'lifted', publication: 2 }))
  assert.deepEqual(seen, [0.05])
  assert.equal(w.state().step, 0)
  assert.equal(w.commit().tick, 1)
  release()
  value(w.control(neutral))
  assert.ok(!w.change(flat, { cutId: 'flat', publication: 3 }).ok)
  value(w.tick())
  value(w.change(flat, { cutId: 'flat', publication: 3 }))
  w.dispose()
})

test('a narrow patch between the three tire probes supports the tire at its exact source edge', () => {
  const deck = (key: string, y: number, z0: number, z1: number) =>
    geometry.create({
      key,
      topology: 'span-1',
      positions: [
        [-2, y, z0],
        [-2, y, z1],
        [4, y, z1],
        [4, y, z0],
      ],
      corners: [0, 1, 2, 0, 2, 3],
      faceKeys: ['west', 'east'],
    })
  const raised = deck('joint', 0.05, -3.5, -3.47)
  const bridge = deck('overpass', 4, -9, -6)
  const over = value(meshLayers([{ mesh: deck('bridge', 4, -6, 1), surface: 'asphalt' }]))
  const beneath = value(openDrive({ ...flat, ...over }, { initialMps: 0 }))
  assert.ok(beneath.state().contacts.every((c) => c.key[0] === 'ground'))
  const above = value(openDrive({ ...flat, ...over }, { initialMps: 0, initialHeightM: 4 }))
  assert.ok(above.state().contacts.every((c) => c.key[0] === 'bridge'))
  const renewed = value(above.change({ ...flat, ...over }, { cutId: 'renewed', publication: 2 }))
  assert.ok(renewed.contacts.every((c) => c.key[0] === 'bridge'))
  assert.ok(!above.change(flat, { cutId: 'removed', publication: 3 }).ok)
  assert.equal(above.state(), renewed)
  beneath.dispose()
  above.dispose()
  const layers = value(
    meshLayers([
      { mesh: raised, surface: 'asphalt' },
      { mesh: bridge, surface: 'asphalt' },
    ]),
  )
  const w = value(openDrive({ ...flat, ...layers }))
  for (const front of w.state().contacts.slice(0, 2)) {
    close(front.hubY, 0.05 + Math.sqrt(0.405 ** 2 - 0.07 ** 2))
    close(front.point[2], -3.47)
    assert.ok(front.anchor)
    const source = geometry.follow(front.anchor, raised)
    for (let i = 0; i < 3; i++) close(source.position[i], front.point[i])
  }
  const query = { cut: 'initial', purpose: 'wheel' as const, xz: [1, -7] as const, minY: -1, maxY: 5 }
  const upper = value(w.ground(query))
  assert.equal(upper.kind, 'hit')
  assert.ok(upper.anchor)
  close(geometry.follow(upper.anchor, bridge).position[1], 4)
  const lower = value(w.ground({ ...query, maxY: 1 }))
  assert.equal(lower.kind, 'hit')
  assert.deepEqual(lower.key, ['ground'])
  assert.ok(!w.ground({ ...query, previous: [''] }).ok)
  for (let i = 0; i < 6; i++) {
    const s = value(w.tick(8))
    assert.ok(s.contacts.every((c) => c.hubY < 0.55 && c.key[0] !== 'overpass'))
  }
  w.dispose()
})

test('inclined plane tangent, downhill braking and reverse uphill preserve continuous support', () => {
  const g = 0.08,
    norm = Math.hypot(1, g)
  const hill: DriveWorld = {
    ...flat,
    ground: (_x, z) => ({ ...road, height: g * z, normal: [0, 1 / norm, -g / norm] }),
  }
  const w = value(openDrive(hill, { initialMps: 4 }))
  for (const c of w.state().contacts) {
    close(c.hubY, g * c.z + 0.405 * norm)
    close(c.point[2] - c.z, (0.405 * g) / norm)
  }
  value(w.control({ ...neutral, brake: 1, throttle: 1 }))
  const stopped = ticks(w, 110)
  assert.equal(stopped.vMps, 0)
  assert.deepEqual(ticks(w, 100).rearXZ, stopped.rearXZ)
  value(w.control({ ...neutral, gear: 'reverse', throttle: 1 }))
  const reverse = ticks(w, 120)
  assert.ok(reverse.vMps < 0 && reverse.rearXZ[1] > stopped.rearXZ[1])
  assert.ok(reverse.contacts.every((c) => c.supported))
  w.dispose()
})
