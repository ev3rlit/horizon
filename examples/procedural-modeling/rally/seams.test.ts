import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCar } from './car'
import { Car, base, edited } from './parts'
import { checkSeams } from './seams'

const original = buildCar(base)
function copy() {
  const car = new Car(base)
  car.parts.push(...original.parts.map((p) => ({ ...p, local: p.local.clone() })))
  return car
}

test('V1.1–2: world-plane cuts, lamp apertures, folded arches and 12 mm edit meet the fixed drawing limits', () => {
  const before = checkSeams(original)
  const after = checkSeams(buildCar(edited))
  for (const report of [before, after]) {
    assert.equal(report.pass, true, JSON.stringify(report))
    for (const { gap, lamp, arch } of report.sides) {
      assert.equal(gap.measured, 128)
      assert.ok(gap.minMm !== null && gap.minMm >= 3 && gap.maxMm !== null && gap.maxMm <= 4)
      assert.ok(gap.maxStepMm !== null && gap.maxStepMm <= 0.5)
      assert.equal(lamp.probes, 73)
      assert.deepEqual(lamp.closed, [])
      assert.equal(arch.probes, 18)
      assert.deepEqual(arch.closed, [])
      assert.ok(arch.maxReturn !== null && arch.maxReturn <= 0.05)
    }
  }
  assert.ok(Math.abs(before.sides[0].arch.tip![0] + 920) <= 0.05)
  assert.ok(Math.abs(after.sides[0].arch.tip![0] + 932) <= 0.05)
  assert.deepEqual(before.sides[1], after.sides[1])
  assert.deepEqual(before.sides[0].lamp, after.sides[0].lamp)
})

test('V1.1: translation of the actual bonnet fails for steps, welds and excess opening', () => {
  const car = copy()
  const panel = car.parts.find((p) => p.id === 'BonnetPanel')!
  panel.local.setPosition(0, 0.001, 0)
  const flush = checkSeams(car)
  assert.equal(flush.pass, false)
  assert.ok(flush.sides.every((s) => s.gap.maxStepMm! > 0.5))
  panel.local.setPosition(-0.0035, 0, 0)
  const weld = checkSeams(car)
  assert.equal(weld.pass, false)
  assert.ok(weld.sides[0].gap.minMm! < 0.05)
  assert.ok(weld.sides[1].gap.maxMm! > 4)
})

test('V1.1: missing and doubled intersections are not accepted as a nominal gap', () => {
  const car = copy()
  const panel = car.parts.find((p) => p.id === 'BonnetPanel')!
  const mesh = panel.mesh
  panel.mesh = { ...mesh, indices: new Uint32Array([...mesh.indices, ...mesh.indices]) }
  const ambiguous = checkSeams(car)
  assert.equal(ambiguous.pass, false)
  assert.equal(ambiguous.sides[0].gap.ambiguous.length, 128)
  panel.mesh = { ...mesh, indices: new Uint32Array() }
  const missing = checkSeams(car)
  assert.equal(missing.pass, false)
  assert.equal(missing.sides[0].gap.missed.length, 128)
})

test('V1.1: a painted bridge, a panel inside the lamp and a cap on the wheel opening are visible to the probes', () => {
  const car = copy()
  const { box } = car.group('Test')
  box('Bridge', 'body', [-654, 842, 1210], [10, 16, 40])
  box('Lamp', 'body', [-718, 591, 1891], [20, 20, 2])
  box('Arch', 'body', [974, 326, 1210], [5, 20, 20])
  const result = checkSeams(car)
  const [left, right] = result.sides
  assert.equal(result.pass, false)
  assert.ok(left.gap.bridges.some((b) => b.part === 'TestBridge'))
  assert.ok(left.lamp.closed.some((p) => p.part === 'TestLamp'))
  assert.ok(right.arch.closed.some((p) => p.part === 'TestArch'))
})
