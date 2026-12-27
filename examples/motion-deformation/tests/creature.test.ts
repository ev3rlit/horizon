import { strict as assert } from 'node:assert'
import test from 'node:test'
import { Vector3, Mesh } from 'three'
import { createStride, type AnimalInput } from '../src/creature-motion'
import { step, body, createAnimal } from '../src/creature'
const dt = 1 / 60
const hidden = { bones: false, contacts: false, surface: false }
const inspect = { bones: true, contacts: true, surface: true }

test('P1 | sliding board: local anchor, weight shift, release and independent fallback', () => {
  const a = createStride()
  const first = a.update({}, 0)
  let f = first
  for (let i = 0; i <= 20; i++) {
    f = a.update({ slide: i * 0.01 }, dt)
    assert.equal(f.destination, 'slider')
    assert.ok(f.slip! < 0.002)
    assert.ok(Math.abs(f.feet[0].paw[0] - 0.49 - 0.01 * i) < 1e-8)
    assert.ok(Math.abs(f.feet[0].paw[1]) < 1e-8)
  }
  assert.ok(first.feet[0].hip[1] > f.feet[0].hip[1] + 0.04)
  const height = []
  for (let i = 0; i < 40; i++) {
    f = a.update({ slide: 0.7 }, dt)
    height.push(f.feet[0].paw[1])
  }
  assert.equal(f.destination, 'spare')
  assert.ok(f.plant > f.release)
  assert.ok(Math.max(...height) > 0.2)
  assert.ok(Math.abs(f.feet[0].paw[1] - 0.065) < 1e-8)
  assert.equal(f.slip, undefined)
  for (let i = 0; i < 40; i++) f = a.update({ slide: 0.65, support: 0 }, dt)
  assert.equal(f.destination, 'back')
  assert.ok(f.trunk[0] < -0.1)
  assert.ok(Math.abs(f.feet[0].paw[1]) < 1e-8)
  assert.ok(f.feet[0].paw[0] < 0.3)
  const x = f.feet[0].paw[0]
  assert.ok(Math.abs(a.update({ slide: 0.56, support: 0 }, dt).feet[0].paw[0] - x) < 1e-8)
  for (let i = 0; i < 40; i++) f = a.update({ slide: 0, drop: 0.1 }, dt)
  assert.ok(Math.abs(f.feet[0].paw[1] + 0.1) < 1e-8)
})

test('P1 | a board can be present but outside reach, geometry decides the outcome', () => {
  const a = createStride()
  const outcome = (v: AnimalInput) => {
    let f
    for (let i = 0; i < 45; i++) f = a.update({ slide: 0.7, ...v }, dt)
    return f!.destination
  }
  assert.equal(outcome({ spare: 0.55 }), 'spare')
  assert.equal(outcome({ spare: 0.75 }), 'back')
  assert.equal(outcome({ spare: 0.75, length: 1.2 }), 'spare')
})

test('P3 | 2/4/6/8 limb recipes keep segment lengths and refuse invalid replacements', () => {
  const a = createStride()
  let rev = 0
  for (const legs of [2, 4, 6, 8, 4]) {
    const touches = new Set<string>()
    let f
    for (let i = 0; i < 120; i++) {
      f = a.update({ legs, speed: 0.7, length: 1.15, tail: 12 }, dt)
      assert.equal(f.feet.length, legs)
      assert.equal(f.joints, legs * 3 + 13)
      assert.ok(f.reach < 1e-7)
      for (const limb of f.feet) {
        const { knee, hip, ankle } = limb
        const dist = (a: readonly number[], b: readonly number[]) =>
          Math.hypot(...a.map((v, i) => v - b[i]))
        assert.ok(Math.abs(dist(knee, hip) - 0.378 * 1.15) < 1e-7)
        assert.ok(Math.abs(dist(knee, ankle) - 0.407 * 1.15) < 1e-7)
        if (limb.planted) touches.add(limb.key)
      }
    }
    assert.equal(touches.size, legs)
    assert.ok(f!.revision > rev)
    rev = f!.revision
    assert.throws(() => a.update({ legs: 5 }, 0), /creature.anatomy/)
    assert.equal(a.update({ legs, speed: 0.7, length: 1.15, tail: 12 }, 0).revision, rev)
  }
})

test('P3 | contact support, generated geometry, independent reference and diagnostic overlays', () => {
  for (const d of [step, body]) {
    const station = d.create()
    const values = Object.fromEntries(d.controls.map((c) => [c.key, c.initial]))
    const input = { ...values, legs: 8, tail: 0, spine: 1.2 }
    station.step(input, dt, hidden)
    const baseline = station.read()
    station.step(input, 0, inspect)
    assert.deepEqual(station.read(), baseline)
    assert.equal(station.read()['골격'], '25 관절 · 8발')
    let visiblePaws = 0,
      tails = 0
    station.root.traverseVisible((o) => {
      if (o.name.startsWith('발바닥')) visiblePaws++
      if (o instanceof Mesh && o.name.startsWith('꼬리')) tails++
      if (o instanceof Mesh) {
        assert.ok(o.geometry.attributes.position.array.every(Number.isFinite), o.name)
        assert.ok(o.geometry.attributes.normal.array.every(Number.isFinite), o.name)
      }
    })
    assert.equal(visiblePaws, d === step ? 8 : 12)
    assert.equal(tails, d === step ? 0 : 1)
    assert.ok(station.trace!('발바닥 · L0').includes('무릎'))
    station.reset()
    station.step(input, dt, hidden)
    assert.deepEqual(station.read(), baseline)
  }
})

test('P4 | a mounted load follows the generated spine while landing, repeatable after reset', () => {
  const a = createAnimal()
  const back = () => a.back.getWorldPosition(new Vector3())
  const start = back()
  const sag = a.update({ legs: 6, crouch: 1, lean: 0.9, wind: 1 }, dt, inspect)
  assert.ok(back().y < start.y - 0.18)
  assert.ok(sag.feet.some((f) => !f.planted))
  assert.ok(sag.feet.filter((f) => f.planted).every((f) => Math.abs(f.paw[1]) < 1e-6))
  a.reset()
  a.update({}, 0)
  assert.deepEqual(back().toArray(), start.toArray())
})

test('P1 | releasing, moving and removing the spare reports the actual candidate and contact target', () => {
  const device = step.create()
  const inspectPart = (name: string) => device.root.getObjectByName(name)!
  const v = { slide: 0.7, spare: 0.55, support: 1 }
  for (let i = 0; i < 39; i++) device.step(v, dt, inspect)
  assert.equal(device.read()['왼쪽 앞발'], '보조판 지지')
  assert.equal(device.read()['판 위 미끄러짐'], '0.0 mm')
  assert.equal(inspectPart('다음 발 목표').visible, true)
  assert.equal(inspectPart('사용할 수 없는 보조판').visible, false)
  assert.match(device.trace!('발바닥 · L0'), /판 로컬/)
  assert.match(device.trace!('발바닥 · L0'), /발목 끝점 100%/)
  const contact = inspectPart('발바닥 · L0')
  const x = contact.position.x
  device.step({ ...v, spare: 0.6 }, dt, inspect)
  assert.ok(Math.abs(contact.position.x - x - 0.05) < 0.002)
  device.step({ ...v, spare: 0.85 }, dt, inspect)
  assert.match(String(device.read()['보조판 판정']), /거리 .* 초과/)
  assert.equal(inspectPart('사용할 수 없는 보조판').visible, true)
  assert.match(device.trace!('보조판'), /거리 .* 초과/)
  for (let i = 0; i < 39; i++) device.step({ ...v, support: 0 }, dt, inspect)
  assert.equal(device.read()['왼쪽 앞발'], '후퇴')
  assert.match(device.trace!('앞판 손잡이'), /보조판 제거/)
  const before = device.read()
  device.step({ ...v, support: 0 }, 0, hidden)
  assert.deepEqual(device.read(), before)
  assert.equal(inspectPart('사용할 수 없는 보조판').visible, false)
})

test('P1 | one push starts and ends at the current setting, and pause does not advance the stroke', () => {
  const station = step.create()
  const v = { slide: 0.18, push: 0 }
  station.step(v, 0, hidden)
  const plate = station.root.getObjectByName('왼쪽 앞판')!.parent!
  const x = plate.position.x
  v.push++
  station.step(v, dt, hidden)
  assert.ok(Math.abs(plate.position.x - x) < 0.002)
  for (let i = 0; i < 105; i++) station.step(v, dt, hidden)
  assert.equal(station.read()['왼쪽 앞발'], '보조판 지지')
  const facts = station.read()
  for (let i = 0; i < 12; i++) station.step(v, 0, inspect)
  assert.deepEqual(station.read(), facts)
  for (let i = 0; i < 160; i++) station.step(v, dt, hidden)
  assert.equal(plate.position.x, x)
  assert.equal(station.read()['왼쪽 앞발'], '앞판 고정')
})

test('P1/P3 | no belt-relative slip through slow gait, pace changes, limb retarget and settling', () => {
  for (const legs of [2, 4, 6, 8]) {
    const rig = createStride()
    let f = rig.update({ legs }, 0),
      supports = 0,
      stopping = false
    for (let i = 0; i < 286; i++) {
      const speed = i < 55 ? 0.15 : i < 90 ? 0.7 : i < 132 ? 0.9 : i < 204 ? 0.41 : 0
      const length = i < 70 ? 1 : 1.15
      const previous = f
      f = rig.update({ legs, speed, length }, dt)
      if (i === 70) {
        assert.ok(f.cycles > previous.cycles)
        assert.ok(f.offset > previous.offset)
      }
      if (i === 204) assert.equal(f.stopping, true)
      for (const [j, foot] of f.feet.entries()) {
        const last = previous.feet[j]
        if (foot.planted && last.planted) {
          supports++
          const drift = foot.paw[0] + f.offset - (last.paw[0] + previous.offset)
          assert.ok(
            Math.abs(drift) < 0.002,
            legs + ' legs, ' + foot.key + ' at tick ' + i + ' drift ' + drift,
          )
        }
        if (f.stopping && !foot.planted) stopping = true
      }
      assert.ok(
        f.feet.some((foot) => foot.planted),
        'lost all supports',
      )
      assert.ok(f.reach < 1e-8)
    }
    assert.ok(supports > 200)
    assert.ok(stopping)
    assert.equal(f.walking, false)
    assert.equal(f.stopping, false)
    assert.equal(f.feet.filter((foot) => foot.planted).length, legs)
    assert.ok(f.feet.every((foot) => Math.abs(foot.paw[1]) < 1e-7))
  }
})

test('P3 | reference and variant resolve the picked foot separately and expose a stale selection', () => {
  const station = body.create()
  const values = { legs: 8, spine: 1.2, length: 1.15, speed: 0.5 }
  for (let i = 0; i < 20; i++) station.step(values, dt, hidden)
  const original = station.root.getObjectByName('발바닥 · L0 · 원형')!
  const variant = station.root.getObjectByName('발바닥 · L0')!
  assert.equal(original.userData.control, 'speed')
  assert.equal(variant.userData.control, 'length')
  assert.match(station.trace!(original.name), /왼쪽 원형.*legs 4 .*length 1 /)
  assert.match(station.trace!(variant.name), /legs 8 .*length 1.15/)
  assert.match(station.trace!('관절 · R3'), /50%/)
  station.step({ ...values, legs: 2 }, dt, hidden)
  assert.match(station.trace!('관절 · R3'), /현재 몸에는 이 관절이 없습니다/)
  assert.match(station.trace!(original.name), /legs 4/)
})

test('P1 | dragged floor mark advances the animal on the deck, routes applied travel once, and stops on its plates', () => {
  const station = step.create()
  const v = { speed: 0.6, slide: 0.6 }
  station.step(v, 0, hidden)
  const unit = station.root.getObjectByName('산솔 · 다족 체형')!
  const mark = station.root.getObjectByName('보행 목표')!
  assert.equal(mark.userData.control, 'slide')
  const planted = station.root.getObjectByName('발바닥 · L0')!
  const before = planted.getWorldPosition(new Vector3())
  for (let i = 0; i < 12; i++) station.step(v, dt, hidden)
  assert.ok(Math.abs(unit.position.x - 0.12) < 1e-6)
  assert.ok(before.distanceTo(planted.getWorldPosition(new Vector3())) < 0.002)
  for (let i = 0; i < 45; i++) station.step(v, dt, hidden)
  assert.ok(Math.abs(unit.position.x - 0.4) < 1e-6)
  assert.equal(station.read()['이동 / 목표'], '40.0 / 40.0 cm')
  for (const terrain of [1, 2]) {
    for (let i = 0; i < 30; i++) station.step({ ...v, terrain }, dt, hidden)
    assert.equal(station.read()['도달 오차'], '0.0 mm')
  }
  for (let i = 0; i < 100; i++) station.step({ speed: 0, slide: 0 }, dt, hidden)
  assert.equal(unit.position.x, 0)
  assert.equal(station.read()['왼쪽 앞발'], '앞판 고정')
})
