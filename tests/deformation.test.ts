import test from 'node:test'
import assert from 'node:assert/strict'
import { DeformationField, materials, type SurfaceContact } from '#deformation'
import { deformationWGSL } from '#deformation/webgpu'

const center = { x: 0, z: 0, width: 0.16, length: 0.16, duration: 0.2 }
const load = { ...center, normalForce: 720 }
const boot = { ...load, width: 0.136, length: 0.306, brush: 'boot' as const }
const close = (actual: number, expected: number, tolerance = 1e-7) =>
  assert(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected} (±${tolerance})`)

test('Base height and slope are additive, untouched areas do not allocate', () => {
  const baseHeight = (x: number, z: number) => 70 + x * 0.5 - z * 0.25
  const field = new DeformationField({ material: 'snow', baseHeight })
  const probe = field.sample(16000, -16000)
  assert.equal(probe.height, baseHeight(16000, -16000))
  assert.equal(probe.displacement, 0)
  close(probe.normal[0] / probe.normal[1], -0.5)
  close(probe.normal[2] / probe.normal[1], 0.25)
  assert.equal(field.stats.tiles, 0)
  field.apply(load)
  const p = field.sample(0.017, 0.029)
  close(p.height, baseHeight(0.017, 0.029) + p.displacement)
  close(p.displacement, p.plastic + p.elastic + p.rim)
  close(Math.hypot(...p.normal), 1)
  assert.equal(field.heightAt(0.017, 0.029), p.height)
  field.clear()
  assert.equal(field.heightAt(0, 0), 70)
  assert.equal(field.stats.tiles, 0)
})

test('Zero force, zero duration and sub-yield pressure are exact no-ops', () => {
  const field = new DeformationField({ material: 'sand' })
  for (const c of [
    { ...load, normalForce: 0 },
    { ...load, duration: 0 },
    { ...center, pressurePa: materials.sand.yieldPa },
  ])
    assert.equal(field.apply(c), false)
  assert.equal(field.stats.bytes, 0)
  assert.equal(field.apply(load), true)
  const before = field.sample(0, 0)
  assert.equal(field.apply({ ...center, pressurePa: 99 }), false)
  assert.deepEqual(field.sample(0, 0), before)
})

test('Known overstress gives an analytical response and distinct recovery times', () => {
  const material = { ...materials.mud, yieldPa: 5000, resistance: 10000, recovery: 5, rebound: 0.5 }
  const field = new DeformationField({ material })
  field.apply({ ...center, pressurePa: 55000 })
  const p = field.sample(0, 0)
  close(p.compaction, 1 - Math.exp(-1))
  close(p.height, -material.maxDepth * p.compaction)
  field.advance(0.5)
  const q = field.sample(0, 0)
  close(q.compaction, 1 - Math.exp(-(2 ** -0.1)))
  close(q.elastic, -material.maxDepth * (1 - material.plasticity) * (1 - Math.exp(-0.5)))
  assert(q.height > p.height && q.plastic < 0 && q.elastic < 0)
  field.advance(120)
  assert.equal(field.stats.tiles, 0)
  assert.equal(field.heightAt(0, 0), 0)
})

test('Large simulation times retain fresh contacts and older cells on a rewritten tile', () => {
  const material = { ...materials.mud, recovery: 2100 }
  const now = new DeformationField({ material })
  const later = new DeformationField({ material })
  later.advance(1_000_000_021.125)
  for (const field of [now, later]) {
    field.apply({ ...load, x: 0.06, z: 0.16 })
  }
  const compare = () => {
    for (const x of [0.06, 0.18, 0.26, 0.33]) {
      const a = now.sample(x, 0.16)
      const b = later.sample(x, 0.16)
      close(a.height, b.height)
      close(a.compaction, b.compaction)
    }
  }
  compare()
  for (const field of [now, later]) field.advance(1024.625)
  const old = now.sample(0.06, 0.16)
  assert(old.plastic < 0)
  for (const field of [now, later]) field.apply({ ...load, x: 0.26, z: 0.16 })
  compare()
  close(now.sample(0.06, 0.16).plastic, old.plastic)
  for (const field of [now, later]) field.advance(0.375)
  compare()
})

test('Force, contact area and duration affect local depth independently', () => {
  const sink = (c: SurfaceContact) => {
    const f = new DeformationField({ material: 'mud' })
    f.apply(c)
    return -f.heightAt(0, 0)
  }
  assert(sink(load) > sink({ ...load, width: 0.28, length: 0.28 }))
  assert(sink(load) > sink({ ...load, normalForce: 240 }))
  assert(sink(load) > sink({ ...load, duration: 0.05 }))
  close(sink({ ...center, pressurePa: 35000 }), sink({ ...center, width: 0.4, pressurePa: 35000 }))
  assert(sink({ ...load, width: 0.28 }) > 0)
})

test('Repeated footprints harden and stay bounded. Recovery is independent of frame subdivision', () => {
  for (const material of ['snow', 'mud', 'sand'] as const) {
    const field = new DeformationField({ material })
    const changes = []
    let depth = 0
    for (let i = 0; i < 88; i++) {
      field.apply(boot)
      const p = field.sample(0, -0.1)
      assert(p.compaction >= 0 && p.compaction <= 1)
      assert(-p.height >= depth - 1e-7 && -p.height <= materials[material].maxDepth)
      changes.push(-p.height - depth)
      depth = -p.height
    }
    assert(changes[1] > 0 && changes[1] < changes[0])
    assert(depth >= 0.999 * materials[material].maxDepth)
    const other = new DeformationField({ material })
    other.apply({ ...boot, duration: boot.duration * 88 })
    for (let i = 0; i < 60; i++) field.advance(1 / 60)
    other.advance(1)
    close(field.heightAt(0, -0.1), other.heightAt(0, -0.1))
  }
})

test('Presets retain different depths under identical load', () => {
  const depth = (material: keyof typeof materials) => {
    const f = new DeformationField({ material })
    f.apply(boot)
    return -f.heightAt(0, -0.1)
  }
  assert(depth('snow') > depth('mud') && depth('mud') > depth('sand') && depth('sand') > 0)
})

test('A yawed boot crosses negative tile seams without clipping or mirroring', () => {
  const a = new DeformationField({ material: 'mud' }),
    b = new DeformationField({ material: 'mud' })
  a.apply(boot)
  b.apply({ ...boot, x: -3.2, z: 1.6, yaw: Math.PI / 2 })
  assert(a.heightAt(0, -0.1) < a.heightAt(0, -0.025))
  assert(a.heightAt(0, 0.12) < 0)
  assert.equal(a.heightAt(0.12, 0), 0)
  assert.equal(b.stats.tiles, 4)
  for (let i = -13; i <= 13; i++)
    for (let j = -21; j <= 21; j++) {
      const x = i * 0.0095,
        z = j * 0.0095
      close(a.heightAt(x, z), b.heightAt(-3.2 + z, 1.6 - x))
    }
})

test('The outer sole and unloaded arch reflect across the direction of travel', () => {
  const left = new DeformationField({ material: 'snow' }),
    right = new DeformationField({ material: 'snow' })
  left.apply({ ...boot, foot: 'left' })
  right.apply({ ...boot, foot: 'right' })
  assert(right.heightAt(0.03, -0.033) < right.heightAt(-0.03, -0.033))
  for (let x = -0.06; x <= 0.06; x += 0.01)
    for (let z = -0.14; z <= 0.14; z += 0.01) close(left.heightAt(x, z), right.heightAt(-x, z))
})

test('Integrated rim volume matches each preset, and slip biases material along travel', () => {
  for (const material of ['sand', 'snow', 'mud'] as const) {
    const f = new DeformationField({ material })
    f.apply({ ...load, slip: 0.8 })
    let lost = 0,
      rim = 0,
      bias = 0
    for (let i = -16; i <= 16; i++)
      for (let j = -16; j <= 16; j++) {
        const p = f.sample(i * 0.01, j * 0.01)
        lost -= p.plastic
        rim += p.rim
        bias += p.rim * j
        assert(p.rim >= 0 && p.rim <= materials[material].maxDepth)
      }
    close(rim / lost, materials[material].redistribution)
    assert(bias > 0)
  }
})

test('Swept tyre leaves a continuous rut and spreads a fixed impulse across the path', () => {
  const track = {
    brush: 'tire' as const,
    width: 0.2,
    length: 0.24,
    x: 1.2,
    z: -0.32,
    from: { x: -1.2, z: -0.32 },
    normalForce: 2800,
    duration: 0.48,
  }
  const slow = new DeformationField({ material: 'mud' }),
    fast = new DeformationField({ material: 'mud' })
  slow.apply(track)
  fast.apply({ ...track, duration: 0.12 })
  for (let i = -120; i <= 120; i++) {
    const h = slow.heightAt(i / 100, -0.32)
    assert(h < 0 && h < fast.heightAt(i / 100, -0.32))
    assert.equal(slow.heightAt(i / 100, -0.58), 0)
  }
  assert.equal(slow.heightAt(1.48, -0.32), 0)
})

test('Moving force integrates to the same normal impulse across frame rates and a diagonal slide', () => {
  // With zero yield we can invert the compression curve at each cell and
  // independently integrate pressure over time and area.
  const material = { ...materials.mud, yieldPa: 0, redistribution: 0 }
  for (const [segments, yaw] of [
    [1, 0],
    [5, 0],
    [80, 0],
    [7, 0.3],
  ]) {
    const field = new DeformationField({ material })
    for (let i = 0; i < segments; i++)
      field.apply({
        brush: 'tire',
        width: 0.21,
        length: 0.24,
        yaw,
        from: { x: 0, z: (i * 2) / segments - 1 },
        x: 0,
        z: ((i + 1) * 2) / segments - 1,
        normalForce: 2700,
        duration: 0.6 / segments,
      })
    let impulse = 0
    for (let x = -20; x <= 20; x++)
      for (let z = -120; z <= 120; z++) {
        const p = field.sample(x * 0.01, z * 0.01)
        impulse += -Math.log1p(-p.compaction) * material.resistance * 0.01 ** 2
      }
    close(impulse, 2700 * 0.6, 0.001)
  }
})

test('Sparse history evicts least recently modified tiles and reuses cleared storage', () => {
  const field = new DeformationField({ material: 'snow', maxTiles: 2 })
  const stamp = (tile: number) => field.apply({ ...load, x: tile * 0.32 + 0.16, z: 0.16 })
  stamp(0)
  stamp(1)
  stamp(0)
  stamp(2)
  assert.deepEqual(field.stats, { tiles: 2, bytes: 32768, evictions: 1 })
  assert(field.heightAt(0.16, 0.16) < field.heightAt(0.8, 0.16))
  assert.equal(field.heightAt(0.48, 0.16), 0)
  field.clear()
  assert.deepEqual(field.stats, { tiles: 0, bytes: 0, evictions: 0 })
})

test('Malformed contacts and impossible work sizes fail before changing state', () => {
  const f = new DeformationField({ material: 'sand' })
  for (const bad of [
    { width: 0.001 },
    { length: Infinity },
    { x: NaN },
    { z: 1e30 },
    { duration: -1 },
    { brush: 'toe' },
    { slip: 1.1 },
    { yaw: Infinity },
    { normalForce: -1 },
    { pressurePa: 12 },
    { normalForce: undefined },
    { from: { x: 1e5, z: 0 } },
    { from: { x: Infinity, z: 0 } },
  ])
    assert.throws(() => f.apply({ ...load, ...bad } as SurfaceContact), RangeError)
  for (const bad of [0, -1, NaN, Infinity]) {
    assert.throws(() => new DeformationField({ material: 'snow', cellSize: bad }), RangeError)
    assert.throws(
      () => new DeformationField({ material: { ...materials.mud, recovery: bad } }),
      RangeError,
    )
  }
  for (const bad of [-0.1, NaN, Infinity]) assert.throws(() => f.advance(bad), RangeError)
  assert.throws(() => f.sample(NaN, 0), RangeError)
  assert.throws(() => new DeformationField({ material: 'snow', maxTiles: 0 }), RangeError)
  assert.throws(
    () => new DeformationField({ material: { ...materials.snow, plasticity: 1.1 } }),
    RangeError,
  )
  assert.throws(() => deformationWGSL(0, -1), RangeError)
  assert.equal(f.time, 0)
  assert.equal(f.stats.tiles, 0)
})
