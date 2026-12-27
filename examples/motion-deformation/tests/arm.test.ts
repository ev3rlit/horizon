import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { createBenchArm, reach, twist, press } from '../src/arm'
import { sections } from '../src/arm-shape'
import type { Device, Values } from '../src/types'
const clear = { bones: false, surface: false, contacts: false }
function setup(device: Device) {
  const station = device.create()
  const values: Values = Object.fromEntries(device.controls.map((c) => [c.key, c.initial]))
  function advance(input: Values = {}, ticks = 1) {
    Object.assign(values, input)
    for (let i = 0; i < ticks; i++) station.step(values, 1 / 60, clear)
    return station.read()
  }
  advance()
  const take = (name: string) => station.root.getObjectByName(name) as T.Mesh
  return { station, values, advance, take }
}
test('02 · grasp requires opposing contacts, clear height and reach from the same shoulder', () => {
  const { take, advance } = setup(reach)
  const initial = take('어깨').parent!.position.clone()
  const resting = take('목표 고리').position.clone()
  const short = advance({ grip: 1 }, 45)
  assert.equal(short['목표 거리'], '47.2 cm')
  assert.equal(short['잡기'], 1)
  assert.ok(take('목표 고리').position.y > resting.y)
  assert.equal(advance({ grip: 0 }, 30)['잡기'], 0)
  assert.ok(take('목표 고리').position.distanceTo(resting) < 1e-5)
  const raised = advance({ wall: 0.3, grip: 1 }, 5)
  assert.equal(raised['목표 거리'], '68.0 cm')
  assert.equal(raised['손목 오차'], '3.0 cm')
  assert.equal(raised['잡기'], 0)
  assert.equal(advance({}, 45)['동작'], '회수')
  assert.equal(advance({ arm: 0.75 }, 40)['잡기'], 1)
  const oneSide = advance({ thumb: 0 }, 40)
  assert.equal(oneSide['잡기'], 0)
  assert.equal(oneSide['엄지 접촉'], '아니요')
  assert.ok(Number(oneSide['맞은편 접촉']) >= 1)
  assert.deepEqual(take('어깨').parent!.position, initial)
})
test('02 · pole changes the elbow without changing the wrist, FK operates continuously', () => {
  const { take, advance, station, values } = setup(reach)
  const wrist = take('손목').parent!.position,
    elbow = take('팔꿈치').parent!.position
  const w = wrist.clone(),
    e = elbow.clone()
  advance({ pole: -60 })
  assert.ok(elbow.distanceTo(e) > 0.1)
  assert.ok(wrist.distanceTo(w) < 1e-5)
  station.step({ ...values, fk: 1 }, 0, clear)
  assert.ok(wrist.distanceTo(w) < 1e-5)
  advance({ fk: 1, shoulder: 0, elbow: 0 }, 25)
  assert.ok(wrist.distanceTo(w) > 0.3)
  advance({ fk: 0 }, 24)
  assert.ok(wrist.distanceTo(w) < 1e-5)
})
test('03 · 90 degree profiles and actual displayed rings agree, 0 degrees restores the mesh', () => {
  const { take, advance } = setup(twist)
  const sample = sections(90, 0.5)
  for (const [i, expected] of [Math.SQRT1_2, 1, (1 + Math.SQRT1_2) / 2].entries()) {
    const [x, , z] = sample[i].positions[12]
    assert.ok(Math.abs(Math.hypot(x, z) - expected) < 1e-9)
    const name = ['LBS', 'DQS', '혼합'][i]
    const vertex = take(name + ' · 중앙 띠').geometry.getAttribute('position')
    const center = 12 * 48
    assert.ok(Math.abs(Math.hypot(vertex.getX(center), vertex.getZ(center)) / 0.374 - expected) < 1e-6)
  }
  assert.equal(advance({ angle: 135, spread: 1 })['LBS · 반경'], '1.000')
  assert.equal(advance({ angle: 0, spread: 0 })['LBS · 반경'], '1.000')
  assert.equal(advance({ angle: 135, sleeve: 1, mode: 1 })['DQS · 반경'], '1.000')
})
test('04 · pad relaxes, identical impulse responds to stiffness and damping separately', () => {
  function cycle(stiffness: number, damping: number) {
    const { advance } = setup(press)
    const during = advance({ push: 1, stiffness, damping }, 36)
    assert.ok(parseFloat(String(during['눌림'])) > 0)
    const result = advance({}, 202)
    assert.ok(Math.abs(parseFloat(String(result['눌림']))) < 0.01)
    return [parseFloat(String(result['최대 깊이'])), parseFloat(String(result['첫 반동']))]
  }
  const [peak, rebound] = cycle(260, 12)
  assert.ok(cycle(160, 12)[0] > peak)
  assert.ok(cycle(260, 22)[1] < rebound)
})
test('04 · muscle and tissue corrections leave attachment points unchanged', () => {
  const { advance, take } = setup(press)
  const start = take('부착 관절').position.clone()
  const on = advance({ muscle: 1, active: 1 })
  const off = advance({ muscle: 0 })
  assert.ok(parseFloat(String(on['근육 반경'])) > parseFloat(String(off['근육 반경'])))
  assert.deepEqual(start, take('부착 관절').position)
  const hit = advance({ push: 1 }, 48)
  assert.notEqual(parseFloat(String(hit['조직 변위'])), 0)
  assert.equal(parseFloat(String(advance({ tissue: 0 })['조직 변위'])), 0)
})
test('07 · a moving ring outside the aperture never attaches, a catch stops on contact and releases', () => {
  const rig = createBenchArm()
  const frame = (ballY: number, grip = 1) =>
    rig.step({ grip, ballY, angle: 90, muscle: 1, active: 0.6 }, 1 / 60, clear)
  frame(1.7)
  assert.equal(rig.held, false)
  for (let step = 1; step <= 12; step++) frame(1.7 - step * 0.05)
  assert.equal(rig.held, true)
  const at = rig.ring.position.clone()
  frame(0.8)
  assert.deepEqual(rig.ring.position, at)
  frame(0.8, 0)
  assert.equal(rig.held, false)
  assert.equal(rig.ring.position.y, 0.8)
  rig.reset()
  frame(1.3, 0)
  assert.equal(rig.held, false)
})
test('02 · folded chain stops at the mechanical limit without moving its base', () => {
  const { advance } = setup(reach)
  const at = advance({ x: 0.2, wall: -0.1, arm: 0.8, grip: 1 }, 35)
  assert.equal(at['잡기'], 0)
  assert.equal(at['최초 한계'], '팔꿈치 굽힘')
})
test('04 · alternate thigh uses moving limb anchors and deterministic reset', () => {
  const { station, advance, take, values } = setup(press)
  advance({ thigh: 1 })
  const hip = take('부착 관절').position.clone()
  advance({ push: 1 }, 22)
  assert.ok(hip.distanceTo(take('부착 관절').position) > 0.05)
  assert.equal(take('뒷발').visible, true)
  const result = station.read()
  station.reset()
  advance(values, 22)
  assert.deepEqual(station.read(), result)
})
test('07 · the external ring and grip share the same height after changing the wall', () => {
  const arm = createBenchArm()
  arm.step({ ballY: 1.3, wall: 0.3, grip: 1 }, 1 / 60, clear)
  assert.equal(arm.held, false)
  arm.step({ ballY: 1.6, wall: 0.3, grip: 1 }, 1 / 60, clear)
  assert.equal(arm.held, true)
  assert.ok(Math.abs(arm.palm.position.y - arm.ring.position.y) < 1e-6)
})

test('02 · visible finger pads stop at first tube contact, hold from opposite sides, then release onto the peg', () => {
  const { station, values, take } = setup(reach)
  const center = take('목표 고리').position,
    home = center.clone()
  const digits = ['엄지', '1번 손가락', '2번 손가락', '3번 손가락']
  const signedDistance = (point: T.Vector3) => {
    const d = point.clone().sub(center)
    return Math.hypot(Math.hypot(d.x, d.y) - 0.2, d.z) - 0.044
  }
  let first = -1
  for (let tick = 0; tick < 40; tick++) {
    station.step({ ...values, grip: 1 }, 1 / 60, { ...clear, contacts: true })
    station.root.updateMatrixWorld(true)
    for (const label of digits) {
      const tip = take(label + ' · 접촉 패드').getWorldPosition(new T.Vector3())
      const gap = signedDistance(tip) - 0.038
      assert.ok(gap >= -1e-6, 'pad penetrates handle at ' + tick + ' ' + label)
      const marker = take(label + ' · 접점')
      if (marker.visible) {
        assert.ok(Math.abs(gap) < 2e-6)
        assert.ok(Math.abs(signedDistance(marker.position)) < 1e-6)
      }
    }
    if (station.read()['잡기'] && first < 0) first = tick
    if (!station.read()['잡기']) assert.deepEqual(center, home)
  }
  assert.ok(first >= 8)
  assert.equal(station.read()['맞은편 접촉'], 3)
  assert.equal(station.read()['접촉 방향'], '서로 마주 봄')
  assert.match(station.trace!('엄지 · 접촉 패드'), /rig.fingerCurl.*고리 맞닿음/)
  const up = center.y
  station.step(values, 1 / 60, clear)
  assert.equal(station.read()['잡기'], 0)
  assert.ok(Math.abs(up - center.y - (3 * 0.5 * 9.81) / 60 ** 2) < 1e-6)
  for (let i = 0; i < 15; i++) station.step(values, 1 / 60, clear)
  assert.deepEqual(center, home)
  const peg = take('걸이')
  assert.ok(Math.abs(home.y + 0.2 - 0.044 - peg.position.y - 0.033) < 1e-7)
})

test('03 · CPU ray pick shares a source vertex, measured contour and palette weights across three real meshes and the arm', () => {
  const { station, take, advance } = setup(twist)
  station.root.updateMatrixWorld(true)
  const shell = take('DQS · 중앙 띠')
  const ray = new T.Raycaster(new T.Vector3(0.01, 0.88, 3), new T.Vector3(0, 0, -1))
  const hit = ray.intersectObject(shell, false)[0]
  const part = shell.userData.pickPart(hit)
  const index = Number(station.read()['원본점'])
  assert.ok([hit.face!.a, hit.face!.b, hit.face!.c].includes(index))
  assert.equal(Math.floor(index / 48), 6)
  assert.match(station.trace!(part), /sleeve\[6\].*cuff 75% · end 25%.*skin.dualQuaternion/)
  const sample = (name: string) => {
    const m = take(name)
    const pos = m.geometry.getAttribute('position')
    const marker = take(name + ' · 원본점 ' + index)
    assert.ok(marker.visible)
    assert.deepEqual(marker.position, new T.Vector3().fromBufferAttribute(pos, index))
    return marker.position
  }
  const recorded = sample('DQS · 중앙 띠').clone()
  for (const name of ['LBS', '혼합']) sample(name + ' · 중앙 띠')
  const expectedArea = 0.5 * 48 * 0.374 ** 2 * Math.sin((2 * Math.PI) / 48)
  const expectedPerimeter = 96 * 0.374 * Math.sin(Math.PI / 48)
  assert.equal(station.read()['선택 면적'], expectedArea.toFixed(3) + ' m²')
  assert.equal(station.read()['선택 둘레'], expectedPerimeter.toFixed(3) + ' m')
  const modified = advance({ angle: 135, spread: 1 })
  assert.equal(modified['원본점'], index)
  assert.equal(modified['관절 영향'], 'cuff 50% · mid 50%')
  assert.ok(recorded.distanceTo(sample('DQS · 중앙 띠')) > 0.02)
  const restored = advance({ angle: 90, spread: 0 })
  assert.deepEqual(recorded, sample('DQS · 중앙 띠'))
  assert.equal(restored['점 반경비 · L / D / 혼합'], '0.791 / 1.000 / 0.895')
  advance({ sleeve: 1, mode: 2 })
  sample('아래팔 · 소매')
  assert.match(station.trace!(part), /skin.hybrid 50%/)
  station.reset()
  advance({ sleeve: 0 })
  assert.equal(station.read()['원본점'], undefined)
})
test('04 · contact marker belongs to both the indenter and the displaced grid, while a picked point stays attached', () => {
  const { station, values, take } = setup(press)
  const surface = take('격자 패드')
  station.root.updateMatrixWorld(true)
  const ray = new T.Raycaster(new T.Vector3(-0.96, 3, 0), new T.Vector3(0, -1, 0))
  const first = ray.intersectObject(surface, false)[0]
  const name = surface.userData.pickPart(first)
  const index = Number(station.read()['선택한 점'])
  const selected = take('선택한 패드 점')
  for (let i = 0; i < 50; i++) {
    station.step({ ...values, offset: i < 25 ? 0 : 0.35, force: 55 }, 1 / 60, {
      ...clear,
      contacts: true,
    })
    station.root.updateMatrixWorld(true)
    const point = take('패드 접점').getWorldPosition(new T.Vector3())
    const sphere = take('누름쇠').getWorldPosition(new T.Vector3())
    assert.ok(Math.abs(sphere.distanceTo(point) - 0.26) < 1e-6)
    const pos = surface.geometry.getAttribute('position')
    assert.deepEqual(selected.position, new T.Vector3().fromBufferAttribute(pos, index))
    assert.equal(pos.getY(0), 0, 'fixed seam')
  }
  assert.match(station.trace!(name), /패드 \[16, 24\].*55 N.*변위/)
})
test('04 · tissue motion moves the centroid without inflating the muscle and does not depend on marker visibility', () => {
  const { advance, station, values } = setup(press)
  const still = advance({ active: 1 })
  const moving = advance({ push: 1 }, 49)
  assert.notEqual(moving['조직 변위'], still['조직 변위'])
  assert.equal(moving['근육 반경'], still['근육 반경'])
  station.step(values, 0, { bones: true, contacts: true, surface: true })
  assert.deepEqual(station.read(), moving)
})

test('02 · the rear stop is continuous across the shoulder and FK protects the pedestal', () => {
  const { take, advance } = setup(reach)
  const elbow = take('팔꿈치').parent!.position,
    wrist = take('손목').parent!.position
  advance({ x: 0.2, pole: 0, wall: 0.1 })
  let previous = elbow.clone()
  for (let step = 9; step >= -10; step--) {
    const x = step / 50
    const s = advance({ x, grip: 1 })
    assert.ok(previous.distanceTo(elbow) < 0.12, 'no pole flip at ' + x)
    if (x < -0.08) {
      assert.equal(s['최초 한계'], '어깨 후방')
      assert.equal(s.잡기, 0)
    }
    previous = elbow.clone()
  }
  const limited = advance({ x: 0.4, grip: 0, fk: 1, shoulder: 0, elbow: 110 }, 20)
  assert.equal(limited['최초 한계'], '받침 간섭')
  assert.ok(wrist.y >= 0.3799)
})

test('03 · single sleeve A/B keeps the same transform, input angle and camera target', () => {
  const { station, advance, take } = setup(twist)
  const visible = (method: string) => take(method + ' · 중앙 띠').parent!.parent!.visible
  const a = advance({ sleeve: 2, angle: 135, mode: 0 })
  station.root.updateMatrixWorld(true)
  const before = take('LBS · 중앙 띠').matrixWorld.clone()
  assert.ok(visible('LBS') && !visible('DQS') && !visible('혼합'))
  const b = advance({ mode: 1 })
  station.root.updateMatrixWorld(true)
  assert.ok(visible('DQS') && !visible('LBS') && !visible('혼합'))
  assert.deepEqual(before, take('DQS · 중앙 띠').matrixWorld)
  assert.ok(parseFloat(String(b['선택 면적'])) > parseFloat(String(a['선택 면적'])))
  assert.deepEqual(advance({ mode: 0 }), a)
  advance({ sleeve: 0 })
  assert.ok(visible('DQS') && visible('LBS') && visible('혼합'))
})
