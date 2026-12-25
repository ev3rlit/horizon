import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  seconds,
  ok,
  err,
  issue,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import { keyframe, track, loop } from '../packages/engine/src/animation'
import { quantity, convert, range } from '../packages/engine/src/units'
import {
  vfx,
  vfxResult,
  parallel,
  after,
  delay,
  particles,
  spray,
  stationary,
  appearance,
  removeLayer,
  replaceLayer,
  sparks,
  dust,
  lightFlash,
  shockwave,
  decal,
  impactVfx,
  compileVfx,
  compileVfxResult,
  emission,
  space,
  type Layer,
  type VfxFrame,
  type VfxBuffer,
} from '../packages/engine/src/vfx'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function fault(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const deck = space('Deck', 'm')
const hit = emission(deck, [2, 0.03, -1], [0, 4, 0], 1234)
const q = (u: number) => quantity('normalized', u)
const radius = track(
  'm',
  keyframe(seconds(0), convert(quantity('cm', 5), 'm')),
  keyframe(seconds(0.25), quantity('m', 0.1)),
)
const opacity = track('normalized', keyframe(seconds(0), q(1)), keyframe(seconds(0.5), q(0)))
const glow = appearance('glow', '#ffc776', radius, opacity)
const warm = particles('warm', stationary(), glow)
const lift = spray(3, quantity('m/s', 3), quantity('deg', 0), quantity('m/s2', -9.81))
const plume = particles('spray', lift, appearance('streak', '#f2ffff', radius, opacity))
function one(frame: VfxFrame, id: string) {
  const match = frame.layers.find((l) => l.id === id)
  if (!match) assert.fail(id)
  return match
}
const show = vfx('Surf', parallel(after('warm', delay(seconds(0.01), plume)), warm))
for (const format of ['json', 'yaml'] as const) {
  const round = (data: unknown) =>
    value(declarationSource(value(declarationWriter(format)(data)), format, 'surf.' + format).read())
  test(
    format + ' · dependency order schedules half-open lifetimes without changing drawing order',
    () => {
      const plan = value(compileVfxResult(round(show)))
      assert.deepEqual(plan.ir, show)
      assert.deepEqual(plan.order, ['warm', 'spray'])
      assert.equal(plan.duration, 1.01)
      assert.equal(plan.capacity, 4)
      assert.deepEqual(
        plan.layers.map((l) => [l.id, l.offset, l.count, l.start, l.end, l.source]),
        [
          ['spray', 0, 3, 0.51, 1.01, ['parts', 0, 'parts', 0]],
          ['warm', 3, 1, 0, 0.5, ['parts', 0, 'parts', 1]],
        ],
      )
      const run = value(plan.spawn(hit))
      const frame = (t: number) => value(run.read(t))
      assert.deepEqual(frame(-1).layers, [])
      assert.deepEqual(frame(0).normal, [0, 1, 0])
      assert.ok(Math.abs(one(frame(0.125), 'warm').radius - 0.075) < 1e-16)
      assert.equal(one(frame(0.499999), 'warm').radius, 0.1)
      for (const time of [0.5, 0.509999, 1.01, 300]) assert.deepEqual(frame(time).layers, [])
      assert.deepEqual(one(frame(0.51), 'spray').points[0].position, hit.position)
      assert.equal(one(frame(1.009999), 'spray').points.length, 3)
      const result = one(frame(0.76), 'spray')
      assert.equal(result.opacity, 0.5)
      assert.equal(result.age, 0.25)
      // Independently apply the coast spray equation y = v t - 4.905 t² + 0.03.
      for (const { position, velocity } of result.points) {
        assert.deepEqual(position, [2, 3 * 0.25 - 4.905 * 0.25 ** 2 + 0.03, -1])
        assert.deepEqual(velocity, [0, 3 - 9.81 * 0.25, 0])
      }
      assert.deepEqual(round(frame(0.76)), frame(0.76))
      assert.ok(Object.isFrozen(result.points[0].position))
    },
  )
  test(
    format + ' · impact and a user effect have identical composition, edits, streams and traceability',
    () => {
      const source = impactVfx()
      assert.deepEqual(
        source,
        vfx('Impact', parallel(sparks(), dust(), lightFlash(), shockwave(), decal())),
      )
      const reduced = vfx('Reduced', source, removeLayer('flash'), replaceLayer(dust('dust', 3)))
      const base = compileVfx(round(source)),
        changed = compileVfx(round(reduced))
      const reordered = compileVfx(vfx('Loose', dust(), sparks()))
      assert.deepEqual(changed.steps.at(-2), {
        kind: 'remove',
        id: 'flash',
        source: ['parts', 1],
        previous: ['parts', 0, 'parts', 0, 'parts', 2],
      })
      assert.deepEqual(changed.layers[1].source, ['parts', 2, 'layer'])
      const a = value(base.spawn(hit)),
        b = value(changed.spawn(hit)),
        c = value(reordered.spawn(hit))
      const d = value(changed.spawn({ ...hit, seed: hit.seed + 1 }))
      for (const time of [0.1, 0.2, 0, 0.05, 0.1]) {
        const frame = value(a.read(time)),
          test = value(b.read(time))
        assert.deepEqual(one(frame, 'sparks'), one(test, 'sparks'))
        assert.deepEqual(one(value(c.read(time)), 'sparks'), one(test, 'sparks'))
        assert.notDeepEqual(one(value(d.read(time)), 'sparks'), one(test, 'sparks'))
        assert.deepEqual(one(test, 'dust').points, one(frame, 'dust').points.slice(0, 3))
        assert.ok(!test.layers.some((l) => l.id === 'flash'))
      }
      assert.equal(base.layers.length, 5)
    },
  )
}

test('Nested scheduling waits for all dependencies, adds whole ticks, and identifies invalid edges at their source', () => {
  const graph = vfx(
    'Volley',
    delay(seconds(0.001), after('warm', after('spray', delay(seconds(0.009), decal())))),
    delay(seconds(0.1), warm),
    plume,
  )
  assert.equal(compileVfx(graph).layers[0].start, 0.61)
  const dangling = fault(compileVfxResult(vfx('Edit', show, removeLayer('warm'))), 'vfx.dependency', [
    'parts',
    0,
    'parts',
    0,
    'parts',
    0,
    'after',
    0,
  ])
  assert.equal(dangling.context.id, 'warm')
  const cycle = fault(
    compileVfxResult(vfx('Two', after('spray', warm), after('warm', plume))),
    'vfx.cycle',
    ['parts', 0, 'after', 0],
  )
  assert.deepEqual(cycle.context.cycle, ['warm', 'spray', 'warm'])
  const dup = fault(compileVfxResult(vfx('Dup', warm, warm)), 'vfx.duplicate', ['parts', 1, 'id'])
  assert.deepEqual(dup.context.previous, ['parts', 0])
  fault(compileVfxResult(vfx('Edit', replaceLayer(warm))), 'vfx.unknown', ['parts', 0, 'layer', 'id'])
  fault(compileVfxResult(vfx('Late', delay(seconds(86400), plume))), 'vfx.duration', ['parts', 0])
  fault(compileVfxResult(vfx('Inexact', delay(seconds(0.0000002), warm))), 'vfx.precision', [
    'parts',
    0,
    'delays',
    0,
  ])
})
test('Fragments short circuit as data, and untrusted IR cannot bypass the unit, lifetime or total population checks', () => {
  const error = err(issue('paint.unavailable', { path: ['swatches', 1] }))
  assert.deepEqual(vfxResult('Skin', ok(warm), [error], ok(sparks())), error)
  assert.deepEqual(value(vfxResult('Skin', ok([warm, plume]))), vfx('Skin', warm, plume))
  const invalid = (layer: unknown) => compileVfxResult({ ...vfx('Broken'), parts: [layer] })
  const style = (part: unknown) => invalid({ ...plume, appearance: part })
  fault(style({ ...glow, radius: loop(radius) }), 'vfx.loop', [
    'parts',
    0,
    'appearance',
    'radius',
    'mode',
  ])
  fault(style({ ...glow, opacity: radius }), 'unit.mismatch', [
    'parts',
    0,
    'appearance',
    'opacity',
    'unit',
  ])
  fault(
    style({
      ...glow,
      radius: track(
        'm',
        keyframe(seconds(0), quantity('m', -1)),
        keyframe(seconds(1), quantity('m', 1)),
      ),
    }),
    'vfx.radius',
    ['parts', 0, 'appearance', 'radius'],
  )
  fault(invalid({ ...plume, motion: { ...lift, spread: quantity('deg', 181) } }), 'vfx.angle', [
    'parts',
    0,
    'motion',
    'spread',
  ])
  fault(invalid({ ...plume, motion: { ...lift, speed: range('m/s', 8, 4) } }), 'unit.range', [
    'parts',
    0,
    'motion',
    'speed',
    'max',
  ])
  fault(invalid({ ...plume, motion: { ...lift, speed: quantity('km/h', 5) } }), 'unit.mismatch', [
    'parts',
    0,
    'motion',
    'speed',
    'unit',
  ])
  fault(invalid({ ...plume, motion: { ...lift, speed: quantity('m/s', -1) } }), 'vfx.speed', [
    'parts',
    0,
    'motion',
    'speed',
  ])
  fault(invalid({ ...plume, motion: { ...lift, count: 0 } }), 'schema.invalid', [
    'parts',
    0,
    'motion',
    'count',
  ])
  fault(compileVfxResult(vfx('Flood', sparks('all', 16384), warm)), 'vfx.capacity', [
    'parts',
    1,
    'motion',
  ])
  let touched = 0
  const cyclic = vfx('Self')
  cyclic.parts.push(cyclic)
  fault(compileVfxResult(cyclic), 'declaration.cycle', ['parts', 0])
  fault(
    invalid({
      ...warm,
      get appearance() {
        touched++
        return glow
      },
    }),
    'declaration.value',
    ['parts', 0, 'appearance'],
  )
  assert.equal(touched, 0)
})

function checkColumns(frame: VfxFrame, plan: ReturnType<typeof compileVfx>, buffer: VfxBuffer) {
  const active = new Map(frame.layers.map((l) => [l.id, l]))
  for (const [i, { id, offset, count }] of plan.layers.entries()) {
    const layer = active.get(id)
    assert.equal(buffer.ages[i], layer?.age ?? -1)
    assert.equal(buffer.radii[i], layer?.radius ?? 0)
    assert.equal(buffer.opacities[i], layer?.opacity ?? 0)
    for (let j = 0; j < count; j++) {
      const slot = 3 * (offset + j)
      assert.deepEqual(
        [...buffer.positions.slice(slot, slot + 3)],
        layer?.points[j].position ?? [0, 0, 0],
      )
      assert.deepEqual(
        [...buffer.velocities.slice(slot, slot + 3)],
        layer?.points[j].velocity ?? [0, 0, 0],
      )
    }
  }
}

test('Packed views remain in declaration order across multiple emitters and clear expired slots on every seek', () => {
  const plan = compileVfx(vfx('Stages', show, impactVfx()))
  const first = value(plan.spawn(hit)),
    second = value(plan.spawn(emission(deck, [0, 1, 0], [1, 0, 0], 1)))
  const a = plan.createBuffer(),
    b = plan.createBuffer()
  for (const t of [1, 0.03, 0.16, 2, 2, 0.071, 0.6, -0.1, 0, 0.2, 0.2, 0.9, 1.01]) {
    const snapshot = value(first.read(t))
    a.positions.fill(750)
    assert.equal(value(first.readInto(a, t)), a)
    const other = value(second.read(1 - t))
    value(second.readInto(b, 1 - t))
    checkColumns(snapshot, plan, a)
    checkColumns(other, plan, b)
    assert.deepEqual(value(first.read(t)), snapshot)
  }
  const empty = compileVfx(vfx('Off', warm, removeLayer('warm')))
  assert.equal(empty.capacity, 0)
  assert.equal(empty.duration, 0)
  const none = value(empty.spawn(hit))
  assert.deepEqual(value(none.read(0)).layers, [])
  assert.equal(value(none.readInto(empty.createBuffer(), 0)).ages.length, 0)
})

test('An overflow in a later batch leaves every published column intact, including after detachment and failed retries', () => {
  const ruin: Layer = particles(
    'huge',
    spray(1, quantity('m/s', Number.MAX_VALUE), quantity('deg', 0), quantity('m/s2', 0)),
    glow,
  )
  const plan = compileVfx(vfx('Edge', warm, delay(seconds(0.1), ruin)))
  const run = value(plan.spawn(emission(deck, [0, Number.MAX_VALUE, 0], [0, 1, 0], 1)))
  const buffer = value(run.readInto(plan.createBuffer(), 0.05))
  const before = structuredClone(buffer)
  const error = fault(run.readInto(buffer, 0.45), 'math.nonFinite', ['parts', 1, 'motion'])
  assert.equal(error.context.layer, 'huge')
  assert.deepEqual(run.read(0.45), { ok: false, error })
  assert.deepEqual(buffer, before)
  for (const bad of [NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    fault(run.readInto(buffer, bad), 'vfx.time', ['time'])
    assert.deepEqual(buffer, before)
  }
  fault(run.readInto(structuredClone(buffer), 0.05), 'vfx.buffer', ['buffer'])
  fault(run.readInto(compileVfx(plan.ir).createBuffer(), 0.05), 'vfx.buffer', ['buffer'])
  const elsewhere = structuredClone(buffer, { transfer: [buffer.positions.buffer] })
  assert.deepEqual(elsewhere, before)
  fault(run.readInto(buffer, 0.05), 'vfx.buffer', ['buffer'])
  assert.deepEqual(value(run.readInto(plan.createBuffer(), 0.05)), before)
})

test('A spawn owns its complete input, rejects invalid frames as data and never evaluates a getter', () => {
  const source = structuredClone(show)
  const plan = compileVfx(source)
  source.parts.length = 0
  const input = {
    ...hit,
    normal: [0, 0, Number.MIN_VALUE] as [number, number, number],
    position: [0, 0, 0] as [number, number, number],
  }
  const run = value(plan.spawn(input))
  input.normal[0] = 1
  input.position[0] = 8
  assert.equal(plan.ir.parts.length, 1)
  assert.deepEqual(run.input.position, [0, 0, 0])
  assert.deepEqual(run.normal, [0, 0, 1])
  assert.deepEqual(one(value(run.read(0.51)), 'spray').points[0].velocity, [0, 0, 3])
  assert.ok(Object.isFrozen(run.input.normal))
  fault(plan.spawn({ ...hit, normal: [0, 0, 0] }), 'vfx.normal', ['normal'])
  for (const seed of [0x100000000, -1, 2.5])
    fault(plan.spawn({ ...hit, seed }), 'schema.invalid', ['seed'])
  // @ts-expect-error spatial values at this boundary must be in meters.
  fault(plan.spawn({ ...hit, space: space('Deck', 'cm') }), 'schema.invalid', ['space', 'unit'])
  let called = false
  fault(
    plan.spawn({
      ...hit,
      get position() {
        called = true
        return hit.position
      },
    }),
    'declaration.value',
    ['position'],
  )
  assert.equal(called, false)
})
