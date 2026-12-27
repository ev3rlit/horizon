import assert from 'node:assert/strict'
import test from 'node:test'
import { bench } from '../src/bench'
import { defaults } from '../src/hall'
const overlay = { bones: false, surface: false, contacts: false }

test('P4 | manual miss, actual membrane contact before automatic catch, zero speed while held and release', () => {
  const station = bench.create(),
    v = { ...defaults(bench), kit: 1, grip: 1, release: 1 }
  const tick = () => station.step(v, 1 / 60, overlay)
  tick()
  assert.equal(station.read().잡기, 0)
  let contacted = false
  for (let i = 0; i < 110; i++) {
    tick()
    if (parseFloat(String(station.read()['중심 처짐'])) < -0.005) contacted = true
    assert.equal(station.read().잡기, 0)
  }
  assert.ok(contacted)
  v.grip = 2
  v.release++
  let first = -1
  for (let i = 0; i < 100; i++) {
    tick()
    if (station.read().잡기 && first < 0) first = i
  }
  assert.ok(first > 38, 'first catch must follow the bounce, got ' + first)
  assert.equal(station.read()['공 속도'], '0.00 m/s')
  v.grip = 0
  tick()
  tick()
  assert.equal(station.read().잡기, 0)
  assert.ok(parseFloat(String(station.read()['공 속도'])) < 0)
})
test('P4 | cart moves under a six-legged body, attachment follows the selected socket and the sleeve uses the same arm', () => {
  const station = bench.create(),
    v = { ...defaults(bench), kit: 0, brake: 1, socket: 1 }
  const tick = () => station.step(v, 1 / 60, overlay)
  tick()
  const start = station.read()['받침 위치']
  for (let i = 0; i < 70; i++) tick()
  assert.notEqual(start, station.read()['받침 위치'])
  assert.equal(station.read()['속도'], '0.00 m/s')
  v.socket = 2
  tick()
  assert.equal(station.read()['천 부착'], '꼬리')
  v.kit = 2
  tick()
  assert.equal(station.read()['손목 오차'], '0.0 cm')
})
