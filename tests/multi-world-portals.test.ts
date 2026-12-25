import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { compileWorlds } from '../packages/engine/src/worlds'
import { gate, spawn, through, walk } from '../examples/multi-world-runtime/portals/travel'

test('portal: the remote camera and walking across the plane agree, including lateral motion', () => {
  const start = { ...spawn(), x: 0.7, z: 1, yaw: 0.22, pitch: -0.1 }
  const next = walk(start, 0.1, 2)
  const other = through(start)
  assert.equal(next.realm, 'lagoon')
  assert.ok(Math.abs(next.x - (other.x + 0.1 * Math.cos(other.yaw) + 2 * Math.sin(other.yaw))) < 1e-9)
  assert.ok(Math.abs(next.z - (other.z + 0.1 * Math.sin(other.yaw) - 2 * Math.cos(other.yaw))) < 1e-9)
  assert.equal(next.yaw, other.yaw)
  assert.equal(next.pitch, start.pitch)
  const back = walk(next, -0.1, -2)
  assert.equal(back.realm, 'orchard')
  assert.ok(Math.hypot(back.x - start.x, back.z - start.z) < 1e-9)
  assert.ok(Math.abs(Math.sin(back.yaw) - Math.sin(start.yaw)) < 1e-9)
})
test('portal: both sides work, the frame blocks motion and walking around it stays local', () => {
  for (const side of [1, -1]) {
    const start = { ...spawn(), z: side * 2 }
    const stop = walk({ ...start, x: gate.radius }, 0, 9 * side)
    assert.equal(stop.realm, 'orchard')
    assert.ok(stop.z * side >= gate.depth)
    const outside = walk({ ...start, x: -4 }, 0, 5 * side)
    assert.equal(outside.realm, 'orchard')
    assert.ok(outside.z * side < 0)
    const next = walk(start, 0, 2 * side)
    assert.equal(next.realm, 'lagoon')
    assert.equal(walk(next, 0, side).realm, 'lagoon')
    assert.equal(walk(next, 0, -side).realm, 'orchard')
  }
})
test('portal: both clocks run and each crossing reaches the resident destination once', () => {
  const plan = compileWorlds(
    parse(
      readFileSync(
        new URL('../examples/multi-world-runtime/portals/project.yaml', import.meta.url),
        'utf8',
      ),
    ),
  )
  const live = plan.create()
  const a = live.instantiate('orchard', 'orchard'),
    b = live.instantiate('lagoon', 'lagoon')
  live.connect('moonward', a, b)
  live.connect('sunward', b, a)
  const arrivals: string[] = []
  for (const h of [a, b]) {
    live.subscribe(h, ({ output }) => {
      if (output.name === 'arrived') arrivals.push(h.id)
    })
    live.start(h)
  }
  live.advance(4)
  assert.deepEqual(
    [a, b].map((h) => live.inspect(h).steps),
    [240, 90],
  )
  assert.deepEqual(
    [a, b].map((h) => live.inspect(h).values['Gate.beat']),
    [2, 1],
  )
  let p = spawn()
  for (let i = 0; i < 20; i++) {
    const q = walk(p, 0, i % 2 ? -10 : 10)
    assert.notEqual(q.realm, p.realm)
    live.post(p.realm === 'orchard' ? a : b, 'depart')
    live.advance(0.1)
    assert.equal(arrivals.length, i)
    live.advance(0.1)
    assert.equal(arrivals.length, i + 1)
    assert.equal(arrivals[i], q.realm)
    p = q
  }
  assert.deepEqual(
    [a, b].map((h) => live.inspect(h).values['Gate.visits']),
    [10, 10],
  )
  assert.deepEqual(
    [a, b].map((h) => live.inspect(h).time),
    [8, 6],
  )
  live.close()
  assert.ok(Object.values(live.stats()).every((n) => n === 0))
})
